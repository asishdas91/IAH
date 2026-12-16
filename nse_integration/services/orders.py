import os
import sqlite3
import time
from typing import Dict, Any
from core.client import NSEClient
from core.models import TenantCredentials

PLATFORM_DB = "data/platform.db"

def init_orders_db():
    os.makedirs("data", exist_ok=True)
    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tenant_id TEXT NOT NULL,
            role TEXT NOT NULL,
            order_category TEXT NOT NULL, -- NORMAL or SIP
            client_code TEXT NOT NULL,
            scheme_code TEXT NOT NULL,
            trxn_type TEXT,
            amount REAL,
            nse_order_id TEXT,
            status TEXT,
            remark TEXT,
            created_at TEXT,
            updated_at TEXT
        )
    """)
    conn.commit()
    conn.close()

def validate_sebi_scheme_compliance(creds: TenantCredentials, scheme_code: str):
    """Look the scheme up in the synced NSE master; apply the install's plan policy (MFD: not Direct, RIA: Direct only)."""
    from services.scheme_master import get_scheme, plan_allowed
    row = get_scheme(scheme_code.strip())
    if not row:
        raise ValueError(f"Scheme '{scheme_code}' is not in the synced NSE scheme master. Run the scheme sync or check the code.")
    if not plan_allowed(creds.role, row["plan_category"]):
        raise ValueError(f"Plan policy block: a {creds.role} install cannot transact in a {row['plan_category']} plan scheme '{scheme_code}'.")

def place_normal_order(creds: TenantCredentials, order_data: Dict[str, Any]) -> Dict[str, Any]:
    init_orders_db()
    scheme_code = order_data["scheme_code"].strip()
    validate_sebi_scheme_compliance(creds, scheme_code)

    # Role-based SEBI EUIN/DPC compliance defaults
    if creds.role == "MFD":
        euin_num = order_data.get("euin_number") or creds.euin or ""
        euin_decl = "Y" if euin_num else "N"
    else:
        euin_num = ""
        euin_decl = "N"

    record = {
        "order_ref_number": str(order_data.get("order_ref_number", "")),
        "scheme_code": scheme_code,
        "trxn_type": order_data.get("trxn_type", "P").upper(), # P=Purchase, R=Redemption
        "buy_sell_type": order_data.get("buy_sell_type", "FRESH").upper(),
        "client_code": order_data["client_code"].strip(),
        "demat_physical": order_data.get("demat_physical", "P").upper(), # P=Physical/SoA, C=CDSL, N=NSDL
        "order_amount": str(order_data.get("order_amount", "")),
        "folio_no": str(order_data.get("folio_no", "")),
        "remarks": order_data.get("remarks", "Placed via Platform API"),
        "kyc_flag": order_data.get("kyc_flag", "Y"),
        "sub_broker_code": str(order_data.get("sub_broker_code", "")),
        "euin_number": euin_num,
        "euin_declaration": euin_decl,
        "min_redemption_flag": order_data.get("min_redemption_flag", "N"),
        "dpc_flag": "Y",
        "all_units": order_data.get("all_units", "N"),
        "redemption_units": str(order_data.get("redemption_units", "")),
        "sub_broker_arn": str(order_data.get("sub_broker_arn", "")),
        "bank_ref_no": str(order_data.get("bank_ref_no", "")),
        "account_no": str(order_data.get("account_no", "")),
        "mobile_no": str(order_data.get("mobile_no", "")),
        "email": str(order_data.get("email", "")),
        "mandate_id": str(order_data.get("mandate_id", ""))
    }

    client = NSEClient(creds)
    result = client.post("/nsemfdesk/api/v2/transaction/NORMAL", {"transaction_details": [record]})

    now_utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    nse_order_id = ""
    trxn_status = "SUBMITTED"
    trxn_remark = ""

    if result["http_status"] == 200 and isinstance(result["data"], dict):
        tx_list = result["data"].get("transaction_details", [])
        if tx_list and isinstance(tx_list, list):
            nse_order_id = str(tx_list[0].get("trxn_order_id", "")).strip()
            trxn_status = str(tx_list[0].get("trxn_status", "SUBMITTED")).strip()
            trxn_remark = str(tx_list[0].get("trxn_remark", "")).strip()

    try:
        amt = float(record["order_amount"]) if record["order_amount"] else 0.0
    except ValueError:
        amt = 0.0

    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO orders (
            tenant_id, role, order_category, client_code, scheme_code,
            trxn_type, amount, nse_order_id, status, remark, created_at, updated_at
        ) VALUES (?, ?, 'NORMAL', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        creds.tenant_id, creds.role, record["client_code"], scheme_code,
        record["trxn_type"], amt, nse_order_id, trxn_status, trxn_remark,
        now_utc, now_utc
    ))
    conn.commit()
    conn.close()
    return result

def register_sip(creds: TenantCredentials, sip_data: Dict[str, Any]) -> Dict[str, Any]:
    init_orders_db()
    scheme_code = sip_data["sch_code"].strip()
    validate_sebi_scheme_compliance(creds, scheme_code)

    if creds.role == "MFD":
        euin_num = sip_data.get("euin_number") or creds.euin or ""
        euin_decl = "Y" if euin_num else "N"
    else:
        euin_num = ""
        euin_decl = "N"

    record = {
        "amc_code": sip_data["amc_code"].strip(),
        "sch_code": scheme_code,
        "client_code": sip_data["client_code"].strip(),
        "internal_ref_no": str(sip_data.get("internal_ref_no", int(time.time()))),
        "trans_mode": sip_data.get("trans_mode", "P").upper(), # P=Physical/SoA, D=Demat
        "dp_txn_mode": sip_data.get("dp_txn_mode", "P").upper(),
        "start_date": sip_data["start_date"], # DD/MM/YYYY
        "frequency_type": sip_data.get("frequency_type", "MONTHLY").upper(),
        "frequency_allowed": str(sip_data.get("frequency_allowed", "1")),
        "installment_amount": str(sip_data["installment_amount"]),
        "status": "1",
        "member_code": str(creds.member_id),
        "folio_no": str(sip_data.get("folio_no", "")),
        "sip_remarks": sip_data.get("sip_remarks", "SIP via Platform API"),
        "installment_no": str(sip_data["installment_no"]),
        "sip_mandate_id": str(sip_data.get("sip_mandate_id", "")),
        "sub_broker_code": str(sip_data.get("sub_broker_code", "")),
        "euin_number": euin_num,
        "euin_declaration": euin_decl,
        "dpc_flag": "Y",
        "first_order_today": sip_data.get("first_order_today", "N").upper(),
        "sub_broker_arn": str(sip_data.get("sub_broker_arn", "")),
        "end_date": str(sip_data.get("end_date", "")),
        "primary_holder_mobile": str(sip_data.get("primary_holder_mobile", "")),
        "primary_holder_email": str(sip_data.get("primary_holder_email", "")),
        "step_up_required": sip_data.get("step_up_required", "N").upper(),
        "step_up_start_date": str(sip_data.get("step_up_start_date", "")),
        "step_up_end_date": str(sip_data.get("step_up_end_date", "")),
        "step_up_frequency": str(sip_data.get("step_up_frequency", "")),
        "step_up_amout": str(sip_data.get("step_up_amout", "")),
        "filler_1": "",
        "filler_2": "",
        "filler_3": "",
        "filler_4": "",
        "filler_5": ""
    }

    client = NSEClient(creds)
    result = client.post("/nsemfdesk/api/v2/registration/product/SIP", {"reg_data": [record]})

    now_utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    nse_reg_id = ""
    reg_status = "SUBMITTED"
    reg_remark = ""

    if result["http_status"] == 200 and isinstance(result["data"], dict):
        reg_list = result["data"].get("reg_data", [])
        if reg_list and isinstance(reg_list, list):
            nse_reg_id = str(reg_list[0].get("reg_id", "")).strip()
            reg_status = str(reg_list[0].get("reg_status", "SUBMITTED")).strip()
            reg_remark = str(reg_list[0].get("reg_remark", "")).strip()

    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO orders (
            tenant_id, role, order_category, client_code, scheme_code,
            trxn_type, amount, nse_order_id, status, remark, created_at, updated_at
        ) VALUES (?, ?, 'SIP', ?, ?, 'SIP', ?, ?, ?, ?, ?, ?)
    """, (
        creds.tenant_id, creds.role, record["client_code"], scheme_code,
        float(record["installment_amount"]), nse_reg_id, reg_status, reg_remark,
        now_utc, now_utc
    ))
    conn.commit()
    conn.close()
    return result

def _to_date(txt: str):
    """Accept DD-MM-YYYY or YYYY-MM-DD."""
    from datetime import datetime
    t = (txt or "").strip()
    for fmt in ("%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(t, fmt).date()
        except ValueError:
            pass
    raise ValueError("Date must be DD-MM-YYYY or YYYY-MM-DD")

def order_status_windows(from_date: str, to_date: str, today=None, max_days: int = 7, max_windows: int = 6):
    """NSE ORDER_STATUS (spec v1.9.8): dates YYYY-MM-DD, at most 7 days per call, to_date not in the future."""
    from datetime import date, timedelta
    today = today or date.today()
    a, b = _to_date(from_date), min(_to_date(to_date), today)
    if a > b:
        raise ValueError("from_date is after to_date")
    out = []
    while a <= b and len(out) < max_windows:
        e = min(a + timedelta(days=max_days - 1), b)
        out.append((a.isoformat(), e.isoformat()))
        a = e + timedelta(days=1)
    return out

def fetch_order_status(creds: TenantCredentials, from_date: str, to_date: str, trans_type: str = "ALL", _post=None) -> Dict[str, Any]:
    post = _post or NSEClient(creds).post
    rows, errors, last = [], [], None
    for f, t in order_status_windows(from_date, to_date):
        payload = {"from_date": f, "to_date": t, "trans_type": trans_type.upper(), "order_type": "ALL", "sub_order_type": "ALL"}
        res = post("/nsemfdesk/api/v2/reports/ORDER_STATUS", payload)
        last = res
        d = res.get("data", res) if isinstance(res, dict) else {}
        if isinstance(d, dict) and d.get("response_status") == "S":
            rows.extend(d.get("report_data") or [])
        elif isinstance(d, dict) and d.get("error_remark"):
            errors.append(d["error_remark"])
    if rows or not errors:
        base = dict(last) if isinstance(last, dict) else {}
        inner = dict(base.get("data", {})) if isinstance(base.get("data"), dict) else {}
        inner.update({"response_status": "S", "report_data": rows, "report_data_total": str(len(rows)), "error_remark": ""})
        base["data"] = inner
        return base
    return last
