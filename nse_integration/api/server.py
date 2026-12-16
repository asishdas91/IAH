from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
import requests
from pydantic import BaseModel
from typing import Optional, Dict, Any, Literal
from config.settings import INTERNAL_API_SECRET, get_house_credentials
from core.models import TenantCredentials
from core.client import NSEClient
from services.tenant_vault import upsert_tenant, get_tenant_credentials
from services.scheme_master import sync_master_from_nse, search_schemes
from services.portfolio_analytics import compute_portfolio_research, parse_cas_pdf_bytes
import base64
import hmac
from services.onboarding import register_ekyc, check_kyc_status, register_ucc, upload_fatca, fetch_client_status
from services.payments import register_mandate, initiate_purchase_payment
from services.orders import place_normal_order, register_sip, fetch_order_status

app = FastAPI(
    title="NSE NMF II Multi-Tenant Execution Gateway",
    version="2.0.0",
    description="Commercial B2B Execution Bridge for MFDs & RIAs"
)

async def nse_unreachable_handler(request: Request, exc: Exception):
    """NSE did not answer (timeout / connection problem). Return the normal gateway shape so callers show a clear message
    instead of a bare 500. The caller treats http_status != 200 as 'not confirmed', never as success."""
    timed_out = isinstance(exc, requests.exceptions.Timeout)
    remark = "NSE did not respond in time. Try again in a minute." if timed_out else "Could not reach NSE. Try again in a minute."
    return JSONResponse(status_code=200, content={"http_status": 504 if timed_out else 502, "data": {"response_status": "F", "error_remark": remark}})

app.add_exception_handler(requests.exceptions.RequestException, nse_unreachable_handler)

class TenantRegisterRequest(BaseModel):
    tenant_id: str
    partner_name: str
    role: Literal["MFD", "RIA"]
    arn_ria_code: str
    euin: Optional[str] = ""
    environment: Literal["UAT", "PROD"] = "UAT"
    member_id: str
    user_id: str
    api_key: str
    api_secret: str
    ip_whitelisted: bool = False

class NSEProxyRequest(BaseModel):
    endpoint: str
    payload: Dict[str, Any]
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

class SchemeSyncRequest(BaseModel):
    file_type: Literal["SCH", "NAV"] = "SCH"
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

class KYCCheckRequest(BaseModel):
    pan_no: str
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

class ClientStatusRequest(BaseModel):
    client_code: str
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

class EkycRequest(BaseModel):
    pan_no: str
    mobile_no: str
    email: str
    amc_code: str
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

class GenericPayloadRequest(BaseModel):
    data: Dict[str, Any]
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

class PaymentExecuteRequest(BaseModel):
    payment_mode: Literal["UPI", "NETBANKING", "MANDATE"]
    data: Dict[str, Any]
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

class OrderStatusRequest(BaseModel):
    from_date: str
    to_date: str
    trans_type: str = "ALL"
    tenant_id: Optional[str] = None
    tenant: Optional[TenantCredentials] = None
    environment: Optional[str] = None

def verify_gateway_secret(x_gateway_secret: Optional[str]):
    # Constant-time comparison, and never accept an empty or missing secret.
    supplied = (x_gateway_secret or "").encode("utf-8")
    expected = (INTERNAL_API_SECRET or "").encode("utf-8")
    if not supplied or not expected or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Unauthorized internal gateway request")

def resolve_credentials(body) -> TenantCredentials:
    if getattr(body, "tenant", None):
        return body.tenant
    if getattr(body, "tenant_id", None):
        creds = get_tenant_credentials(body.tenant_id)
        if not creds:
            raise HTTPException(status_code=404, detail=f"Tenant '{body.tenant_id}' not found or inactive in vault")
        return creds
    return get_house_credentials(getattr(body, "environment", None))

@app.get("/health")
def health_check():
    return {"status": "online", "service": "nse-nmf2-gateway", "version": "2.0.0"}

@app.post("/v1/tenants/register")
def api_register_tenant(
    body: TenantRegisterRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    return upsert_tenant(body.model_dump())

@app.post("/v1/nse/execute")
def execute_nse_call(
    body: NSEProxyRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    client = NSEClient(creds)
    try:
        return client.post(body.endpoint, body.payload)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"NSE Upstream Error: {str(e)}")

@app.post("/v1/schemes/sync")
def trigger_scheme_sync(
    body: SchemeSyncRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return sync_master_from_nse(creds, body.file_type)

@app.get("/v1/schemes/search")
def query_schemes(
    role: Literal["MFD", "RIA"] = Query(..., description="Tenant license role: MFD gets Regular, RIA gets Direct"),
    q: str = Query(default="", description="Search by scheme name, ISIN, or NSE code"),
    limit: int = Query(default=25, ge=1, le=100),
    purpose: Literal["", "PURCHASE", "SIP", "REDEEM"] = Query(default=""),
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    results = search_schemes(role=role, query=q, limit=limit, purpose=purpose)
    return {
        "role": role,
        "enforced_plan": "DIRECT" if role == "RIA" else "NOT_DIRECT",
        "count": len(results),
        "schemes": results
    }

@app.post("/v1/onboarding/client-status")
def api_client_status(
    body: ClientStatusRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return fetch_client_status(creds, body.client_code)

@app.post("/v1/onboarding/kyc-check")
def api_kyc_check(
    body: KYCCheckRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return check_kyc_status(creds, body.pan_no)

@app.post("/v1/onboarding/ekyc-register")
def api_ekyc_register(
    body: EkycRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return register_ekyc(creds, body.pan_no, body.mobile_no, body.email, body.amc_code)

@app.post("/v1/onboarding/ucc-register")
def api_ucc_register(
    body: GenericPayloadRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return register_ucc(creds, body.data)

@app.post("/v1/onboarding/fatca-upload")
def api_fatca_upload(
    body: GenericPayloadRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return upload_fatca(creds, body.data)

@app.post("/v1/payments/mandate-register")
def api_mandate_register(
    body: GenericPayloadRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return register_mandate(creds, body.data)

@app.post("/v1/payments/purchase-pay")
def api_purchase_payment(
    body: PaymentExecuteRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    try:
        return initiate_purchase_payment(creds, body.payment_mode, body.data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/v1/orders/normal")
def api_normal_order(
    body: GenericPayloadRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    try:
        return place_normal_order(creds, body.data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/v1/orders/sip")
def api_sip_register(
    body: GenericPayloadRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    try:
        return register_sip(creds, body.data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/v1/orders/status")
def api_order_status(
    body: OrderStatusRequest,
    x_gateway_secret: Optional[str] = Header(default=None)
):
    verify_gateway_secret(x_gateway_secret)
    creds = resolve_credentials(body)
    return fetch_order_status(creds, body.from_date, body.to_date, body.trans_type)

class ResearchPortfolioRequest(BaseModel):
    holdings: list = []
    benchmark: str = "NIFTY_50_TRI"
    horizon: str = "3Y"

class CasParseRequest(BaseModel):
    pdf_base64: str
    password: str = ""

@app.post("/v1/research/analyze-portfolio")
def analyze_portfolio_endpoint(payload: ResearchPortfolioRequest, x_gateway_secret: Optional[str] = Header(default=None)):
    verify_gateway_secret(x_gateway_secret)
    return compute_portfolio_research(payload.holdings, payload.benchmark, payload.horizon)

@app.post("/v1/research/parse-cas")
def parse_cas_endpoint(payload: CasParseRequest, x_gateway_secret: Optional[str] = Header(default=None)):
    verify_gateway_secret(x_gateway_secret)
    try:
        parsed = parse_cas_pdf_bytes(base64.b64decode(payload.pdf_base64), payload.password)
        return {"count": len(parsed), "holdings": parsed}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

class AmcCsvUploadRequest(BaseModel):
    csv_text: str
    scheme_isin: str
    scheme_name: str
    report_month: str = "2026-11"

@app.post("/v1/research/upload-amc-holdings")
def upload_amc_holdings_endpoint(payload: AmcCsvUploadRequest, x_gateway_secret: Optional[str] = Header(default=None)):
    verify_gateway_secret(x_gateway_secret)
    from services.market_history import ingest_amc_holdings_csv
    return ingest_amc_holdings_csv(payload.csv_text, payload.scheme_isin.strip().upper(), payload.scheme_name.strip(), payload.report_month)

@app.post("/v1/research/sync-market-data")
def sync_market_data_endpoint(x_gateway_secret: Optional[str] = Header(default=None)):
    verify_gateway_secret(x_gateway_secret)
    from services.market_history import sync_benchmarks
    return {"status": "synced", "benchmarks": sync_benchmarks()}

class AmcFileUploadRequest(BaseModel):
    file_base64: str
    filename: str
    report_month: str = "2026-11"

@app.post("/v1/research/upload-amc-file")
def upload_amc_file_endpoint(payload: AmcFileUploadRequest, x_gateway_secret: Optional[str] = Header(default=None)):
    verify_gateway_secret(x_gateway_secret)
    from services.market_history import ingest_amc_consolidated_file
    return ingest_amc_consolidated_file(base64.b64decode(payload.file_base64), payload.filename, payload.report_month)
