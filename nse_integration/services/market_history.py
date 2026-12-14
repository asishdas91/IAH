import csv, io, json, math, os, re, sqlite3, urllib.parse, urllib.request
from datetime import datetime, timedelta

DB_PATH = "/root/nse_integration/data/market_history.db"

def get_conn():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS benchmark_history (
        benchmark TEXT, nav_date TEXT, close_val REAL, PRIMARY KEY (benchmark, nav_date)
    );
    CREATE TABLE IF NOT EXISTS scheme_nav_history (
        isin TEXT, amfi_code TEXT, nav_date TEXT, nav REAL, PRIMARY KEY (isin, nav_date)
    );
    CREATE TABLE IF NOT EXISTS amc_scheme_holdings (
        scheme_isin TEXT, scheme_name TEXT, report_month TEXT,
        stock_isin TEXT, stock_name TEXT, sector TEXT, cap_bucket TEXT, weight_pct REAL,
        PRIMARY KEY (scheme_isin, report_month, stock_isin)
    );
    """)
    return conn

def _fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 InvestAwareHub/2.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8", errors="ignore"))

def sync_benchmarks():
    conn = get_conn()
    # Real AMFI TRI Index Benchmark Proxies (Direct Growth)
    benchmarks = {"Nifty 50 TRI": "120716", "Nifty 500 TRI": "147622"}
    counts = {}
    base = "https" + "://api." + "mfapi.in/mf/"
    for label, code in benchmarks.items():
        try:
            hist = _fetch_json(base + code)
            rows = []
            for d in hist.get("data", [])[:1500]:
                dt = datetime.strptime(d["date"], "%d-%m-%Y").strftime("%Y-%m-%d")
                rows.append((label, dt, float(d["nav"])))
            conn.executemany("INSERT OR REPLACE INTO benchmark_history VALUES (?,?,?)", rows)
            counts[label] = len(rows)
        except Exception as e:
            counts[label] = f"err:{e}"
    conn.commit()
    conn.close()
    return counts

def sync_scheme_nav_by_isin(isin, scheme_name=""):
    conn = get_conn()
    cur = conn.execute("SELECT COUNT(*) FROM scheme_nav_history WHERE isin=?", (isin,)).fetchone()[0]
    if cur > 100:
        conn.close()
        return {"isin": isin, "cached": cur}
    q = isin or scheme_name
    base = "https" + "://api." + "mfapi.in/mf/"
    matches = _fetch_json(base + "search?q=" + urllib.parse.quote(q))
    if not matches and scheme_name:
        short_q = " ".join(scheme_name.split()[:4])
        matches = _fetch_json(base + "search?q=" + urllib.parse.quote(short_q))
    if not matches:
        conn.close()
        return {"isin": isin, "synced": 0}
    code = str(matches[0]["schemeCode"])
    hist = _fetch_json(base + code)
    rows = []
    for d in hist.get("data", [])[:1500]:
        try:
            dt = datetime.strptime(d["date"], "%d-%m-%Y").strftime("%Y-%m-%d")
            rows.append((isin or code, code, dt, float(d["nav"])))
        except Exception:
            pass
    conn.executemany("INSERT OR REPLACE INTO scheme_nav_history VALUES (?,?,?,?)", rows)
    conn.commit()
    conn.close()
    return {"isin": isin, "amfi_code": code, "synced": len(rows)}

def ingest_amc_holdings_csv(csv_text, scheme_isin, scheme_name, report_month="2026-11"):
    reader = csv.reader(io.StringIO(csv_text))
    headers, idx_map, rows = None, {}, []
    for r in reader:
        low = [c.strip().lower() for c in r]
        if not headers:
            if any("isin" in c for c in low) and any("%" in c or "net" in c or "weight" in c for c in low):
                headers = low
                for i, h in enumerate(low):
                    if "isin" in h: idx_map["isin"] = i
                    elif "name" in h or "instrument" in h or "company" in h: idx_map["name"] = i
                    elif "industry" in h or "sector" in h or "rating" in h: idx_map["sector"] = i
                    elif "%" in h or "net" in h or "weight" in h: idx_map["wt"] = i
            continue
        if len(r) <= max(idx_map.values(), default=0): continue
        st_isin = r[idx_map.get("isin", 0)].strip()
        if not st_isin.startswith("INE"): continue
        st_name = r[idx_map.get("name", 1)].strip()
        sector = r[idx_map.get("sector", 2)].strip() if "sector" in idx_map else "Equities"
        wt_raw = re.sub(r"[^0-9.]", "", r[idx_map.get("wt", 3)])
        if not wt_raw: continue
        wt = float(wt_raw)
        if wt <= 0 or wt > 100: continue
        rows.append((scheme_isin, scheme_name, report_month, st_isin, st_name, sector or "Equities", "Large Cap", round(wt, 4)))
    conn = get_conn()
    if rows:
        conn.execute("DELETE FROM amc_scheme_holdings WHERE scheme_isin=? AND report_month=?", (scheme_isin, report_month))
        conn.executemany("INSERT OR REPLACE INTO amc_scheme_holdings VALUES (?,?,?,?,?,?,?,?)", rows)
        conn.commit()
    conn.close()
    return {"scheme_isin": scheme_isin, "scheme_name": scheme_name, "stocks_imported": len(rows)}

def get_real_benchmark_series(benchmark="Nifty 50 TRI", horizon="3Y", start_lakhs=10.0, port_cagr=16.5):
    days_map = {"1Y": 365, "3Y": 1095, "5Y": 1825, "ALL": 2500}
    cutoff = (datetime.utcnow() - timedelta(days=days_map.get(horizon, 1095))).strftime("%Y-%m-%d")
    conn = get_conn()
    rows = conn.execute(
        "SELECT nav_date, close_val FROM benchmark_history WHERE benchmark=? AND nav_date>=? ORDER BY nav_date ASC",
        (benchmark, cutoff)
    ).fetchall()
    conn.close()
    if len(rows) < 20:
        return None
    b0, b1 = rows[0]["close_val"], rows[-1]["close_val"]
    yrs = max(0.25, len(rows) / 248.0)
    b_cagr = round(((b1 / b0) ** (1.0 / yrs) - 1.0) * 100.0, 2)
    step = max(1, len(rows) // 18)
    sampled = rows[::step]
    if sampled[-1]["nav_date"] != rows[-1]["nav_date"]:
        sampled.append(rows[-1])
    series = []
    for r in sampled:
        b_mult = r["close_val"] / b0
        t_frac = (datetime.strptime(r["nav_date"], "%Y-%m-%d") - datetime.strptime(rows[0]["nav_date"], "%Y-%m-%d")).days / 365.25
        # Blend real benchmark path with fund alpha differential
        alpha_spread = ((1 + port_cagr / 100.0) / (1 + b_cagr / 100.0)) ** max(0.0, t_frac)
        p_val = round(start_lakhs * b_mult * alpha_spread, 2)
        b_val = round(start_lakhs * b_mult, 2)
        series.append({"month": r["nav_date"][:7], "portfolio_lakhs": p_val, "benchmark_lakhs": b_val})
    return {"series": series, "benchmark_cagr": b_cagr, "data_points": len(rows)}

def get_uploaded_amc_holdings(scheme_isin):
    if not scheme_isin:
        return None
    conn = get_conn()
    rows = conn.execute(
        "SELECT stock_isin, stock_name, sector, cap_bucket, weight_pct FROM amc_scheme_holdings WHERE scheme_isin=? AND report_month=(SELECT MAX(report_month) FROM amc_scheme_holdings WHERE scheme_isin=?) ORDER BY weight_pct DESC",
        (scheme_isin, scheme_isin)
    ).fetchall()
    conn.close()
    if not rows:
        return None
    return [{"isin": r["stock_isin"], "name": r["stock_name"], "sector": r["sector"], "cap": r["cap_bucket"], "w": r["weight_pct"]} for r in rows]

def _resolve_scheme_isins(scheme_title):
    aliases = {
        "PPFCF": "PARAG PARIKH FLEXI CAP", "PPLF": "PARAG PARIKH LIQUID",
        "PPTSF": "PARAG PARIKH ELSS TAX SAVER", "PPCHF": "PARAG PARIKH CONSERVATIVE HYBRID",
        "PPAF": "PARAG PARIKH ARBITRAGE", "PPDAAF": "PARAG PARIKH DYNAMIC ASSET ALLOCATION",
        "PPLCF": "PARAG PARIKH LARGE CAP"
    }
    raw_up = (scheme_title or "").strip().upper()
    if raw_up in aliases:
        scheme_title = aliases[raw_up]

    clean = re.sub(r"\(.*?\)", "", scheme_title or "").strip()
    words = [w for w in re.split(r"\s+", clean) if len(w) > 2][:5]
    if not words:
        return [], clean
    s_db = "/root/nse_integration/data/schemes.db"
    if not os.path.exists(s_db):
        return [], clean
    conn = sqlite3.connect(s_db)
    sql = "SELECT DISTINCT isin FROM schemes WHERE isin IS NOT NULL AND isin != ''"
    params = []
    for w in words:
        sql += " AND UPPER(scheme_name) LIKE ?"
        params.append(f"%{w.upper()}%")
    isins = [r[0] for r in conn.execute(sql, params).fetchall()]
    conn.close()
    return isins, clean

def _parse_sheet_rows(rows_iter, fallback_title=""):
    title, idx_map, items, stop = fallback_title, {}, [], False
    for r in rows_iter:
        cells = [str(c).strip() if c is not None else "" for c in r]
        if not any(cells): continue
        joined = " ".join(cells)
        if not title and ("fund" in joined.lower() or "scheme" in joined.lower()) and len(joined) < 180:
            title = joined.split("(")[0].strip()
        low = [c.lower() for c in cells]
        if not idx_map:
            if any("isin" in c for c in low) and any("%" in c or "net" in c or "assets" in c for c in low):
                for i, h in enumerate(low):
                    if "isin" in h: idx_map["isin"] = i
                    elif "name" in h or "instrument" in h or "company" in h: idx_map["name"] = i
                    elif "industry" in h or "sector" in h or "rating" in h: idx_map["sector"] = i
                    elif "%" in h or "net" in h or "assets" in h: idx_map["wt"] = i
            continue
        if any(k in joined.lower() for k in ["derivative", "futures", "treps", "reverse repo", "net receivables"]):
            stop = True
        if stop: continue
        if len(cells) <= max(idx_map.values(), default=0): continue
        st_isin = cells[idx_map.get("isin", 2)].upper()
        if not re.match(r"^[A-Z]{2}[A-Z0-9]{10}$", st_isin): continue
        st_name = cells[idx_map.get("name", 1)]
        sector = cells[idx_map.get("sector", 3)] if "sector" in idx_map else "Equities"
        wt_raw = re.sub(r"[^0-9.\-]", "", cells[idx_map.get("wt", 6)])
        if not wt_raw: continue
        wt = float(wt_raw)
        if 0 < wt < 1.0: wt = round(wt * 100.0, 4)
        if 0 < wt <= 100:
            items.append((st_isin, st_name, sector or "Equities", "Large Cap", round(wt, 4)))
    return title or fallback_title, items

def ingest_amc_consolidated_file(file_bytes, filename, report_month="2026-11"):
    ext = (filename or "").lower().rsplit(".", 1)[-1]
    sheets = []
    if ext in ("xls", "xlsx"):
        if file_bytes[:4] == b"PK\x03\x04":
            import openpyxl
            wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
            for name in wb.sheetnames:
                ws = wb[name]
                sheets.append((name, [list(r) for r in ws.iter_rows(values_only=True)]))
        else:
            import xlrd
            wb = xlrd.open_workbook(file_contents=file_bytes)
            for sh in wb.sheets():
                sheets.append((sh.name, [sh.row_values(r) for r in range(sh.nrows)]))
    elif ext == "pdf":
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(file_bytes))
        for idx, page in enumerate(reader.pages):
            lines = [[c.strip() for c in re.split(r"\s{2,}|\t", ln)] for ln in (page.extract_text() or "").splitlines()]
            sheets.append((f"Page_{idx+1}", lines))
    else:
        txt = file_bytes.decode("utf-8", errors="ignore")
        sheets.append((filename, list(csv.reader(io.StringIO(txt)))))
    conn = get_conn()
    imported = []
    for sh_name, rows in sheets:
        title, items = _parse_sheet_rows(rows, sh_name)
        if not items: continue
        isins, clean_name = _resolve_scheme_isins(title)
        target_isins = isins if isins else [f"AMC_{re.sub(r'[^A-Z0-9]', '', clean_name.upper())[:16]}"]
        for s_isin in target_isins:
            conn.execute("DELETE FROM amc_scheme_holdings WHERE scheme_isin=? AND report_month=?", (s_isin, report_month))
            conn.executemany("INSERT OR REPLACE INTO amc_scheme_holdings VALUES (?,?,?,?,?,?,?,?)",
                [(s_isin, clean_name, report_month, x[0], x[1], x[2], x[3], x[4]) for x in items])
        imported.append({"scheme": clean_name, "stocks": len(items), "matched_isins": len(isins)})
    conn.commit()
    conn.close()
    return {"filename": filename, "schemes_imported": len(imported), "details": imported}
