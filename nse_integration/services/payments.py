import os
import sqlite3
import time
from typing import Dict, Any, Literal, Optional
from core.client import NSEClient
from core.models import TenantCredentials

PLATFORM_DB = "data/platform.db"

def init_payments_db():
    os.makedirs("data", exist_ok=True)
    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS mandates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tenant_id TEXT NOT NULL,
            client_code TEXT NOT NULL,
            member_mandate_no TEXT NOT NULL,
            nse_mandate_id TEXT,
            mandate_type TEXT,
            amount REAL,
            account_no TEXT,
            ifsc_code TEXT,
            start_date TEXT,
            end_date TEXT,
            status TEXT DEFAULT 'PENDING',
            created_at TEXT,
            updated_at TEXT,
            UNIQUE(tenant_id, member_mandate_no)
        )
    """)
    conn.commit()
    conn.close()

def register_mandate(creds: TenantCredentials, mandate_data: Dict[str, Any]) -> Dict[str, Any]:
    init_payments_db()
    record = {
        "client_code": mandate_data["client_code"],
        "amount": str(mandate_data["amount"]),
        "mandate_type": mandate_data.get("mandate_type", "X"),
        "account_no": mandate_data["account_no"],
        "ac_type": mandate_data.get("ac_type", "SB"),
        "ifsc_code": mandate_data["ifsc_code"].upper(),
        "micr_code": mandate_data.get("micr_code", ""),
        "start_date": mandate_data["start_date"],
        "end_date": mandate_data["end_date"],
        "member_mandate_no": str(mandate_data["member_mandate_no"])
    }

    client = NSEClient(creds)
    result = client.post("/nsemfdesk/api/v2/registration/product/MANDATE", {"reg_data": [record]})

    now_utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    nse_mandate_id = ""
    reg_status = "SUBMITTED"

    if result["http_status"] == 200 and isinstance(result["data"], dict):
        reg_list = result["data"].get("reg_data", [])
        if reg_list and isinstance(reg_list, list):
            nse_mandate_id = str(reg_list[0].get("reg_id", "")).strip()
            reg_status = str(reg_list[0].get("reg_status", "SUBMITTED")).strip()

    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO mandates (
            tenant_id, client_code, member_mandate_no, nse_mandate_id,
            mandate_type, amount, account_no, ifsc_code, start_date,
            end_date, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, member_mandate_no) DO UPDATE SET
            nse_mandate_id=excluded.nse_mandate_id,
            status=excluded.status,
            updated_at=excluded.updated_at
    """, (
        creds.tenant_id, record["client_code"], record["member_mandate_no"],
        nse_mandate_id, record["mandate_type"], float(record["amount"]),
        record["account_no"], record["ifsc_code"], record["start_date"],
        record["end_date"], reg_status, now_utc, now_utc
    ))
    conn.commit()
    conn.close()
    return result

def initiate_purchase_payment(
    creds: TenantCredentials,
    payment_mode: Literal["UPI", "NETBANKING", "MANDATE"],
    payment_data: Dict[str, Any]
) -> Dict[str, Any]:
    mode = payment_mode.upper()
    order_ids = payment_data["order_ids"]
    if isinstance(order_ids, list):
        order_ids = ",".join(str(x).strip() for x in order_ids)

    if mode == "UPI":
        payload = {
            "payment_mode": "UPI",
            "client_code": payment_data["client_code"],
            "order_ids": order_ids,
            "bank_account_no": payment_data["bank_account_no"],
            "ifsc": payment_data["ifsc"].upper(),
            "vpa": payment_data["vpa"],
            "callback_url": payment_data["callback_url"]
        }
    elif mode == "NETBANKING":
        payload = {
            "payment_mode": "NETBANKING",
            "order_ids": order_ids,
            "bank_account_no": payment_data["bank_account_no"],
            "ifsc": payment_data["ifsc"].upper(),
            "callback_url": payment_data["callback_url"]
        }
    elif mode == "MANDATE":
        payload = {
            "payment_mode": "MANDATE",
            "client_code": payment_data["client_code"],
            "order_ids": order_ids,
            "mandate_id": str(payment_data["mandate_id"])
        }
    else:
        raise ValueError(f"Unsupported payment_mode: {mode}")

    client = NSEClient(creds)
    return client.post("/nsemfdesk/api/v2/payments/purchase_payment", payload)
