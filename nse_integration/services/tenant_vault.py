import os
import sqlite3
import time
from typing import Dict, Any, Optional
from cryptography.fernet import Fernet
from core.models import TenantCredentials

PLATFORM_DB = "data/platform.db"
VAULT_KEY_FILE = "data/.vault.key"

def _get_cipher() -> Fernet:
    os.makedirs("data", exist_ok=True)
    if not os.path.exists(VAULT_KEY_FILE):
        key = Fernet.generate_key()
        with open(VAULT_KEY_FILE, "wb") as f:
            f.write(key)
        os.chmod(VAULT_KEY_FILE, 0o600)
    else:
        with open(VAULT_KEY_FILE, "rb") as f:
            key = f.read().strip()
    return Fernet(key)

def init_tenant_db():
    os.makedirs("data", exist_ok=True)
    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS tenants (
            tenant_id TEXT PRIMARY KEY,
            partner_name TEXT NOT NULL,
            role TEXT NOT NULL, -- MFD or RIA
            arn_ria_code TEXT NOT NULL,
            euin TEXT,
            environment TEXT DEFAULT 'UAT',
            member_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            encrypted_api_key TEXT NOT NULL,
            encrypted_api_secret TEXT NOT NULL,
            ip_whitelisted INTEGER DEFAULT 0,
            is_active INTEGER DEFAULT 1,
            created_at TEXT,
            updated_at TEXT
        )
    """)
    conn.commit()
    conn.close()

def upsert_tenant(data: Dict[str, Any]) -> Dict[str, Any]:
    init_tenant_db()
    cipher = _get_cipher()
    now_utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    enc_key = cipher.encrypt(data["api_key"].encode("utf-8")).decode("utf-8")
    enc_secret = cipher.encrypt(data["api_secret"].encode("utf-8")).decode("utf-8")

    conn = sqlite3.connect(PLATFORM_DB)
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO tenants (
            tenant_id, partner_name, role, arn_ria_code, euin, environment,
            member_id, user_id, encrypted_api_key, encrypted_api_secret,
            ip_whitelisted, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(tenant_id) DO UPDATE SET
            partner_name=excluded.partner_name,
            role=excluded.role,
            arn_ria_code=excluded.arn_ria_code,
            euin=excluded.euin,
            environment=excluded.environment,
            member_id=excluded.member_id,
            user_id=excluded.user_id,
            encrypted_api_key=excluded.encrypted_api_key,
            encrypted_api_secret=excluded.encrypted_api_secret,
            ip_whitelisted=excluded.ip_whitelisted,
            updated_at=excluded.updated_at
    """, (
        data["tenant_id"].strip(),
        data["partner_name"].strip(),
        data["role"].upper(),
        data["arn_ria_code"].strip().upper(),
        data.get("euin", "").strip().upper(),
        data.get("environment", "UAT").upper(),
        str(data["member_id"]).strip(),
        data["user_id"].strip(),
        enc_key,
        enc_secret,
        1 if data.get("ip_whitelisted", False) else 0,
        now_utc,
        now_utc
    ))
    conn.commit()
    conn.close()
    return {
        "status": "saved",
        "tenant_id": data["tenant_id"],
        "role": data["role"].upper(),
        "environment": data.get("environment", "UAT").upper()
    }

def get_tenant_credentials(tenant_id: str) -> Optional[TenantCredentials]:
    init_tenant_db()
    conn = sqlite3.connect(PLATFORM_DB)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM tenants WHERE tenant_id = ? AND is_active = 1", (tenant_id.strip(),))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return None

    cipher = _get_cipher()
    dec_key = cipher.decrypt(row["encrypted_api_key"].encode("utf-8")).decode("utf-8")
    dec_secret = cipher.decrypt(row["encrypted_api_secret"].encode("utf-8")).decode("utf-8")

    return TenantCredentials(
        tenant_id=row["tenant_id"],
        role=row["role"],
        environment=row["environment"],
        member_id=row["member_id"],
        user_id=row["user_id"],
        api_key=dec_key,
        api_secret=dec_secret,
        arn_ria_code=row["arn_ria_code"],
        euin=row["euin"] or ""
    )
