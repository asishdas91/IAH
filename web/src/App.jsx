import React, { useState, useEffect } from "react";
import { AdminWorkspace, PartnerCrmWorkspace } from "./components/RoleWorkspaces";
import { OnboardingWizard, OrderDesk, AgentsPanel, PayScriptsPanel, LedgerPanel } from "./components/OpsWorkspaces";

const INR = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const card = { background: "#fff", borderRadius: 14, padding: 18, border: "1px solid #e2e8f0", boxShadow: "0 1px 3px rgba(15,23,42,0.04)" };
const inp = { padding: "10px 12px", borderRadius: 9, border: "1px solid #cbd5e1", fontSize: 13, width: "100%", boxSizing: "border-box" };

export default function App() {
  const [token, setToken] = useState(localStorage.getItem("mf_token") || "");
  const [authMode, setAuthMode] = useState("login");
  const [authForm, setAuthForm] = useState({ email: "", password: "", full_name: "", mobile: "", tenant_code: "HOUSE_PROD" });
  const [authErr, setAuthErr] = useState("");
  const [tenantCfg, setTenantCfg] = useState({ tenant: { brand_name: "InvestAwareHub", primary_color: "#0F172A", accent_color: "#059669", license_role: "MFD", arn_ria_code: "NSE PROD", plan_tier: "PARTNER_PRO", kyc_credits: 25, aa_credits: 50 }, isPro: true });
  const [tab, setTab] = useState("xray");
  const [appEnv, setAppEnv] = useState("PROD"); // PROD or UAT, reported by the server
  const [mobMenu, setMobMenu] = useState(false);
  const [viewRole, setViewRole] = useState(""); // set from the server only (tenant-config); never user-selectable
  const [holdings, setHoldings] = useState([
    { scheme_name: "Parag Parikh Flexi Cap Fund", isin: "INF879O01019", invested_amount: 450000, current_value: 648000 },
    { scheme_name: "HDFC Top 100 Fund", isin: "INF179K01BE2", invested_amount: 350000, current_value: 476000 },
    { scheme_name: "ICICI Prudential Bluechip Fund", isin: "INF109K01BL4", invested_amount: 300000, current_value: 414000 },
    { scheme_name: "SBI Large & Midcap Fund", isin: "INF200K01305", invested_amount: 200000, current_value: 276200 },
  ]);
  const [benchmark, setBenchmark] = useState("NIFTY_50_TRI");
  const [horizon, setHorizon] = useState("3Y");
  const [research, setResearch] = useState(null);
  const [clientMeta, setClientMeta] = useState({ name: "Model Client", pan: "DEMO00001A", saved: [], status: "" });
  const [cmpQ, setCmpQ] = useState("");
  const [cmpResults, setCmpResults] = useState([]);
  const [amcCsv, setAmcCsv] = useState({ month: "2026-11", status: "" });
  const [importMode, setImportMode] = useState("CAS");
  const [casPass, setCasPass] = useState("");
  const [manualFund, setManualFund] = useState({ scheme_name: "Quantum Equity Fund of Funds (FoF)", invested_amount: 250000, current_value: 318000 });
  const [brandForm, setBrandForm] = useState({ brand_name: "InvestAwareHub", logo_url: "", primary_color: "#0F172A", accent_color: "#059669", custom_domain: "" });
  const [brandStatus, setBrandStatus] = useState("");

  const api = async (path, method = "GET", body = null) => {
    const res = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await res.json();
    if (res.status === 401 && token) { localStorage.removeItem("mf_token"); setToken(""); }
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  };

  const loadConfig = async () => {
    try {
      const cfg = await api("/api/saas/tenant-config");
      setTenantCfg(cfg);
      if (cfg.user_role) {
        setViewRole(cfg.user_role);
        // The platform owner lands on the Command Center, not the research demo.
        if (cfg.user_role === "SUPER_ADMIN") setTab((t) => (t === "xray" ? "admin" : t));
      }
      if (cfg.saved_portfolios) setClientMeta((c) => ({ ...c, saved: cfg.saved_portfolios }));
      if (cfg.tenant) setBrandForm({ brand_name: cfg.tenant.brand_name || "InvestAwareHub", logo_url: cfg.tenant.logo_url || "", primary_color: cfg.tenant.primary_color || "#0F172A", accent_color: cfg.tenant.accent_color || "#059669", custom_domain: cfg.tenant.custom_domain || "" });
    } catch {}
  };

  const runAnalysis = async (hList = holdings, b = benchmark, hz = horizon) => {
    try { const res = await api("/api/saas/research/analyze", "POST", { holdings: hList, benchmark: b, horizon: hz }); setResearch(res); } catch {}
  };

  useEffect(() => { fetch("/api/health").then((r) => r.json()).then((h) => { if (h.environment) { setAppEnv(h.environment); if (h.environment === "UAT") document.title = "[UAT] " + document.title; } }).catch(() => {}); }, []);
  useEffect(() => { if (token) { loadConfig(); runAnalysis(); } }, [token]);

  const primary = tenantCfg.tenant?.primary_color || "#0F172A";
  const accent = tenantCfg.tenant?.accent_color || "#059669";
  const brandName = tenantCfg.tenant?.brand_name || "InvestAwareHub";

  if (!token) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, background: "linear-gradient(135deg,#0f172a,#1e293b)" }}>
        {appEnv === "UAT" && <div style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 1000, background: "#f59e0b", color: "#111827", textAlign: "center", fontSize: 12.5, fontWeight: 700, padding: "4px 8px" }}>UAT - TEST ENVIRONMENT - NSE UAT, no real money or clients</div>}
        <form onSubmit={async (e) => { e.preventDefault(); setAuthErr(""); try { const r = await api(`/api/auth/${authMode}`, "POST", authForm); localStorage.setItem("mf_token", r.token); setToken(r.token); } catch (err) { setAuthErr(err.message); } }} style={{ ...card, width: "100%", maxWidth: 420, display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 21 }}>{brandName}</h2>
          <div style={{ fontSize: 12.5, color: "#64748b" }}>Institutional Mutual Fund Research & {appEnv === "UAT" ? "NSE UAT (test) environment" : "NSE PROD Execution"}</div>
          <div style={{ display: "flex", gap: 6, background: "#f1f5f9", padding: 4, borderRadius: 10 }}>
            {["login", "register"].map((m) => <button key={m} type="button" onClick={() => setAuthMode(m)} style={{ flex: 1, padding: 8, borderRadius: 8, border: "none", fontWeight: 600, background: authMode === m ? "#fff" : "transparent", cursor: "pointer" }}>{m === "login" ? "Sign In" : "Register"}</button>)}
          </div>
          {authMode === "register" && <><input required placeholder="Full Name" value={authForm.full_name} onChange={(e) => setAuthForm({ ...authForm, full_name: e.target.value })} style={inp} /><select value={authForm.user_role} onChange={(e) => setAuthForm({ ...authForm, user_role: e.target.value })} style={inp}><option value="ADVISOR">MFD / RIA Partner</option><option value="INVESTOR">End-Investor</option></select></>}
          <input required type="email" placeholder="Email" value={authForm.email} onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} style={inp} />
          <input required type="password" placeholder="Password" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} style={inp} />
          {authErr && <div style={{ color: "#dc2626", fontSize: 12.5 }}>{authErr}</div>}
          <button type="submit" style={{ background: accent, color: "#fff", border: "none", borderRadius: 10, padding: 12, fontWeight: 700, cursor: "pointer" }}>Continue →</button>
        </form>
      </div>
    );
  }

  const isSuper = viewRole === "SUPER_ADMIN";
  const isStaff = viewRole === "PARTNER_ADMIN" || viewRole === "RM";
  const isOwner = viewRole === "PARTNER_ADMIN";
  const isAgent = viewRole === "AGENT";
  const navItems = [
    ...(isSuper ? [{ id: "admin", label: "Platform Command Center" }] : []),
    ...(isStaff ? [{ id: "crm", label: "Partner Sales & Lead CRM" }] : []),
    { id: "xray", label: "Portfolio Research & X-Ray" },
    { id: "overlap", label: "Overlap & FoF Lab" },
    { id: "import", label: "CAS PDF & Manual Import" },
    ...(viewRole && !isSuper ? [{ id: "kyc", label: "5-Step KYC & Mandate" }, { id: "orders", label: "NSE Order Desk & Book" }] : []),
    ...(isOwner ? [{ id: "agents", label: "Sub-agents" }, { id: "payscripts", label: "Pay Scripts" }] : []),
    ...(isOwner || isAgent ? [{ id: "ledger", label: isAgent ? "My Earnings" : "Payouts & Ledger" }] : []),
    ...(viewRole === "PARTNER_ADMIN" ? [{ id: "whitelabel", label: "White-Label & Plans" }] : []),
  ];
  const s = research?.summary || {};

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "#f8fafc", color: "#0f172a" }}>
      {appEnv === "UAT" && <div style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 1000, background: "#f59e0b", color: "#111827", textAlign: "center", fontSize: 12.5, fontWeight: 700, padding: "4px 8px" }}>UAT - TEST ENVIRONMENT - NSE UAT, no real money or clients</div>}
      <aside className="desktop-sidebar" style={{ background: primary, color: "#fff", display: "flex", flexDirection: "column", padding: "20px 14px" }}>
        <div style={{ fontWeight: 800, fontSize: 17, padding: "4px 10px 16px", borderBottom: "1px solid rgba(255,255,255,0.12)" }}>{brandName}<div style={{ fontSize: 11, color: "#94a3b8", fontWeight: 500 }}>{tenantCfg.tenant?.license_role} • {tenantCfg.tenant?.arn_ria_code}</div></div>
        <nav style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 14, flex: 1 }}>
          {navItems.map((n) => <button key={n.id} onClick={() => setTab(n.id)} style={{ textAlign: "left", padding: "10px 12px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 600, fontSize: 13, background: tab === n.id ? accent : "transparent", color: tab === n.id ? "#fff" : "#cbd5e1" }}>{n.label}</button>)}
        </nav>
        <button onClick={() => { localStorage.removeItem("mf_token"); setToken(""); }} style={{ background: "rgba(255,255,255,0.1)", color: "#fff", border: "none", borderRadius: 8, padding: 9, cursor: "pointer", fontSize: 12 }}>Sign Out</button>
      </aside>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="mobile-topbar" style={{ background: primary, color: "#fff", padding: "12px 16px", justifyContent: "space-between", alignItems: "center", position: "sticky", top: 0, zIndex: 40 }}>
          <strong style={{ fontSize: 15 }}>{brandName}</strong>
          <button onClick={() => setMobMenu(!mobMenu)} style={{ background: accent, color: "#fff", border: "none", borderRadius: 6, padding: "6px 10px", fontWeight: 700 }}>☰</button>
        </div>
        {mobMenu && (
          <div style={{ background: primary, color: "#fff", padding: 14, display: "flex", flexDirection: "column", gap: 6 }}>
            {navItems.map((n) => <button key={n.id} onClick={() => { setTab(n.id); setMobMenu(false); }} style={{ textAlign: "left", padding: "10px 12px", borderRadius: 8, border: "none", background: tab === n.id ? accent : "rgba(255,255,255,0.08)", color: "#fff", fontWeight: 600 }}>{n.label}</button>)}
            <button onClick={() => { localStorage.removeItem("mf_token"); setToken(""); }} style={{ textAlign: "left", padding: "9px 12px", borderRadius: 8, border: "none", background: "#ef4444", color: "#fff", fontWeight: 600 }}>Sign Out</button>
          </div>
        )}
        <div className="main-pad" style={{ padding: 24, maxWidth: 1320, margin: "0 auto" }}>
          {tab === "admin" && <AdminWorkspace api={api} card={card} inp={inp} primary={primary} accent={accent} />}
          {tab === "crm" && <PartnerCrmWorkspace api={api} card={card} inp={inp} primary={primary} accent={accent} />}

          {tab === "xray" && research && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ ...card, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <select value="" onChange={(e) => { const f = clientMeta.saved.find((x) => String(x.id) === e.target.value); if (f) { const h = typeof f.holdings_json === "string" ? JSON.parse(f.holdings_json) : f.holdings_json; setClientMeta((c) => ({ ...c, name: f.client_name, pan: f.client_pan, status: "Loaded " + f.client_name })); setHoldings(h); runAnalysis(h); } }} style={{ ...inp, width: "auto" }}>
                    <option value="">Saved Clients ({clientMeta.saved.length})</option>
                    {clientMeta.saved.map((p) => <option key={p.id} value={p.id}>{p.client_name} ({p.client_pan})</option>)}
                  </select>
                  <input value={clientMeta.name} onChange={(e) => setClientMeta({ ...clientMeta, name: e.target.value })} style={{ ...inp, width: 160 }} />
                  <input value={clientMeta.pan} onChange={(e) => setClientMeta({ ...clientMeta, pan: e.target.value.toUpperCase() })} style={{ ...inp, width: 120 }} />
                  <button onClick={async () => { const r = await api("/api/saas/portfolios/save", "POST", { client_name: clientMeta.name, client_pan: clientMeta.pan, holdings }); const l = await api("/api/saas/portfolios"); setClientMeta((c) => ({ ...c, saved: l.portfolios || [], status: "Saved " + r.portfolio.client_name })); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "9px 12px", fontWeight: 600, cursor: "pointer" }}>Save Client</button>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <select value={benchmark} onChange={(e) => { setBenchmark(e.target.value); runAnalysis(holdings, e.target.value, horizon); }} style={{ ...inp, width: "auto" }}><option value="NIFTY_50_TRI">Nifty 50 TRI</option><option value="NIFTY_500_TRI">Nifty 500 TRI</option></select>
                  {["1Y", "3Y", "5Y"].map((hz) => <button key={hz} onClick={() => { setHorizon(hz); runAnalysis(holdings, benchmark, hz); }} style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", background: horizon === hz ? primary : "#fff", color: horizon === hz ? "#fff" : "#334155", fontWeight: 600 }}>{hz}</button>)}
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
                <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>Valuation ({INR(s.total_invested)} inv.)</div><div style={{ fontSize: 24, fontWeight: 800, color: accent }}>{INR(s.total_current)}</div></div>
                <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>Portfolio XIRR</div><div style={{ fontSize: 24, fontWeight: 800, color: accent }}>+{s.portfolio_xirr}%</div></div>
                <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>Jensen's Alpha (α)</div><div style={{ fontSize: 24, fontWeight: 800, color: "#4f46e5" }}>+{s.jensens_alpha}%</div></div>
                <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>Beta / Sharpe</div><div style={{ fontSize: 24, fontWeight: 800 }}>{s.portfolio_beta} / {s.sharpe_ratio}</div></div>
              </div>
              <div style={card}>
                <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>AMFI TRI Benchmark Comparison (vs {s.benchmark_cagr}% TRI)</h3>
                <div style={{ display: "flex", gap: 10, overflowX: "auto", paddingBottom: 6 }}>
                  {(research.growth_series || []).slice(-6).map((pt, i) => <div key={i} style={{ minWidth: 110, background: "#f8fafc", padding: 10, borderRadius: 10, fontSize: 12 }}><div style={{ color: "#64748b" }}>{pt.label}</div><div style={{ fontWeight: 700, color: accent }}>Port: ₹{pt.portfolio_lakhs}L</div><div style={{ color: "#4f46e5" }}>TRI: ₹{pt.benchmark_lakhs}L</div></div>)}
                </div>
              </div>
            </div>
          )}

          {tab === "overlap" && research && (
            <div style={card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
                <h3 style={{ margin: 0, fontSize: 17 }}>Deep Portfolio Overlap & Consolidated AMC Loader</h3>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input placeholder="Compare any NSE fund..." value={cmpQ} onChange={async (e) => { const v = e.target.value; setCmpQ(v); if (v.trim().length >= 3) { const r = await api(`/api/nse/schemes?q=${encodeURIComponent(v)}`); setCmpResults((r.schemes || r || []).slice(0, 5)); } else setCmpResults([]); }} style={{ ...inp, width: 210 }} />
                  <button onClick={() => { const next = [...holdings, { scheme_name: "Quantum Equity Fund of Funds (FoF)", isin: "INF082J01127", invested_amount: 250000, current_value: 318000 }]; setHoldings(next); runAnalysis(next); }} style={{ background: "#4f46e5", color: "#fff", border: "none", borderRadius: 8, padding: "8px 12px", fontWeight: 600, cursor: "pointer" }}>+ Quantum FoF</button>
                </div>
              </div>
              {cmpResults.length > 0 && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>{cmpResults.map((sc, i) => <button key={i} onClick={() => { const next = [...holdings, { scheme_name: sc.scheme_name, isin: sc.isin || "", invested_amount: 100000, current_value: 100000 }]; setHoldings(next); runAnalysis(next); setCmpQ(""); setCmpResults([]); }} style={{ background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 8, padding: "5px 9px", fontSize: 11.5, cursor: "pointer" }}>+ {sc.scheme_name}</button>)}</div>}
              <div className="grid-equal">
                <div>
                  <h4 style={{ margin: "0 0 8px" }}>Top Overlapping Stocks</h4>
                  {(research.top_overlapping_stocks || []).map((st, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #f1f5f9", fontSize: 13 }}><span>{st.name} ({st.fund_count} funds)</span><strong>{st.weight}%</strong></div>)}
                </div>
                <div>
                  <h4 style={{ margin: "0 0 8px" }}>Active Comparison Holdings</h4>
                  {holdings.map((h, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #f1f5f9", fontSize: 12.5 }}><span>{h.scheme_name}</span>{holdings.length > 1 && <button onClick={() => { const next = holdings.filter((_, idx) => idx !== i); setHoldings(next); runAnalysis(next); }} style={{ border: "none", background: "#fee2e2", color: "#b91c1c", borderRadius: 6, padding: "2px 8px", cursor: "pointer" }}>Remove</button>}</div>)}
                </div>
              </div>
              {isSuper && <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #e2e8f0", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <input value={amcCsv.month} onChange={(e) => setAmcCsv({ ...amcCsv, month: e.target.value })} style={{ ...inp, width: 120 }} />
                <label style={{ background: accent, color: "#fff", borderRadius: 8, padding: "9px 14px", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>Upload Consolidated AMC File (.xls/.xlsx/.pdf/.csv)<input type="file" accept=".xls,.xlsx,.pdf,.csv" style={{ display: "none" }} onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setAmcCsv({ ...amcCsv, status: "Parsing " + f.name + "..." }); const buf = await f.arrayBuffer(); const b64 = btoa(new Uint8Array(buf).reduce((d, b) => d + String.fromCharCode(b), "")); try { const r = await api("/api/saas/research/upload-amc-file", "POST", { file_base64: b64, filename: f.name, report_month: amcCsv.month }); setAmcCsv({ ...amcCsv, status: `Imported ${r.schemes_imported} schemes (${(r.details || []).map((d) => d.scheme + ":" + d.stocks).join(", ")})` }); runAnalysis(); } catch (err) { setAmcCsv({ ...amcCsv, status: err.message }); } }} /></label>
                {amcCsv.status && <span style={{ fontSize: 12, color: accent, fontWeight: 600 }}>{amcCsv.status}</span>}
              </div>}
            </div>
          )}

          {tab === "import" && (
            <div style={card}>
              <h3 style={{ margin: "0 0 10px" }}>CAMS / KFintech CAS PDF & Manual Portfolio Import</h3>
              <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
                {["CAS", "MANUAL"].map((m) => <button key={m} onClick={() => setImportMode(m)} style={{ padding: "8px 14px", borderRadius: 8, border: "1px solid #cbd5e1", background: importMode === m ? primary : "#fff", color: importMode === m ? "#fff" : "#334155", fontWeight: 600 }}>{m === "CAS" ? "CAS PDF Upload" : "Manual Fund Entry"}</button>)}
              </div>
              {importMode === "CAS" ? (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                  <input placeholder="CAS PDF Password (PAN+DOB)" value={casPass} onChange={(e) => setCasPass(e.target.value)} style={{ ...inp, maxWidth: 240 }} />
                  <label style={{ background: accent, color: "#fff", borderRadius: 8, padding: "10px 14px", fontWeight: 600, cursor: "pointer" }}>Select CAS PDF<input type="file" accept=".pdf" style={{ display: "none" }} onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const buf = await f.arrayBuffer(); const b64 = btoa(new Uint8Array(buf).reduce((d, b) => d + String.fromCharCode(b), "")); const r = await api("/api/saas/research/parse-cas", "POST", { pdf_base64: b64, password: casPass }); if (r.holdings?.length) { setHoldings(r.holdings); runAnalysis(r.holdings); setTab("xray"); } }} /></label>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input placeholder="Fund Name" value={manualFund.scheme_name} onChange={(e) => setManualFund({ ...manualFund, scheme_name: e.target.value })} style={{ ...inp, flex: 1 }} />
                  <input type="number" placeholder="Invested ₹" value={manualFund.invested_amount} onChange={(e) => setManualFund({ ...manualFund, invested_amount: Number(e.target.value) })} style={{ ...inp, width: 130 }} />
                  <input type="number" placeholder="Current ₹" value={manualFund.current_value} onChange={(e) => setManualFund({ ...manualFund, current_value: Number(e.target.value) })} style={{ ...inp, width: 130 }} />
                  <button onClick={() => { const next = [...holdings, manualFund]; setHoldings(next); runAnalysis(next); setTab("xray"); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "10px 14px", fontWeight: 600 }}>Add & Analyze</button>
                </div>
              )}
            </div>
          )}

          {tab === "kyc" && <OnboardingWizard api={api} card={card} inp={inp} accent={accent} role={viewRole} />}
          {tab === "agents" && <AgentsPanel api={api} card={card} inp={inp} accent={accent} />}
          {tab === "payscripts" && <PayScriptsPanel api={api} card={card} inp={inp} accent={accent} />}
          {tab === "ledger" && <LedgerPanel api={api} card={card} inp={inp} accent={accent} role={viewRole} token={token} />}

          {tab === "orders" && <OrderDesk api={api} card={card} inp={inp} accent={accent} licenseRole={tenantCfg.tenant?.license_role} />}

          {tab === "whitelabel" && (
            <div style={card}>
              <h3 style={{ margin: "0 0 12px" }}>White-Label Branding & Subscription Plans</h3>
              <div className="grid-equal">
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <input placeholder="Brand Name" value={brandForm.brand_name} onChange={(e) => setBrandForm({ ...brandForm, brand_name: e.target.value })} style={inp} />
                  <input placeholder="Logo URL" value={brandForm.logo_url} onChange={(e) => setBrandForm({ ...brandForm, logo_url: e.target.value })} style={inp} />
                  <div style={{ display: "flex", gap: 8 }}><input type="color" value={brandForm.primary_color} onChange={(e) => setBrandForm({ ...brandForm, primary_color: e.target.value })} style={{ height: 38, width: 60 }} /><input type="color" value={brandForm.accent_color} onChange={(e) => setBrandForm({ ...brandForm, accent_color: e.target.value })} style={{ height: 38, width: 60 }} /></div>
                  <button onClick={async () => { await api("/api/saas/tenant-branding", "PUT", brandForm); setBrandStatus("Branding saved!"); loadConfig(); }} style={{ background: primary, color: "#fff", border: "none", borderRadius: 8, padding: 10, fontWeight: 600, cursor: "pointer" }}>Save White-Label Theme</button>
                  {brandStatus && <div style={{ color: accent, fontSize: 12.5, fontWeight: 600 }}>{brandStatus}</div>}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {["STARTER", "RESEARCH_PRO", "PARTNER_PRO"].map((pl) => <div key={pl} style={{ padding: 12, borderRadius: 10, border: tenantCfg.effectivePlan === pl ? `2px solid ${accent}` : "1px solid #cbd5e1", background: "#fff", textAlign: "left", fontWeight: 700 }}>{pl} {tenantCfg.effectivePlan === pl ? "(Active ✓)" : ""}</div>)}
                  <div style={{ fontSize: 12, color: "#64748b" }}>To change your plan or add KYC / Account Aggregator credits, contact InvestAwareHub support.</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
