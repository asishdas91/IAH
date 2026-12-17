import os
import sqlite3
import time
from typing import Dict, Any, Optional, List
from core.client import NSEClient
from core.models import TenantCredentials

PLATFORM_DB = "data/platform.db"

def init_onboarding_db():
    os.makedirs("data", exist_ok=True)
    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS clients (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tenant_id TEXT NOT NULL,
            role TEXT NOT NULL,
            client_code TEXT NOT NULL,
            primary_pan TEXT NOT NULL,
            investor_name TEXT,
            email TEXT,
            mobile TEXT,
            kyc_status TEXT DEFAULT 'PENDING',
            nse_reg_id TEXT,
            ucc_status TEXT DEFAULT 'PENDING',
            fatca_status TEXT DEFAULT 'PENDING',
            created_at TEXT,
            updated_at TEXT,
            UNIQUE(tenant_id, client_code)
        )
    """)
    conn.commit()
    conn.close()

def check_kyc_status(creds: TenantCredentials, pan_no: str) -> Dict[str, Any]:
    init_onboarding_db()
    client = NSEClient(creds)
    clean_pan = pan_no.strip().upper()
    return client.post("/nsemfdesk/api/v2/utility/KYC_CHECK", {"pan_no": clean_pan})

def register_ekyc(creds: TenantCredentials, pan_no: str, mobile_no: str, email: str, amc_code: str) -> Dict[str, Any]:
    """Start a fresh eKYC; NSE returns a link for the investor. Spec v1.9.8 EKYC REGISTER (not yet exercised against NSE)."""
    client = NSEClient(creds)
    body = {"amcCode": amc_code, "panNo": pan_no.strip().upper(), "mobileNo": mobile_no.strip(), "invEmail": email.strip()}
    return client.post("/nsemfdesk/api/v1/EKYC/EKYCREG", body)

def build_full_ucc_record(investor: Dict[str, Any]) -> Dict[str, Any]:
    # Default template matching NSE CLIENTCOMMON schema so frontend only passes active fields
    template = {
        "client_code": "",
        "primary_holder_first_name": "",
        "primary_holder_middle_name": "",
        "primary_holder_last_name": "",
        "tax_status": "01",
        "gender": "M",
        "primary_holder_dob_incorporation": "",
        "occupation_code": "01",
        "holding_nature": "SI",
        "second_holder_first_name": "",
        "second_holder_middle_name": "",
        "second_holder_last_name": "",
        "third_holder_first_name": "",
        "third_holder_middle_name": "",
        "third_holder_last_name": "",
        "second_holder_dob": "",
        "third_holder_dob": "",
        "guardian_first_name": "",
        "guardian_middle_name": "",
        "guardian_last_name": "",
        "guardian_dob": "",
        "primary_holder_pan_exempt": "N",
        "second_holder_pan_exempt": "N",
        "third_holder_pan_exempt": "N",
        "guardian_pan_exempt": "N",
        "primary_holder_pan": "",
        "second_holder_pan": "",
        "third_holder_pan": "",
        "guardian_pan": "",
        "primary_holder_exempt_category": "",
        "second_holder_exempt_category": "",
        "third_holder_exempt_category": "",
        "guardian_exempt_category": "",
        "client_type": "P",
        "pms": "N",
        "default_dp": "",
        "cdsl_dpid": "",
        "cdslcltid": "",
        "cmbp_id": "",
        "nsdldpid": "",
        "nsdlcltid": "",
        "account_type_1": "SB",
        "account_no_1": "",
        "micr_no_1": "",
        "ifsc_code_1": "",
        "default_bank_flag_1": "Y",
        "account_type_2": "",
        "account_no_2": "",
        "micr_no_2": "",
        "ifsc_code_2": "",
        "default_bank_flag_2": "",
        "account_type_3": "",
        "account_no_3": "",
        "micr_no_3": "",
        "ifsc_code_3": "",
        "default_bank_flag_3": "",
        "account_type_4": "",
        "account_no_4": "",
        "micr_no_4": "",
        "ifsc_code_4": "",
        "default_bank_flag_4": "",
        "account_type_5": "",
        "account_no_5": "",
        "micr_no_5": "",
        "ifsc_code_5": "",
        "default_bank_flag_5": "",
        "cheque_name": "",
        "div_pay_mode": "02",
        "address_1": "",
        "address_2": "",
        "address_3": "",
        "city": "",
        "state": "",
        "pincode": "",
        "country": "INDIA",
        "resi_phone": "",
        "resi_fax": "",
        "office_phone": "",
        "office_fax": "",
        "email": "",
        "communication_mode": "E",
        "foreign_address_1": "",
        "foreign_address_2": "",
        "foreign_address_3": "",
        "foreign_address_city": "",
        "foreign_address_pincode": "",
        "foreign_address_state": "",
        "foreign_address_country": "",
        "foreign_address_resi_phone": "",
        "foreign_address_fax": "",
        "foreign_address_off_phone": "",
        "foreign_address_off_fax": "",
        "indian_mobile_no": "",
        "nominee_1_name": "",
        "nominee_1_relationship": "",
        "nominee_1_applicable": "",
        "nominee_1_minor_flag": "",
        "nominee_1_dob": "",
        "nominee_1_guardian": "",
        "nominee_2_name": "",
        "nominee_2_relationship": "",
        "nominee_2_applicable": "",
        "nominee_2_dob": "",
        "nominee_2_minor_flag": "",
        "nominee_2_guardian": "",
        "nominee_3_name": "",
        "nominee_3_relationship": "",
        "nominee_3_applicable": "",
        "nominee_3_dob": "",
        "nominee_3_minor_flag": "",
        "nominee_3_guardian": "",
        "primary_holder_kyc_type": "K",
        "primary_holder_ckyc_number": "",
        "second_holder_kyc_type": "",
        "second_holder_ckyc_number": "",
        "third_holder_kyc_type": "",
        "third_holder_ckyc_number": "",
        "guardian_kyc_type": "",
        "guardian_ckyc_number": "",
        "primary_holder_kra_exempt_ref_no": "",
        "second_holder_kra_exempt_ref_no": "",
        "third_holder_kra_exempt_ref_no": "",
        "guardian_exempt_ref_no": "",
        "aadhaar_updated": "Y",
        "mapin_id": "",
        "paperless_flag": "Z",
        "lei_no": "",
        "lei_validity": "",
        "mobile_declaration_flag": "SE",
        "email_declaration_flag": "SE",
        "nomination_opt": "N",
        "nomination_authentication": "",
        "nominee_1_pan": "",
        "nominee_1_guardian_pan": "",
        "nominee_2_pan": "",
        "nominee_2_guardian_pan": "",
        "nominee_3_pan": "",
        "nominee_3_guardian_pan": "",
        "second_holder_email": "",
        "second_holder_email_declaration": "",
        "second_holder_mobile": "",
        "second_holder_mobile_declaration": "",
        "third_holder_email": "",
        "third_holder_email_declaration": "",
        "third_holder_mobile": "",
        "third_holder_mobile_declaration": "",
        "reg_id": "",
        "reg_status": "",
        "reg_remark": "",
        "consent_flag": ""
    }
    template.update({k: v for k, v in investor.items() if v is not None})
    return template

def register_ucc(creds: TenantCredentials, investor: Dict[str, Any]) -> Dict[str, Any]:
    init_onboarding_db()
    record = build_full_ucc_record(investor)
    client = NSEClient(creds)
    result = client.post("/nsemfdesk/api/v2/registration/CLIENTCOMMON", {"reg_details": [record]})

    # Persist tenant-isolated client record locally
    now_utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    full_name = f"{record['primary_holder_first_name']} {record['primary_holder_last_name']}".strip()
    reg_id = ""
    ucc_status = "SUBMITTED"

    if result["http_status"] == 200 and isinstance(result["data"], dict):
        details = result["data"].get("reg_details", [])
        if details and isinstance(details, list):
            reg_id = str(details[0].get("reg_id", ""))
            ucc_status = str(details[0].get("reg_status", "SUBMITTED"))

    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO clients (
            tenant_id, role, client_code, primary_pan, investor_name,
            email, mobile, nse_reg_id, ucc_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, client_code) DO UPDATE SET
            nse_reg_id=excluded.nse_reg_id,
            ucc_status=excluded.ucc_status,
            updated_at=excluded.updated_at
    """, (
        creds.tenant_id, creds.role, record["client_code"], record["primary_holder_pan"],
        full_name, record["email"], record["indian_mobile_no"], reg_id, ucc_status,
        now_utc, now_utc
    ))
    conn.commit()
    conn.close()
    return result

def upload_fatca(creds: TenantCredentials, fatca_data: Dict[str, Any], _post=None) -> Dict[str, Any]:
    init_onboarding_db()
    template = {
        "pan_rp": "",
        "pekrn": "",
        "inv_name": "",
        "dob": "",
        "fr_name": "",
        "sp_name": "",
        "tax_status": "01",
        "data_src": "E",
        "addr_type": "1",
        "po_bir_inc": "INDIA",
        "co_bir_inc": "IN",
        "tax_res1": "IN",
        "tpin1": "",
        "id1_type": "C",
        "tax_res2": "",
        "tpin2": "",
        "id2_type": "",
        "tax_res3": "",
        "tpin3": "",
        "id3_type": "",
        "tax_res4": "",
        "tpin4": "",
        "id4_type": "",
        "srce_wealt": "01",
        "corp_servs": "",
        "inc_slab": "32",
        "net_worth": "",
        "nw_date": "",
        "pep_flag": "N",
        "occ_code": "01",
        "occ_type": "S",
        "exemp_code": "",
        "ffi_drnfe": "",
        "giin_no": "",
        "spr_entity": "",
        "giin_na": "",
        "giin_exemc": "",
        "nffe_catg": "",
        "act_nfe_sc": "",
        "nature_bus": "",
        "rel_listed": "",
        "exch_name": "O",
        "ubo_appl": "N",
        "ubo_count": "",
        "sdf_flag": "N",
        "ubo_df": "N",
        "aadhaar_rp": "",
        "new_change": "N",
        "log_name": creds.user_id,
        "ubo_exch": "",
        "ubo_isin": "",
        "ubo_rel_li": "",
        "npo_form": "N",
        "npo_dcl": "",
        "npo_rgno": "",
        "ubo_details": []
    }
    template.update({k: v for k, v in fatca_data.items() if v is not None})
    # Spec v1.9.8: TAX_RES1, TPIN1 and ID1_TYPE are mandatory. For an Indian tax resident the taxpayer ID is the PAN.
    if str(template.get("tax_res1", "")).upper() == "IN":
        if not str(template.get("tpin1") or "").strip():
            template["tpin1"] = str(template.get("pan_rp") or "").strip().upper()
        if not str(template.get("id1_type") or "").strip():
            template["id1_type"] = "C"
    post = _post or NSEClient(creds).post
    return post("/nsemfdesk/api/v2/registration/FATCA_COMMON", {"reg_details": [template]})


def summarize_client_status(res: Dict[str, Any]) -> Dict[str, Any]:
    """Turn NSE's CLIENT_DETAIL_REPORT reply into a small, honest summary. Never guesses 'active'."""
    http = (res or {}).get("http_status")
    d = (res or {}).get("data") or {}
    if http != 200 or not isinstance(d, dict):
        return {"state": "UNKNOWN", "reason": d.get("error_remark") if isinstance(d, dict) else None, "http_status": http}
    if d.get("response_status") != "S":
        return {"state": "UNKNOWN", "reason": d.get("error_remark") or "NSE returned no report", "http_status": http}
    rows = d.get("report_data") or []
    if not rows:
        return {"state": "NOT_FOUND", "reason": "NSE has no client with this code in the report", "http_status": http}
    r = rows[0]
    raw = str(r.get("ucc_status") or "").strip()
    state = "ACTIVE" if raw.upper() == "ACTIVE" else ("INACTIVE" if raw.upper() == "INACTIVE" else "UNKNOWN")
    return {
        "state": state, "ucc_status": raw, "remediation": str(r.get("ucc_remediation") or "").strip(),
        "auth_status": str(r.get("auth_status") or "").strip(), "auth_email_sent": str(r.get("auth_email_sent") or "").strip(),
        "kyc_checked": str(r.get("primary_holder_kyc_checked") or "").strip(),
        "kyc_status": str(r.get("primary_holder_kyc_status") or "").strip(),
        "kyc_remarks": str(r.get("primary_holder_kyc_status_remarks") or "").strip(),
        "http_status": http,
    }

def fetch_client_status(creds: TenantCredentials, client_code: str, today=None, _post=None) -> Dict[str, Any]:
    """Spec v1.9.8 CLIENT_DETAIL_REPORT: dates DD-MM-YYYY, at most 7 days apart; client_code makes NSE ignore other filters."""
    from datetime import date, timedelta
    t = today or date.today()
    body = {"from_date": (t - timedelta(days=6)).strftime("%d-%m-%Y"), "to_date": t.strftime("%d-%m-%Y"), "client_code": str(client_code).strip()}
    post = _post or NSEClient(creds).post
    return summarize_client_status(post("/nsemfdesk/api/v2/reports/CLIENT_DETAIL_REPORT", body))
