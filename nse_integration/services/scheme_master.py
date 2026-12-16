import sqlite3
import os
import re
from datetime import datetime
from core.client import NSEClient
from core.models import TenantCredentials

DB_PATH = "data/schemes.db"

def init_db():
    os.makedirs("data", exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("""
        CREATE TABLE IF NOT EXISTS schemes (
            nse_scheme_code TEXT PRIMARY KEY,
            amc_code TEXT,
            isin TEXT,
            scheme_name TEXT,
            scheme_type TEXT,
            plan_category TEXT,
            purchase_allowed TEXT,
            sip_allowed TEXT,
            redemption_allowed TEXT,
            amc_active TEXT,
            min_purchase_amt REAL,
            min_sip_amt REAL,
            latest_nav REAL DEFAULT 0.0,
            nav_date TEXT,
            updated_at TEXT
        )
    """)
    c.execute("CREATE INDEX IF NOT EXISTS idx_scheme_name ON schemes(scheme_name)")
    c.execute("CREATE INDEX IF NOT EXISTS idx_plan_category ON schemes(plan_category)")
    c.execute("CREATE INDEX IF NOT EXISTS idx_amc_code ON schemes(amc_code)")
    # upgrade older databases in place
    have = {r[1] for r in c.execute("PRAGMA table_info(schemes)")}
    for col in ("redemption_allowed", "amc_active"):
        if col not in have:
            c.execute(f"ALTER TABLE schemes ADD COLUMN {col} TEXT")
    conn.commit()
    conn.close()

def _extract_raw_text(raw_response) -> str:
    if isinstance(raw_response, str):
        return raw_response
    if isinstance(raw_response, dict):
        for key in ("raw_text", "master_data", "data", "file_data", "content"):
            val = raw_response.get(key)
            if isinstance(val, str) and val.strip():
                return val
    return ""


# Fallback column positions (NSE SCH master v1.9.x) used only if the header row is missing.
_FALLBACK = {"SCHEME CODE":1,"ISIN":4,"AMC CODE":5,"SCHEME TYPE":6,"PLAN TYPE":7,"SCHEME NAME":8,
             "PURCHASE ALLOWED":9,"NEW PURCHASE MIN AMOUNT":11,"REDEMPTION ALLOWED":16,
             "AMC ACTIVE FLAG":26,"SIP ALLOWED":28}

def classify_plan(plan_type: str, scheme_name: str) -> str:
    """DIRECT / REGULAR / UNKNOWN from the name (NSE PLAN TYPE column is 'NORMAL' for everything)."""
    text = f"{plan_type} {scheme_name}".upper()
    words = set(re.findall(r"[A-Z]+", text))
    # substring match so joined names such as "FUNDREGULAR GROWTH" are recognised
    direct = "DIRECT" in text or "DIR" in words
    regular = "REGULAR" in text or "REG" in words
    if direct and not regular:
        return "DIRECT"
    if regular and not direct:
        return "REGULAR"
    return "UNKNOWN"

def plan_allowed(role: str, plan_category: str) -> bool:
    """MFD: everything except DIRECT. RIA: DIRECT only. Unknown role: nothing."""
    r = (role or "").upper()
    if r == "RIA":
        return plan_category == "DIRECT"
    if r == "MFD":
        return plan_category != "DIRECT"
    return False

def parse_sch_text(raw_text: str) -> list:
    """Parse the pipe-delimited SCH master into dicts. Uses header names when present."""
    idx = dict(_FALLBACK)
    out = []
    for line in raw_text.splitlines():
        line = line.strip()
        if not line or "|" not in line:
            continue
        cols = [c.strip() for c in line.split("|")]
        if cols[0].upper() == "UNIQUE SR NO":
            idx = {name.upper(): i for i, name in enumerate(cols)}
            for k, v in _FALLBACK.items():
                idx.setdefault(k, v)
            continue
        def g(name, default=""):
            i = idx.get(name)
            return cols[i] if i is not None and i < len(cols) else default
        code = g("SCHEME CODE")
        if not code or len(cols) < 9:
            continue
        try:
            minamt = float(g("NEW PURCHASE MIN AMOUNT") or 0)
        except ValueError:
            minamt = 0.0
        name = g("SCHEME NAME")
        out.append({
            "nse_scheme_code": code, "isin": g("ISIN"), "amc_code": g("AMC CODE"),
            "scheme_type": g("SCHEME TYPE"), "scheme_name": name,
            "plan_category": classify_plan(g("PLAN TYPE"), name),
            "purchase_allowed": g("PURCHASE ALLOWED", "N").upper(),
            "sip_allowed": g("SIP ALLOWED", "N").upper(),
            "redemption_allowed": g("REDEMPTION ALLOWED", "N").upper(),
            "amc_active": g("AMC ACTIVE FLAG", "Y").upper(),
            "min_purchase_amt": minamt,
        })
    return out

def store_schemes(rows: list, db_path: str = None, prune_min_rows: int = 5000) -> dict:
    """Upsert parsed rows; remove rows no longer in NSE master when the file looks complete."""
    db = db_path or DB_PATH
    init_db_at(db)
    # NSE serves ARN (MFD) members a regular-plans-only master. When a complete master has no DIRECT plan at all,
    # names that carry no plan word (e.g. "... IDCW PAYOUT") are regular plans. If any DIRECT plan exists they stay UNKNOWN.
    inferred = 0
    if len(rows) > prune_min_rows and not any(r["plan_category"] == "DIRECT" for r in rows):
        for r in rows:
            if r["plan_category"] == "UNKNOWN":
                r["plan_category"] = "REGULAR"; inferred += 1
    conn = sqlite3.connect(db)
    c = conn.cursor()
    now = datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    for r in rows:
        c.execute("""
            INSERT INTO schemes (nse_scheme_code, amc_code, isin, scheme_name, scheme_type, plan_category,
              purchase_allowed, sip_allowed, redemption_allowed, amc_active, min_purchase_amt, min_sip_amt, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(nse_scheme_code) DO UPDATE SET amc_code=excluded.amc_code, isin=excluded.isin,
              scheme_name=excluded.scheme_name, scheme_type=excluded.scheme_type, plan_category=excluded.plan_category,
              purchase_allowed=excluded.purchase_allowed, sip_allowed=excluded.sip_allowed,
              redemption_allowed=excluded.redemption_allowed, amc_active=excluded.amc_active,
              min_purchase_amt=excluded.min_purchase_amt, updated_at=excluded.updated_at
        """, (r["nse_scheme_code"], r["amc_code"], r["isin"], r["scheme_name"], r["scheme_type"], r["plan_category"],
              r["purchase_allowed"], r["sip_allowed"], r["redemption_allowed"], r["amc_active"],
              r["min_purchase_amt"], r["min_purchase_amt"], now))
    removed = 0
    if len(rows) > prune_min_rows:
        removed = c.execute("DELETE FROM schemes WHERE updated_at != ?", (now,)).rowcount
    conn.commit()
    unknown = sum(1 for r in rows if r["plan_category"] == "UNKNOWN")
    counts = {k: sum(1 for r in rows if r["plan_category"] == k) for k in ("DIRECT", "REGULAR", "UNKNOWN")}
    conn.close()
    return {"records_processed": len(rows), "removed_stale": removed, "unknown_plan": unknown, "inferred_regular": inferred, "plan_counts": counts}

def init_db_at(db):
    global DB_PATH
    old = DB_PATH
    DB_PATH = db
    try:
        init_db()
    finally:
        DB_PATH = old

def sync_master_from_nse(creds: TenantCredentials, file_type: str = "SCH") -> dict:
    init_db()
    client = NSEClient(creds)
    ft = file_type.upper()
    res = client.post("/nsemfdesk/api/v2/reports/MASTER_DOWNLOAD", {"file_type": ft})
    if res["http_status"] != 200:
        return {"status": "failed", "http_status": res["http_status"], "details": res["data"]}
    raw_text = _extract_raw_text(res["data"])
    if not raw_text:
        return {"status": "empty_response", "file_type": ft}
    with open(f"data/last_{ft.lower()}_snapshot.txt", "w", encoding="utf-8") as f:
        f.write(raw_text)

    if ft == "SCH":
        info = store_schemes(parse_sch_text(raw_text))
        return {"status": "synced", "file_type": ft, **info}

    count = 0
    if ft == "NAV":
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        now = datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
        for line in raw_text.splitlines():
            cols = [x.strip() for x in line.strip().split("|")]
            if len(cols) < 7 or cols[0].upper() in ("NAV DATE", "NAV_DATE"):
                continue
            try:
                nav_val = float(cols[6])
            except ValueError:
                continue
            if c.execute("UPDATE schemes SET latest_nav=?, nav_date=?, updated_at=? WHERE nse_scheme_code=?",
                         (nav_val, cols[0], now, cols[1])).rowcount > 0:
                count += 1
        conn.commit()
        conn.close()
    return {"status": "synced", "file_type": ft, "records_processed": count}

sync_master_file = sync_master_from_nse

def get_scheme(code: str):
    init_db()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM schemes WHERE nse_scheme_code = ?", (code,)).fetchone()
    conn.close()
    return dict(row) if row else None

def search_schemes(role: str, query: str = "", limit: int = 25, purpose: str = "") -> list:
    init_db()
    r = (role or "").upper()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    sql = "SELECT * FROM schemes WHERE " + ("plan_category = 'DIRECT'" if r == "RIA" else "plan_category != 'DIRECT'")
    params = []
    p = (purpose or "").upper()
    if p == "PURCHASE":
        sql += " AND purchase_allowed = 'Y' AND IFNULL(amc_active,'Y') = 'Y'"
    elif p == "SIP":
        sql += " AND sip_allowed = 'Y' AND purchase_allowed = 'Y' AND IFNULL(amc_active,'Y') = 'Y'"
    elif p == "REDEEM":
        sql += " AND redemption_allowed = 'Y'"
    if query:
        sql += " AND (scheme_name LIKE ? OR nse_scheme_code LIKE ? OR isin LIKE ? OR amc_code LIKE ?)"
        params += [f"%{query}%"] * 4
    sql += " ORDER BY scheme_name LIMIT ?"
    params.append(max(1, min(int(limit), 200)))
    rows = [dict(x) for x in conn.execute(sql, params).fetchall()]
    conn.close()
    return rows
