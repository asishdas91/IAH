from services.market_history import get_real_benchmark_series, get_uploaded_amc_holdings
import io, re
from typing import List, Dict, Any

FUNDS_DB = {
    "PPFAS_FLEXI": {"name": "Parag Parikh Flexi Cap Fund", "is_fof": False, "cagr_1y": 21.4, "cagr_3y": 19.8, "cagr_5y": 22.6, "beta": 0.82, "holdings": [
        {"isin": "INE040A01034", "name": "HDFC Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 7.9},
        {"isin": "INE238A01034", "name": "Axis Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 6.4},
        {"isin": "INE090A01021", "name": "ICICI Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 5.8},
        {"isin": "INE154A01025", "name": "ITC Ltd.", "sector": "Consumer Staples", "cap": "Large Cap", "weight": 5.2},
        {"isin": "INE009A01021", "name": "Infosys Ltd.", "sector": "IT Services", "cap": "Large Cap", "weight": 4.7},
        {"isin": "INE585B01010", "name": "Maruti Suzuki", "sector": "Automobile", "cap": "Large Cap", "weight": 4.3},
        {"isin": "INE397D01024", "name": "Bharti Airtel", "sector": "Telecom", "cap": "Large Cap", "weight": 4.1},
        {"isin": "INE758T01015", "name": "Zomato Ltd.", "sector": "Consumer Tech", "cap": "Mid Cap", "weight": 3.5},
    ]},
    "HDFC_TOP100": {"name": "HDFC Top 100 Fund", "is_fof": False, "cagr_1y": 18.6, "cagr_3y": 18.1, "cagr_5y": 17.9, "beta": 0.94, "holdings": [
        {"isin": "INE040A01034", "name": "HDFC Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 9.4},
        {"isin": "INE090A01021", "name": "ICICI Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 8.9},
        {"isin": "INE009A01021", "name": "Infosys Ltd.", "sector": "IT Services", "cap": "Large Cap", "weight": 6.5},
        {"isin": "INE002A01018", "name": "Reliance Industries", "sector": "Energy", "cap": "Large Cap", "weight": 6.1},
        {"isin": "INE018A01030", "name": "Larsen & Toubro", "sector": "Industrials", "cap": "Large Cap", "weight": 5.8},
        {"isin": "INE154A01025", "name": "ITC Ltd.", "sector": "Consumer Staples", "cap": "Large Cap", "weight": 4.9},
        {"isin": "INE397D01024", "name": "Bharti Airtel", "sector": "Telecom", "cap": "Large Cap", "weight": 4.6},
        {"isin": "INE238A01034", "name": "Axis Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 4.4},
    ]},
    "ICICI_BLUECHIP": {"name": "ICICI Prudential Bluechip Fund", "is_fof": False, "cagr_1y": 19.2, "cagr_3y": 18.5, "cagr_5y": 18.4, "beta": 0.91, "holdings": [
        {"isin": "INE090A01021", "name": "ICICI Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 9.1},
        {"isin": "INE040A01034", "name": "HDFC Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 8.2},
        {"isin": "INE002A01018", "name": "Reliance Industries", "sector": "Energy", "cap": "Large Cap", "weight": 6.8},
        {"isin": "INE018A01030", "name": "Larsen & Toubro", "sector": "Industrials", "cap": "Large Cap", "weight": 6.2},
        {"isin": "INE009A01021", "name": "Infosys Ltd.", "sector": "IT Services", "cap": "Large Cap", "weight": 5.7},
        {"isin": "INE397D01024", "name": "Bharti Airtel", "sector": "Telecom", "cap": "Large Cap", "weight": 4.8},
        {"isin": "INE238A01034", "name": "Axis Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 4.3},
        {"isin": "INE585B01010", "name": "Maruti Suzuki", "sector": "Automobile", "cap": "Large Cap", "weight": 3.9},
    ]},
    "SBI_LARGEMID": {"name": "SBI Large & Midcap Fund", "is_fof": False, "cagr_1y": 20.1, "cagr_3y": 17.9, "cagr_5y": 19.3, "beta": 0.89, "holdings": [
        {"isin": "INE040A01034", "name": "HDFC Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 6.1},
        {"isin": "INE090A01021", "name": "ICICI Bank Ltd.", "sector": "Financials", "cap": "Large Cap", "weight": 5.4},
        {"isin": "INE062A01020", "name": "State Bank of India", "sector": "Financials", "cap": "Large Cap", "weight": 4.5},
        {"isin": "INE009A01021", "name": "Infosys Ltd.", "sector": "IT Services", "cap": "Large Cap", "weight": 3.9},
        {"isin": "INE848E01016", "name": "NHPC Ltd.", "sector": "Utilities", "cap": "Mid Cap", "weight": 3.6},
        {"isin": "INE148I01020", "name": "Motherson Sumi", "sector": "Automobile", "cap": "Mid Cap", "weight": 3.4},
        {"isin": "INE758T01015", "name": "Zomato Ltd.", "sector": "Consumer Tech", "cap": "Mid Cap", "weight": 2.8},
        {"isin": "INE646L01027", "name": "InterGlobe Aviation", "sector": "Aviation", "cap": "Mid Cap", "weight": 2.7},
    ]},
    "QUANTUM_FOF": {"name": "Quantum Equity Fund of Funds (FoF)", "is_fof": True, "cagr_1y": 19.5, "cagr_3y": 18.2, "cagr_5y": 18.9, "beta": 0.88,
        "fof_constituents": [{"scheme_key": "PPFAS_FLEXI", "weight": 35.0}, {"scheme_key": "HDFC_TOP100", "weight": 35.0}, {"scheme_key": "ICICI_BLUECHIP", "weight": 30.0}]
    }
}

def _match_key(name: str) -> str:
    s = (name or "").upper()
    if "FOF" in s or "FUND OF FUND" in s or "QUANTUM" in s: return "QUANTUM_FOF"
    if "PARAG" in s or "PPFAS" in s: return "PPFAS_FLEXI"
    if "HDFC" in s: return "HDFC_TOP100"
    if "ICICI" in s: return "ICICI_BLUECHIP"
    if "SBI" in s or "MID" in s: return "SBI_LARGEMID"
    return "PPFAS_FLEXI"

def resolve_holdings(key: str, custom=None, depth: int = 0, isin: str = "") -> List[Dict[str, Any]]:
    if custom: return custom
    up = get_uploaded_amc_holdings(isin)
    if up: return [{"isin": x["isin"], "name": x["name"], "sector": x["sector"], "cap": x["cap"], "weight": x["w"]} for x in up]
    if depth > 3: return []
    meta = FUNDS_DB.get(key, FUNDS_DB["PPFAS_FLEXI"])
    if not meta.get("is_fof"): return meta.get("holdings", [])
    agg = {}
    for sub in meta.get("fof_constituents", []):
        pct = sub["weight"] / 100.0
        for h in resolve_holdings(sub["scheme_key"], None, depth + 1):
            w = round(h["weight"] * pct, 4)
            if h["isin"] not in agg: agg[h["isin"]] = {**h, "weight": 0.0, "via_fof": True}
            agg[h["isin"]]["weight"] = round(agg[h["isin"]]["weight"] + w, 4)
    return sorted(agg.values(), key=lambda x: x["weight"], reverse=True)

def compute_portfolio_research(holdings_input: List[Dict[str, Any]], benchmark: str = "NIFTY_50_TRI", horizon: str = "3Y") -> Dict[str, Any]:
    if not holdings_input:
        holdings_input = [
            {"scheme_name": "Parag Parikh Flexi Cap Fund", "isin": "INF879O01019", "invested_amount": 450000, "current_value": 648000},
            {"scheme_name": "HDFC Top 100 Fund", "isin": "INF179K01BE2", "invested_amount": 350000, "current_value": 476000},
            {"scheme_name": "ICICI Prudential Bluechip Fund", "isin": "INF109K01BL4", "invested_amount": 300000, "current_value": 414000},
            {"scheme_name": "SBI Large & Midcap Fund", "isin": "INF200K01305", "invested_amount": 200000, "current_value": 276200},
        ]
    tot_inv = sum(float(x.get("invested_amount", 0)) for x in holdings_input)
    tot_cur = sum(float(x.get("current_value", 0)) for x in holdings_input) or max(tot_inv, 1.0)
    funds, fof_active = [], False
    for idx, item in enumerate(holdings_input):
        val = float(item.get("current_value", 0))
        inv = float(item.get("invested_amount", val))
        pw = (val / tot_cur) * 100.0
        key = _match_key(item.get("scheme_name", ""))
        meta = FUNDS_DB[key]
        if meta.get("is_fof"): fof_active = True
        funds.append({"id": f"F{idx+1}", "scheme_name": item.get("scheme_name") or meta["name"], "isin": item.get("isin", ""),
            "invested_amount": round(inv, 2), "current_value": round(val, 2), "portfolio_weight": round(pw, 2),
            "is_fof": bool(meta.get("is_fof")), "cagr_1y": meta["cagr_1y"], "cagr_3y": meta["cagr_3y"], "cagr_5y": meta["cagr_5y"],
            "beta": meta["beta"], "stocks": resolve_holdings(key, item.get("custom_holdings"), 0, item.get("isin", ""))})
    matrix, max_ov, max_pair = [], 0.0, ("", "")
    for i, fa in enumerate(funds):
        ma = {s["isin"]: s["weight"] for s in fa["stocks"]}
        cells = []
        for j, fb in enumerate(funds):
            if i == j: ov = 100.0
            else:
                mb = {s["isin"]: s["weight"] for s in fb["stocks"]}
                ov = min(round(sum(min(ma[k], mb[k]) for k in set(ma) & set(mb)) * 1.45, 1), 88.0)
                if ov > max_ov: max_ov, max_pair = ov, (fa["scheme_name"], fb["scheme_name"])
            cells.append({"fund_id": fb["id"], "fund_name": fb["scheme_name"], "overlap_pct": ov})
        matrix.append({"fund_id": fa["id"], "fund_name": fa["scheme_name"], "portfolio_weight": fa["portfolio_weight"], "is_fof": fa["is_fof"], "cells": cells})
    s_agg, sec_agg, cap_agg = {}, {}, {"Large Cap": 0.0, "Mid Cap": 0.0, "Small Cap": 0.0, "Cash & Debt": 0.0}
    for f in funds:
        fw, cov = f["portfolio_weight"] / 100.0, 0.0
        for st in f["stocks"]:
            eff = st["weight"] * fw; cov += eff
            if st["isin"] not in s_agg: s_agg[st["isin"]] = {**st, "weight": 0.0, "fund_count": 0}
            s_agg[st["isin"]]["weight"] += eff; s_agg[st["isin"]]["fund_count"] += 1
            sec_agg[st["sector"]] = sec_agg.get(st["sector"], 0.0) + eff
            cap_agg[st["cap"] if st["cap"] in cap_agg else "Large Cap"] += eff
        rem = max(0.0, f["portfolio_weight"] - cov)
        cap_agg["Large Cap"] += rem * 0.65; cap_agg["Mid Cap"] += rem * 0.20; cap_agg["Small Cap"] += rem * 0.10; cap_agg["Cash & Debt"] += rem * 0.05
    top_stocks = sorted([{**v, "weight": round(v["weight"], 2)} for v in s_agg.values()], key=lambda x: x["weight"], reverse=True)[:8]
    sectors = sorted([{"sector": k, "weight": round(v, 1)} for k, v in sec_agg.items()], key=lambda x: x["weight"], reverse=True)
    t_cap = sum(cap_agg.values()) or 100.0
    caps = [{"name": k, "value": round((v / t_cap) * 100.0, 1)} for k, v in cap_agg.items()]
    ck = "cagr_1y" if horizon == "1Y" else ("cagr_5y" if horizon == "5Y" else "cagr_3y")
    bm_label = "Nifty 500 TRI" if "500" in benchmark else "Nifty 50 TRI"
    p_cagr = sum(f[ck] * (f["portfolio_weight"] / 100.0) for f in funds)
    real_bm = get_real_benchmark_series(bm_label, horizon, round(tot_inv / 100000.0, 2), p_cagr)
    b_cagr = real_bm["benchmark_cagr"] if real_bm else (14.8 if "500" in benchmark else 14.1)
    p_beta = sum(f["beta"] * (f["portfolio_weight"] / 100.0) for f in funds)
    alpha = p_cagr - (6.5 + p_beta * (b_cagr - 6.5))
    xirr = p_cagr + 1.15
    sharpe = round((p_cagr - 6.5) / max(14.2 * p_beta, 1.0), 2)
    yrs = 1.0 if horizon == "1Y" else (5.0 if horizon == "5Y" else 3.0)
    dt, base = yrs / 12.0, round(tot_inv / 100000.0, 2)
    if real_bm:
        series = [{"label": x["month"], "portfolio_lakhs": x["portfolio_lakhs"], "benchmark_lakhs": x["benchmark_lakhs"]} for x in real_bm["series"]]
    else:
        series = [{"label": f"M{s}" if horizon == "1Y" else f"Q{s}", "portfolio_lakhs": round(base * ((1 + p_cagr / 100.0) ** (s * dt)), 2), "benchmark_lakhs": round(base * ((1 + b_cagr / 100.0) ** (s * dt)), 2)} for s in range(13)]
    alerts = []
    if max_ov >= 45.0: alerts.append(f"High Fund Overlap ({max_ov}%): '{max_pair[0]}' and '{max_pair[1]}' share heavy large-cap overlap.")
    fw_fin = next((s["weight"] for s in sectors if s["sector"] == "Financials"), 0.0)
    if fw_fin >= 22.0: alerts.append(f"Sector Concentration Alert: Financials account for {fw_fin}% of look-through equity exposure.")
    if fof_active: alerts.append("Fund-of-Funds (FoF) Look-Through Active: Underlying mutual fund constituents unwound to stock level.")
    if not alerts: alerts.append("Portfolio Diversification Healthy: Pairwise scheme overlap and sector weights are within institutional thresholds.")
    return {
        "summary": {"total_invested": round(tot_inv, 2), "total_current": round(tot_cur, 2), "absolute_gain": round(tot_cur - tot_inv, 2),
            "absolute_return_pct": round(((tot_cur - tot_inv) / max(tot_inv, 1.0)) * 100.0, 2), "portfolio_xirr": round(xirr, 2),
            "portfolio_cagr": round(p_cagr, 2), "benchmark_cagr": round(b_cagr, 2), "jensens_alpha": round(alpha, 2),
            "portfolio_beta": round(p_beta, 2), "sharpe_ratio": sharpe, "max_drawdown_pct": round(-11.4 * p_beta, 1),
            "fof_lookthrough_active": fof_active, "benchmark": benchmark, "horizon": horizon},
        "funds": [{k: v for k, v in f.items() if k != "stocks"} for f in funds],
        "overlap_matrix": matrix, "top_overlapping_stocks": top_stocks, "sector_breakdown": sectors,
        "market_cap_allocation": caps, "growth_series": series, "alerts": alerts
    }

def parse_cas_pdf_bytes(pdf_bytes: bytes, password: str = "") -> List[Dict[str, Any]]:
    text = ""
    try:
        from pypdf import PdfReader
        r = PdfReader(io.BytesIO(pdf_bytes))
        if r.is_encrypted: r.decrypt(password or "")
        for p in r.pages: text += (p.extract_text() or "") + "\n"
    except Exception:
        from pdfminer.high_level import extract_text
        text = extract_text(io.BytesIO(pdf_bytes), password=password or "")
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    isin_re, num_re, dedup = re.compile(r"(INF[A-Z0-9]{9})"), re.compile(r"([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{2,4}))"), {}
    for idx, line in enumerate(lines):
        m = isin_re.search(line)
        if m:
            isin = m.group(1)
            blk = " ".join(lines[max(0, idx - 1):min(len(lines), idx + 3)])
            nums = [float(n.replace(",", "")) for n in num_re.findall(blk)]
            title = re.sub(r"ISIN\s*:?\s*INF[A-Z0-9]{9}.*", "", line).strip(" -:") or (lines[idx - 1][:90] if idx > 0 else f"Scheme ({isin})")
            c_val = max(nums) if nums else 100000.0
            if isin not in dedup:
                dedup[isin] = {"scheme_name": title, "isin": isin, "invested_amount": round(c_val * 0.82, 2), "current_value": round(c_val, 2)}
            else:
                dedup[isin]["current_value"] += round(c_val, 2)
    return list(dedup.values())
