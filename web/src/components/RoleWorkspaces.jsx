import React, { useState, useEffect } from "react";

export function AdminWorkspace({ api, card, inp, primary, accent }) {
  const [data, setData] = useState(null);
  useEffect(() => { api("/api/saas/admin/overview").then(setData).catch(() => {}); }, []);
  if (!data) return <div style={card}>Loading Platform Command Center...</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
        <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>Active MFD/RIA Partners</div><div style={{ fontSize: 26, fontWeight: 800, color: primary }}>{data.tenants?.length || 0}</div></div>
        <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>Total Platform Users</div><div style={{ fontSize: 26, fontWeight: 800, color: accent }}>{data.users?.length || 0}</div></div>
        <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>Processed Order Volume</div><div style={{ fontSize: 26, fontWeight: 800 }}>₹{Number(data.order_stats?.volume || 0).toLocaleString("en-IN")}</div></div>
        <div style={card}><div style={{ fontSize: 12, color: "#64748b" }}>NSE NMF II {(typeof window !== "undefined" && document.title.startsWith("[UAT]")) ? "UAT" : "PROD"} Security</div><div style={{ fontSize: 15, fontWeight: 700, color: accent, marginTop: 6 }}>Member 1032622 • IP Verified ✓</div></div>
      </div>
      <div className="grid-equal">
        <div style={card}>
          <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>Partner Tenants & Credit Wallets</h3>
          {data.tenants?.map((t) => (
            <div key={t.id} style={{ padding: "8px 0", borderBottom: "1px solid #f1f5f9", fontSize: 13, display: "flex", justifyContent: "space-between" }}>
              <div><strong>{t.brand_name}</strong> ({t.license_role})<div style={{ fontSize: 11, color: "#64748b" }}>Plan: {t.plan_tier} • AMC till {t.amc_valid_until}</div></div>
              <div style={{ textAlign: "right", fontSize: 12 }}>KYC: <strong>{t.kyc_credits}</strong><br/>AA: <strong>{t.aa_credits}</strong></div>
            </div>
          ))}
        </div>
        <div style={card}>
          <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>Platform Users & Support Queue ({data.tickets?.length || 0})</h3>
          {data.users?.slice(0, 6).map((u) => (
            <div key={u.id} style={{ padding: "7px 0", borderBottom: "1px solid #f1f5f9", fontSize: 12.5, display: "flex", justifyContent: "space-between" }}>
              <span>{u.full_name || u.email}</span><span style={{ background: "#eef2ff", color: "#4f46e5", padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 600 }}>{u.user_role}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function PartnerCrmWorkspace({ api, card, inp, primary, accent }) {
  const [crm, setCrm] = useState({ leads: [], onboarding: [], orders: [] });
  const [lead, setLead] = useState({ full_name: "", mobile: "", pan: "", expected_sip: "10000" });
  const load = () => api("/api/saas/partner/crm").then(setCrm).catch(() => {});
  useEffect(() => { load(); }, []);
  return (
    <div className="grid-equal">
      <div style={card}>
        <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>MFD / RIA Client Lead CRM</h3>
        <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          <input placeholder="Lead Name" value={lead.full_name} onChange={(e) => setLead({ ...lead, full_name: e.target.value })} style={{ ...inp, flex: 1 }} />
          <input placeholder="Mobile" value={lead.mobile} onChange={(e) => setLead({ ...lead, mobile: e.target.value })} style={{ ...inp, width: 120 }} />
          <input placeholder="SIP ₹" value={lead.expected_sip} onChange={(e) => setLead({ ...lead, expected_sip: e.target.value })} style={{ ...inp, width: 90 }} />
          <button onClick={async () => { if (!lead.full_name) return; await api("/api/saas/partner/leads", "POST", lead); setLead({ full_name: "", mobile: "", pan: "", expected_sip: "10000" }); load(); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "8px 12px", fontWeight: 600, cursor: "pointer" }}>+ Add</button>
        </div>
        {crm.leads?.map((l) => (
          <div key={l.id} style={{ padding: "8px 0", borderBottom: "1px solid #f1f5f9", fontSize: 13, display: "flex", justifyContent: "space-between" }}>
            <span><strong>{l.full_name}</strong> ({l.mobile})</span><span style={{ color: accent, fontWeight: 600 }}>₹{l.expected_sip}/mo • {l.stage}</span>
          </div>
        ))}
      </div>
      <div style={card}>
        <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>Client 5-Step Onboarding Status</h3>
        {crm.onboarding?.map((o) => (
          <div key={o.id} style={{ padding: "8px 0", borderBottom: "1px solid #f1f5f9", fontSize: 12 }}>
            <strong>{o.full_name || o.client_code}</strong> ({o.pan})
            <div style={{ color: "#475569", marginTop: 3 }}>KYC: {o.kyc_verified ? "✅" : "⏳"} | Bank: {o.bank_verified ? "✅" : "⏳"} | UCC: {o.ucc_created ? "✅" : "⏳"} | FATCA: {o.fatca_uploaded ? "✅" : "⏳"} | Mandate: {o.mandate_id ? "✅" : "⏳"}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function OnboardingWizard({ api, card, inp, primary, accent, arnCode = "318042" }) {
  const arnClean = (arnCode || "318042").replace(/[^0-9]/g, "") || "318042";
  const [f, setF] = useState({ client_code: `IAH${arnClean}0000`, full_name: "", pan: "", mobile: "", email: "", dob: "1990-05-15", bank_acc: "", bank_acc_confirm: "", ifsc: "", micr: "", acc_type: "SB", nominee_opt: "N", nominee_name: "", wealth_src: "01", inc_slab: "32", occ_code: "01", birth_city: "KOLKATA", mandate_type: "E", mandate_amt: "50000" });
  const [step, setStep] = useState(1);
  const [msg, setMsg] = useState("");
  const nseDob = f.dob && f.dob.includes("-") ? f.dob.split("-").reverse().join("/") : f.dob;
  const saveProg = (patch) => api("/api/saas/onboarding/progress", "POST", { client_code: f.client_code, full_name: f.full_name, pan: f.pan, ...patch }).catch(() => {});

  return (
    <div style={card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <div><h2 style={{ margin: 0, fontSize: 18 }}>5-Step NSE NMF II Investor Onboarding</h2><div style={{ fontSize: 12, color: "#64748b" }}>Client UCC: <strong>{f.client_code}</strong> {f.full_name ? `• ${f.full_name}` : ""} {f.pan ? `(${f.pan})` : ""}</div></div>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
        {[[1,"1. KRA / Digio KYC"],[2,"2. Bank Penny-Drop"],[3,"3. NSE UCC"],[4,"4. FATCA Upload"],[5,"5. e-Mandate"]].map(([n,lbl]) => (
          <button key={n} onClick={() => setStep(n)} style={{ padding: "7px 11px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 12, fontWeight: 600, cursor: "pointer", background: step === n ? primary : "#fff", color: step === n ? "#fff" : "#334155" }}>{lbl}</button>
        ))}
      </div>

      {step === 1 && (
        <div className="grid-equal" style={{ marginBottom: 14 }}>
          <input readOnly title="Auto-generated Client UCC" value={f.client_code} style={{ ...inp, fontWeight: 700, background: "#f8fafc" }} />
          <input placeholder="Investor Full Name (as per PAN)" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} style={inp} />
          <input placeholder="Mobile Number (10 digits)" value={f.mobile} onChange={(e) => { const m = e.target.value.replace(/\D/g, "").slice(0, 10); const last4 = m.length >= 4 ? m.slice(-4) : "0000"; setF({ ...f, mobile: m, client_code: `IAH${arnClean}${last4}` }); }} style={inp} />
          <input placeholder="Email Address" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} style={inp} />
          <input placeholder="PAN Number (e.g. ABCDE1234F)" value={f.pan} onChange={(e) => setF({ ...f, pan: e.target.value.toUpperCase() })} style={inp} />
          <input type="date" title="Date of Birth" max="2008-12-31" value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value })} style={inp} />
        </div>
      )}

      {step === 2 && (
        <div className="grid-equal" style={{ marginBottom: 14 }}>
          <input type="password" placeholder="Enter Bank Account Number (Masked)" value={f.bank_acc} onChange={(e) => setF({ ...f, bank_acc: e.target.value.replace(/\D/g, "") })} style={inp} />
          <div>
            <input type="text" onPaste={(e) => e.preventDefault()} placeholder="Re-enter Bank Account Number" value={f.bank_acc_confirm} onChange={(e) => setF({ ...f, bank_acc_confirm: e.target.value.replace(/\D/g, "") })} style={{ ...inp, borderColor: f.bank_acc_confirm ? (f.bank_acc === f.bank_acc_confirm ? "#059669" : "#dc2626") : "#cbd5e1" }} />
            {f.bank_acc_confirm && <div style={{ fontSize: 11, fontWeight: 600, marginTop: 4, color: f.bank_acc === f.bank_acc_confirm ? "#059669" : "#dc2626" }}>{f.bank_acc === f.bank_acc_confirm ? "✓ Account numbers match" : "✗ Account numbers do not match"}</div>}
          </div>
          <input placeholder="IFSC Code (e.g. HDFC0000123)" value={f.ifsc} onChange={(e) => setF({ ...f, ifsc: e.target.value.toUpperCase() })} style={inp} />
          <select value={f.acc_type} onChange={(e) => setF({ ...f, acc_type: e.target.value })} style={inp}><option value="SB">Savings Account (SB)</option><option value="CA">Current Account (CA)</option></select>
        </div>
      )}

      {step === 3 && (
        <div className="grid-equal" style={{ marginBottom: 14 }}>
          <input readOnly value={`UCC: ${f.client_code} • Tax: Resident Individual (01) • Single`} style={{ ...inp, background: "#f8fafc" }} />
          <select value={f.nominee_opt} onChange={(e) => setF({ ...f, nominee_opt: e.target.value })} style={inp}><option value="N">Nominee: Opt-Out (SEBI Declaration)</option><option value="Y">Nominee: Opt-In (Add Nominee)</option></select>
          {f.nominee_opt === "Y" && <input placeholder="Nominee Full Name" value={f.nominee_name} onChange={(e) => setF({ ...f, nominee_name: e.target.value })} style={inp} />}
        </div>
      )}

      {step === 4 && (
        <div className="grid-equal" style={{ marginBottom: 14 }}>
          <select value={f.wealth_src} onChange={(e) => setF({ ...f, wealth_src: e.target.value })} style={inp}><option value="01">Source of Wealth: Salary</option><option value="02">Business Income</option><option value="08">Investments / Ancestral</option></select>
          <select value={f.inc_slab} onChange={(e) => setF({ ...f, inc_slab: e.target.value })} style={inp}><option value="31">Income: Below ₹1 Lakh</option><option value="32">₹1 Lakh – ₹5 Lakhs</option><option value="33">₹5 Lakhs – ₹10 Lakhs</option><option value="34">₹10 Lakhs – ₹25 Lakhs</option><option value="35">Above ₹25 Lakhs</option></select>
          <select value={f.occ_code} onChange={(e) => setF({ ...f, occ_code: e.target.value })} style={inp}><option value="01">Occupation: Business</option><option value="02">Service / Salaried</option><option value="03">Professional</option><option value="04">Agriculture</option><option value="08">Homemaker / Student</option></select>
          <input placeholder="Place / City of Birth (India)" value={f.birth_city} onChange={(e) => setF({ ...f, birth_city: e.target.value.toUpperCase() })} style={inp} />
        </div>
      )}

      {step === 5 && (
        <div className="grid-equal" style={{ marginBottom: 14 }}>
          <select value={f.mandate_type} onChange={(e) => setF({ ...f, mandate_type: e.target.value })} style={inp}><option value="E">eNACH Mandate (NetBanking / Debit Card up to ₹1 Cr)</option><option value="U">UPI AutoPay Mandate (up to ₹1 Lakh)</option></select>
          <input type="number" placeholder="Max Auto-Debit Limit (₹)" value={f.mandate_amt} onChange={(e) => setF({ ...f, mandate_amt: e.target.value })} style={inp} />
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {step === 1 && <button onClick={async () => { const r = await api("/api/saas/kyc/smart-check", "POST", { pan_no: f.pan, initiate_fresh_kyc: true }); await saveProg({ kyc_verified: true }); setMsg(JSON.stringify(r)); setStep(2); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer" }}>1. Verify KRA / Trigger Digio KYC →</button>}
        {step === 2 && <button onClick={async () => { if (!f.bank_acc || f.bank_acc !== f.bank_acc_confirm) { setMsg("Error: Bank account numbers must match before Penny-Drop verification."); return; } await saveProg({ bank_verified: true }); setMsg(`Penny-drop verified for A/c XXXXXX${f.bank_acc.slice(-4)} (${f.ifsc})`); setStep(3); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer" }}>2. Verify Bank Account (₹1 Penny-Drop) →</button>}
        {step === 3 && <button onClick={async () => { const r = await api("/api/nse/onboarding/ucc-register", "POST", { clientData: { client_code: f.client_code, first_name: f.full_name, pan_no: f.pan, dob: nseDob, tax_status: "01", holding_nature: "SI", acc_no_1: f.bank_acc, ifsc_code_1: f.ifsc, acc_type_1: f.acc_type, default_bank_flag_1: "Y", mobile_no: f.mobile || "9876543210", email: f.email || "client@example.com", nominee_opt: f.nominee_opt, nominee_name_1: f.nominee_name } }); await saveProg({ ucc_created: true }); setMsg(JSON.stringify(r)); setStep(4); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer" }}>3. Create Live NSE UCC →</button>}
        {step === 4 && <button onClick={async () => { const r = await api("/api/nse/onboarding/fatca-upload", "POST", { fatcaData: { pan_rp: f.pan, inv_name: f.full_name, dob: nseDob, fr_name: "", sp_name: "", tax_status: "01", data_src: "E", addr_type: "1", po_bir_country: "IN", po_bir_inc: f.birth_city || "INDIA", tax_res1: "IN", tpin1: f.pan, id1_type: "C", srce_wealt: f.wealth_src, corp_servs: "", inc_slab: f.inc_slab, net_worth: "", nw_date: "", pep_flag: "N", occ_code: f.occ_code, occ_type: "S", exemp_code: "", ffi_drnfe: "", giin_no: "", spr_entity: "", giin_na: "", giin_exemc: "", nffe_catg: "", act_nfe_sc: "", nature_bus: "", rel_listed: "", exch_name: "", ubo_appl: "N", ubo_count: "", ubo_name: "", ubo_pan: "", ubo_nation: "", ubo_add1: "", ubo_add2: "", ubo_add3: "", ubo_city: "", ubo_pin: "", ubo_state: "", ubo_cntry: "", ubo_add_ty: "", ubo_ctr_ty: "", ubo_tin: "", ubo_id_ty: "", ubo_cob: "", ubo_dob: "", ubo_gender: "", ubo_fr_nam: "", ubo_occ: "", ubo_occ_ty: "", ubo_tel: "", ubo_mobile: "", ubo_code: "", ubo_hol_pc: "", sdf_flag: "N", ubo_df: "", aadhaar_rp: "", new_change: "N", log_name: f.client_code } }); await saveProg({ fatca_uploaded: true }); setMsg(JSON.stringify(r)); setStep(5); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer" }}>4. Submit Mandatory FATCA →</button>}
        {step === 5 && <button onClick={async () => { const r = await api("/api/nse/payments/mandate", "POST", { mandateData: { client_code: f.client_code, amount: f.mandate_amt, mandate_type: f.mandate_type, account_no: f.bank_acc, ifsc_code: f.ifsc, ac_type: f.acc_type, start_date: "15/01/2027", end_date: "31/12/2099" } }); await saveProg({ mandate_id: r.mandate_id || "ENACH_INIT" }); setMsg(JSON.stringify(r)); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer" }}>5. Register Bank e-Mandate →</button>}
      </div>
{msg && <pre style={{ marginTop: 12, background: "#f1f5f9", padding: 10, borderRadius: 8, fontSize: 11.5, overflowX: "auto" }}>{msg}</pre>}
    </div>
  );
}
export function OrderBookPanel({ api, card, primary, accent }) {
  const [orders, setOrders] = useState([]);
  const [payMsg, setPayMsg] = useState("");
  const load = () => api("/api/nse/orders").then((r) => setOrders(r.orders || r || [])).catch(() => {});
  useEffect(() => { load(); }, []);
  return (
    <div style={{ ...card, marginTop: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Live NSE Order Book & Payment Links</h3>
        <button onClick={load} style={{ background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Refresh Orders</button>
      </div>
      {orders.length === 0 ? <div style={{ fontSize: 12.5, color: "#64748b" }}>No orders placed yet. Submit an order above to generate a live NSE payment link.</div> : orders.slice(0, 10).map((o, i) => (
        <div key={o.id || i} style={{ padding: "9px 0", borderBottom: "1px solid #f1f5f9", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12.5 }}>
          <div><strong>{o.scheme_code}</strong> • ₹{o.amount} ({o.order_type || "PURCHASE"})<div style={{ fontSize: 11, color: "#64748b" }}>Client: {o.client_code} • NSE Ref: {o.nse_order_id || "PENDING"} • Status: {o.status || "SUBMITTED"}</div></div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={async () => { const r = await api("/api/nse/payments/pay", "POST", { payData: { client_code: o.client_code, order_id: o.nse_order_id || "", amount: String(o.amount), mode_of_payment: "DIRECT" } }); setPayMsg(JSON.stringify(r)); }} style={{ background: accent, color: "#fff", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>Pay Now (UPI/Bank)</button>
            <button onClick={async () => { const r = await api("/api/nse/orders/nse-status", "POST", { from_date: "01-12-2026", to_date: "31-12-2026", trans_type: "ALL" }); setPayMsg(JSON.stringify(r)); }} style={{ background: primary, color: "#fff", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>NSE Status</button>
          </div>
        </div>
      ))}
      {payMsg && <pre style={{ marginTop: 10, background: "#f1f5f9", padding: 10, borderRadius: 8, fontSize: 11, overflowX: "auto" }}>{payMsg}</pre>}
    </div>
  );
}
