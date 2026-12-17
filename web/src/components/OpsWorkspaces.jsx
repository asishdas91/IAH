import React, { useState, useEffect, useCallback } from "react";
import { maxMandateEnd, newMandateRef, mandateDatesError, accountMatch, nseResult } from "./wizardHelpers.js";

const STATES = [["AN","Andaman & Nicobar"],["AP","Andhra Pradesh"],["AR","Arunachal Pradesh"],["AS","Assam"],["BR","Bihar"],["CH","Chandigarh"],["CG","Chhattisgarh"],["DN","Dadra & Nagar Haveli"],["DD","Daman & Diu"],["DL","Delhi"],["GA","Goa"],["GJ","Gujarat"],["HR","Haryana"],["HP","Himachal Pradesh"],["JK","Jammu & Kashmir"],["JH","Jharkhand"],["KA","Karnataka"],["KL","Kerala"],["LA","Ladakh"],["LD","Lakshadweep"],["MP","Madhya Pradesh"],["MH","Maharashtra"],["MN","Manipur"],["ML","Meghalaya"],["MZ","Mizoram"],["NL","Nagaland"],["OR","Odisha"],["PY","Puducherry"],["PB","Punjab"],["RJ","Rajasthan"],["SK","Sikkim"],["TN","Tamil Nadu"],["TG","Telangana"],["TR","Tripura"],["UP","Uttar Pradesh"],["UT","Uttarakhand"],["WB","West Bengal"]];

// NSE date format used across forms. Change here if UAT shows a different format for a field.
const fmtDate = (iso) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : "");
const todayIso = () => new Date().toISOString().slice(0, 10);
const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const Msg = ({ m }) => (m ? <div style={{ background: m.ok ? "#f0fdf4" : "#fef2f2", border: "1px solid " + (m.ok ? "#bbf7d0" : "#fecaca"), color: m.ok ? "#166534" : "#991b1b", borderRadius: 8, padding: "8px 10px", fontSize: 12.5 }}>{m.text}</div> : null);
const Lbl = ({ t, children }) => <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "#475569", fontWeight: 600 }}>{t}{children}</label>;
const Btn = ({ accent, onClick, children, disabled, ghost }) => <button disabled={disabled} onClick={onClick} style={{ background: ghost ? "#fff" : accent, color: ghost ? accent : "#fff", border: ghost ? `1px solid ${accent}` : "none", borderRadius: 8, padding: "9px 14px", fontWeight: 600, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.6 : 1 }}>{children}</button>;

/* ------------------------------------------------------------------ NSE client status (why can't this client trade yet?) */
export function ClientStatus({ api, code, accent }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSt(null); }, [code]);
  const check = async () => {
    setBusy(true);
    try { setSt(await api("/api/nse/onboarding/client-status", "POST", { client_code: code })); }
    catch (e) { setSt({ state: "UNKNOWN", reason: e.message }); }
    setBusy(false);
  };
  if (!code) return null;
  const colour = st?.state === "ACTIVE" ? "#166534" : st?.state === "INACTIVE" ? "#92400e" : "#475569";
  return (
    <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 10, fontSize: 12.5, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <strong>NSE client status</strong>
        <Btn accent={accent} ghost onClick={check} disabled={busy}>{busy ? "Asking NSE…" : "Check with NSE"}</Btn>
      </div>
      {st && (<div style={{ color: colour }}>
        {st.state === "ACTIVE" && <>Active: this client can place orders.</>}
        {st.state === "INACTIVE" && <>Inactive at NSE. {st.remediation ? <>NSE says: <strong>{st.remediation}</strong>.</> : "NSE gave no reason yet."}{st.auth_status ? <> Investor authorization: <strong>{st.auth_status}</strong>{st.auth_email_sent ? ` (email sent: ${st.auth_email_sent})` : ""}.{String(st.auth_status).toUpperCase() === "PENDING" ? " The investor must open the authorization email from NSE and approve it." : ""}</> : null}{(st.kyc_checked || st.kyc_status) ? <> KYC at NSE: checked <strong>{st.kyc_checked || "-"}</strong>, status <strong>{st.kyc_status || "-"}</strong>{st.kyc_remarks ? ` (${st.kyc_remarks})` : ""}.</> : null}</>}
        {st.state === "NOT_FOUND" && <>NSE does not list this client yet. Check that the investor-details step succeeded.</>}
        {st.state === "UNKNOWN" && <>NSE could not confirm the status just now{st.reason ? `: ${st.reason}` : ""}. Try again in a minute.</>}
      </div>)}
    </div>
  );
}

/* ------------------------------------------------------------------ Onboarding wizard */
export function OnboardingWizard({ api, card, inp, accent, role }) {
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const go = (n) => { setMsg(null); setStep(n); setMaxStep((m0) => Math.max(m0, n)); };
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pan, setPan] = useState("");
  const [code, setCode] = useState("");
  const [kyc, setKyc] = useState(null);
  const [ekyc, setEkyc] = useState({ mobile_no: "", email: "" });
  const [kycOverride, setKycOverride] = useState(false);
  const [bank, setBank] = useState({ account_no: "", account_no_confirm: "", ifsc_code: "", account_type: "SB" });
  const [bankOk, setBankOk] = useState(false);
  const [p, setP] = useState({ first: "", middle: "", last: "", dob: "", gender: "M", email: "", mobile: "", address_1: "", address_2: "", city: "", state: "", pincode: "", occupation_code: "01", nominee: "", nominee_rel: "", nominee_dob: "" });
  const [f, setF] = useState({ srce_wealt: "01", inc_slab: "32", pep: "N", tax_resident_other: false });
  const [m, setM] = useState({ amount: "100000", start: todayIso(), end: maxMandateEnd(todayIso()), member_mandate_no: "", maxPeriod: true });
  const [showAcct, setShowAcct] = useState(false);
  const [pinNote, setPinNote] = useState(null);
  const [uccExists, setUccExists] = useState(false);
  const [agents, setAgents] = useState([]);
  const [agentId, setAgentId] = useState("");
  const set = (setter) => (k) => (e) => setter((s) => ({ ...s, [k]: e.target.value }));
  const staff = role === "PARTNER_ADMIN" || role === "RM";
  useEffect(() => { if (staff) api("/api/agents").then((r) => setAgents(r.agents || [])).catch(() => {}); }, []);

  const run = async (fn) => { setBusy(true); setMsg(null); try { await fn(); } catch (e) { setMsg({ ok: false, text: e.message }); } setBusy(false); };

  const onPincode = async (e) => {
    const pin = e.target.value.replace(/\D/g, "").slice(0, 6);
    setP((x) => ({ ...x, pincode: pin })); setPinNote(null);
    if (pin.length !== 6) return;
    try {
      const r = await api("/api/nse/lookup/pincode/" + pin);
      if (r.ok) { setP((x) => ({ ...x, pincode: pin, state: r.state_code || x.state, city: r.city || x.city })); setPinNote({ ok: true, text: r.city ? `Filled from pincode: ${r.city}, ${r.state_code}. Please check.` : `State filled from pincode (${r.state_code}). Enter the city.` }); }
      else setPinNote({ ok: false, text: "Pincode not recognised. Check it, or choose the state and enter the city yourself." });
    } catch { setPinNote({ ok: false, text: "Could not look up the pincode now. Choose the state and enter the city yourself." }); }
  };
  useEffect(() => { if (step === 5 && !m.member_mandate_no) setM((x) => ({ ...x, member_mandate_no: newMandateRef(code) })); }, [step, code]);
  const setStart = (e) => setM((x) => ({ ...x, start: e.target.value, end: x.maxPeriod ? maxMandateEnd(e.target.value) : x.end }));
  const toggleMax = (e) => setM((x) => ({ ...x, maxPeriod: e.target.checked, end: e.target.checked ? maxMandateEnd(x.start) : x.end }));
  const setEnd = (e) => setM((x) => ({ ...x, end: e.target.value, maxPeriod: e.target.value === maxMandateEnd(x.start) }));
  const acctState = accountMatch(bank.account_no, bank.account_no_confirm);

  const start = () => run(async () => {
    const P = pan.trim().toUpperCase();
    if (!PAN_RE.test(P)) throw new Error("Enter a valid PAN (e.g. ABCDE1234F)");
    const r = await api("/api/nse/onboarding/start", "POST", staff && agentId ? { agent_id: Number(agentId) } : {});
    setCode(r.client_code); setPan(P);
    const k = await api("/api/nse/onboarding/kyc-check", "POST", { pan_no: P });
    setKyc(k); go(1);
  });
  const recheck = () => run(async () => {
    const P = pan.trim().toUpperCase();
    if (!PAN_RE.test(P)) throw new Error("Enter a valid PAN (e.g. ABCDE1234F)");
    setPan(P); setKycOverride(false); setKyc(await api("/api/nse/onboarding/kyc-check", "POST", { pan_no: P }));
  });
  const sendEkyc = () => run(async () => {
    const r = await api("/api/nse/onboarding/ekyc-register", "POST", { pan_no: pan, ...ekyc });
    setMsg({ ok: true, text: "eKYC link issued: " + r.link + " — share it with the investor, then press Re-check." });
  });
  const checkBank = () => run(async () => {
    await api("/api/nse/onboarding/bank-check", "POST", bank);
    setBankOk(true); setMsg({ ok: true, text: "Bank details are in the correct format. (Account ownership is not verified.)" });
  }).catch(() => {});
  const submitUcc = () => run(async () => {
    if (!p.first || !p.last || !p.dob || !p.email || !p.mobile || !p.address_1 || !p.city || !p.state || !p.pincode) throw new Error("Please fill every required field");
    if (pan[3] !== "P") throw new Error(`This registration is for an individual, whose PAN has "P" as the 4th character. The PAN entered is ${pan}. Press "1. PAN & KYC" above, correct the PAN, re-check KYC, then continue.`);
    const body = {
      client_code: code, primary_holder_first_name: p.first, primary_holder_middle_name: p.middle, primary_holder_last_name: p.last,
      primary_holder_pan: pan, primary_holder_dob_incorporation: fmtDate(p.dob), gender: p.gender, occupation_code: p.occupation_code, occ_code: p.occupation_code,
      account_type_1: bank.account_type, account_no_1: bank.account_no, ifsc_code_1: bank.ifsc_code.toUpperCase(), cheque_name: `${p.first} ${p.last}`.trim(),
      address_1: p.address_1, address_2: p.address_2, city: p.city, state: p.state, pincode: p.pincode, email: p.email, indian_mobile_no: p.mobile,
      ...(p.nominee ? { nomination_opt: "Y", nominee_1_name: p.nominee, nominee_1_relationship: p.nominee_rel, nominee_1_applicable: "100", nominee_1_dob: fmtDate(p.nominee_dob), nominee_1_minor_flag: "N" } : { nomination_opt: "N" }),
    };
    const r = await api("/api/nse/onboarding/ucc-register", "POST", body);
    const v = nseResult(r);
    setMsg(v); setUccExists(!!v.exists);
    if (v.ok) go(4);
  });
  const submitFatca = () => run(async () => {
    const r = await api("/api/nse/onboarding/fatca-upload", "POST", { pan_rp: pan, inv_name: `${p.first} ${p.last}`.trim(), dob: fmtDate(p.dob), srce_wealt: f.srce_wealt, inc_slab: f.inc_slab, pep_flag: f.pep, tax_res1: "IN", tpin1: pan, id1_type: "C", occ_code: p.occupation_code, occ_type: p.occupation_code === "01" ? "B" : p.occupation_code === "02" ? "S" : "O" });
    const v = nseResult(r);
    setMsg(v);
    if (v.ok) go(5);
  });
  const submitMandate = () => run(async () => {
    const dErr = mandateDatesError(m.start, m.end, todayIso());
    if (dErr) throw new Error(dErr);
    if (!m.member_mandate_no) throw new Error("Mandate reference is missing, press New");
    const r = await api("/api/nse/payments/mandate", "POST", { client_code: code, amount: m.amount, mandate_type: "X", account_no: bank.account_no, ifsc_code: bank.ifsc_code.toUpperCase(), ac_type: bank.account_type, start_date: fmtDate(m.start), end_date: fmtDate(m.end), member_mandate_no: m.member_mandate_no });
    const v = nseResult(r);
    setMsg({ ...v, text: `${v.text} (reference ${m.member_mandate_no})` });
    setM((x) => ({ ...x, member_mandate_no: newMandateRef(code) })); // a reference can be used once; the next attempt gets a fresh one
  });

  const kycOk = kyc?.state === "VERIFIED" || kycOverride;
  const steps = ["PAN & KYC", "Bank", "Investor details", "FATCA", "Mandate"];
  const stepIdx = Math.max(0, step - 1);
  return (
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ margin: 0 }}>New investor onboarding {code && <span style={{ fontSize: 12, color: "#64748b", fontWeight: 500 }}>· Client code {code}</span>}</h3>
      {step > 0 && <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{steps.map((s, i) => { const reachable = i + 1 <= maxStep; return <button key={s} type="button" disabled={!reachable || busy} onClick={() => go(i + 1)} title={reachable ? "Go to this step" : "Complete the earlier steps first"} style={{ fontSize: 11.5, padding: "3px 9px", borderRadius: 99, border: "none", background: i === stepIdx ? accent : "#f1f5f9", color: i === stepIdx ? "#fff" : "#64748b", fontWeight: 600, cursor: reachable ? "pointer" : "default", opacity: reachable ? 1 : 0.6 }}>{i + 1}. {s}</button>; })}</div>}
      <Msg m={msg} />
      {step === 0 && (<>
        <Lbl t="Investor PAN"><input style={inp} value={pan} maxLength={10} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="ABCDE1234F" /></Lbl>
        {staff && agents.length > 0 && <Lbl t="Client book (optional)"><select style={inp} value={agentId} onChange={(e) => setAgentId(e.target.value)}><option value="">Firm's own client</option>{agents.filter((a) => a.status === "ACTIVE").map((a) => <option key={a.id} value={a.id}>{a.full_name} ({a.agent_code})</option>)}</select></Lbl>}
        <div><Btn accent={accent} onClick={start} disabled={busy}>{busy ? "Checking…" : "Start & check KYC"}</Btn></div>
      </>)}
      {step === 1 && (<>
        <div style={{ padding: 10, borderRadius: 8, background: kyc?.state === "VERIFIED" ? "#f0fdf4" : "#fffbeb", fontSize: 13 }}>
          {kyc?.state === "VERIFIED" && <>KYC is registered{kyc.name ? <> for <strong>{kyc.name}</strong></> : null}{kyc.kra ? ` (${kyc.kra})` : ""}.</>}
          {kyc?.state === "NOT_VERIFIED" && <>KYC is not registered: {kyc.remark}. Start eKYC below.</>}
          {kyc?.state === "UNKNOWN" && <>NSE could not confirm the KYC status just now. This does not mean KYC failed. Re-check, or start eKYC if you know it is missing.</>}
        </div>
        <Lbl t="Investor PAN (correct it here if NSE rejected it, then Re-check KYC)"><input style={inp} value={pan} maxLength={10} onChange={(e) => setPan(e.target.value.toUpperCase())} /></Lbl>
        {!kycOk && (<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Lbl t="Investor mobile"><input style={inp} value={ekyc.mobile_no} maxLength={10} onChange={set(setEkyc)("mobile_no")} /></Lbl>
          <Lbl t="Investor email"><input style={inp} value={ekyc.email} onChange={set(setEkyc)("email")} /></Lbl>
        </div>)}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Btn accent={accent} ghost onClick={recheck} disabled={busy}>Re-check KYC</Btn>
          {!kycOk && <Btn accent={accent} ghost onClick={sendEkyc} disabled={busy}>Send eKYC link</Btn>}
          <Btn accent={accent} onClick={() => go(2)} disabled={!kycOk}>Continue</Btn>
        </div>
        {kyc?.state !== "VERIFIED" && <label style={{ fontSize: 12, color: "#475569" }}><input type="checkbox" checked={kycOverride} onChange={(e) => setKycOverride(e.target.checked)} /> I have confirmed this investor's KYC is complete outside this check</label>}
      </>)}
      {step === 2 && (<>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Lbl t="Account number"><span style={{ display: "flex", gap: 6 }}><input style={{ ...inp, flex: 1 }} type={showAcct ? "text" : "password"} inputMode="numeric" autoComplete="off" value={bank.account_no} onChange={(e) => { setBank({ ...bank, account_no: e.target.value.replace(/\D/g, "").slice(0, 40) }); setBankOk(false); }} /><button type="button" onClick={() => setShowAcct(!showAcct)} style={{ border: "1px solid #cbd5e1", background: "#fff", borderRadius: 8, padding: "0 10px", cursor: "pointer", fontSize: 12 }}>{showAcct ? "Hide" : "Show"}</button></span></Lbl>
          <Lbl t="Confirm account number"><input style={{ ...inp, borderColor: acctState === "match" ? "#16a34a" : acctState === "mismatch" ? "#dc2626" : undefined }} inputMode="numeric" autoComplete="off" value={bank.account_no_confirm} onPaste={(e) => e.preventDefault()} onChange={(e) => { setBank({ ...bank, account_no_confirm: e.target.value.replace(/\D/g, "").slice(0, 40) }); setBankOk(false); }} />
            {acctState === "match" && <span style={{ color: "#16a34a", fontSize: 12 }}>✓ Account numbers match</span>}
            {acctState === "mismatch" && <span style={{ color: "#dc2626", fontSize: 12 }}>✗ Account numbers do not match</span>}
            {acctState === "empty" && <span style={{ color: "#64748b", fontSize: 12 }}>Type the account number again (pasting is disabled)</span>}</Lbl>
          <Lbl t="IFSC"><input style={inp} value={bank.ifsc_code} maxLength={11} onChange={(e) => { setBank({ ...bank, ifsc_code: e.target.value.toUpperCase() }); setBankOk(false); }} /></Lbl>
          <Lbl t="Account type"><select style={inp} value={bank.account_type} onChange={set(setBank)("account_type")}><option value="SB">Savings</option><option value="CB">Current</option></select></Lbl>
        </div>
        <div style={{ display: "flex", gap: 8 }}><Btn accent={accent} ghost onClick={() => go(1)}>← Back</Btn><Btn accent={accent} ghost onClick={checkBank} disabled={busy}>Check format</Btn><Btn accent={accent} onClick={() => go(3)} disabled={!bankOk || acctState !== "match"}>Continue</Btn></div>
      </>)}
      {step === 3 && (<>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Lbl t="First name"><input style={inp} value={p.first} onChange={set(setP)("first")} /></Lbl>
          <Lbl t="Middle name"><input style={inp} value={p.middle} onChange={set(setP)("middle")} /></Lbl>
          <Lbl t="Last name"><input style={inp} value={p.last} onChange={set(setP)("last")} /></Lbl>
          <Lbl t="Date of birth"><input type="date" style={inp} value={p.dob} onChange={set(setP)("dob")} /></Lbl>
          <Lbl t="Gender"><select style={inp} value={p.gender} onChange={set(setP)("gender")}><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option></select></Lbl>
          <Lbl t="Occupation"><select style={inp} value={p.occupation_code} onChange={set(setP)("occupation_code")}><option value="01">Business</option><option value="02">Service</option><option value="03">Professional</option><option value="04">Agriculture</option><option value="05">Retired</option><option value="06">Housewife</option><option value="07">Student</option><option value="08">Others</option></select></Lbl>
          <Lbl t="Mobile"><input style={inp} value={p.mobile} maxLength={10} onChange={set(setP)("mobile")} /></Lbl>
          <Lbl t="Email"><input style={inp} value={p.email} onChange={set(setP)("email")} /></Lbl>
          <span />
          <Lbl t="Address line 1"><input style={inp} value={p.address_1} onChange={set(setP)("address_1")} /></Lbl>
          <Lbl t="Address line 2"><input style={inp} value={p.address_2} onChange={set(setP)("address_2")} /></Lbl>
          <Lbl t="Pincode (city and state fill in from this)"><input style={inp} inputMode="numeric" value={p.pincode} maxLength={6} onChange={onPincode} /></Lbl>
          <Lbl t="City"><input style={inp} value={p.city} onChange={set(setP)("city")} /></Lbl>
          <Lbl t="State"><select style={inp} value={p.state} onChange={set(setP)("state")}><option value="">Select state</option>{STATES.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}</select></Lbl>
          {pinNote && <div style={{ gridColumn: "1 / -1", fontSize: 12, color: pinNote.ok ? "#166534" : "#92400e" }}>{pinNote.text}</div>}
          <Lbl t="Nominee name (optional)"><input style={inp} value={p.nominee} onChange={set(setP)("nominee")} /></Lbl>
          <Lbl t="Relationship"><input style={inp} value={p.nominee_rel} onChange={set(setP)("nominee_rel")} /></Lbl>
          <Lbl t="Nominee DOB"><input type="date" style={inp} value={p.nominee_dob} onChange={set(setP)("nominee_dob")} /></Lbl>
        </div>
        <div><Btn accent={accent} ghost onClick={() => go(2)}>← Back</Btn> <Btn accent={accent} onClick={submitUcc} disabled={busy}>{busy ? "Submitting…" : "Register client with NSE"}</Btn>{uccExists && <> <Btn accent={accent} ghost onClick={() => go(4)}>This client already exists at NSE: continue to FATCA</Btn></>}</div>
      </>)}
      {step === 4 && (<>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Lbl t="Source of wealth"><select style={inp} value={f.srce_wealt} onChange={set(setF)("srce_wealt")}><option value="01">Salary</option><option value="02">Business income</option><option value="03">Gift</option><option value="04">Ancestral property</option><option value="05">Rental income</option><option value="06">Prize money</option><option value="07">Royalty</option><option value="08">Others</option></select></Lbl>
          <Lbl t="Income slab"><select style={inp} value={f.inc_slab} onChange={set(setF)("inc_slab")}><option value="31">Below 1 lakh</option><option value="32">1–5 lakh</option><option value="33">5–10 lakh</option><option value="34">10–25 lakh</option><option value="35">25 lakh–1 crore</option><option value="36">Above 1 crore</option></select></Lbl>
          <Lbl t="Politically exposed?"><select style={inp} value={f.pep} onChange={set(setF)("pep")}><option value="N">No</option><option value="Y">Yes</option></select></Lbl>
        </div>
        <div style={{ fontSize: 12, color: "#64748b" }}>Tax residency is recorded as India only. Investors who are tax resident elsewhere must be registered by the firm directly with NSE.</div>
        <div><Btn accent={accent} ghost onClick={() => go(3)}>← Back</Btn> <Btn accent={accent} onClick={submitFatca} disabled={busy}>Submit FATCA</Btn></div>
      </>)}
      {step === 5 && (<>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Lbl t="Mandate limit (₹)"><input style={inp} type="number" value={m.amount} onChange={set(setM)("amount")} /></Lbl>
          <Lbl t="Mandate reference (generated, unique)"><span style={{ display: "flex", gap: 6 }}><input style={{ ...inp, flex: 1, background: "#f8fafc" }} readOnly value={m.member_mandate_no} /><button type="button" onClick={() => setM((x) => ({ ...x, member_mandate_no: newMandateRef(code) }))} style={{ border: "1px solid #cbd5e1", background: "#fff", borderRadius: 8, padding: "0 10px", cursor: "pointer", fontSize: 12 }}>New</button></span></Lbl>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <Lbl t="Start date"><input type="date" style={inp} min={todayIso()} value={m.start} onChange={setStart} /></Lbl>
            <label style={{ fontSize: 12, color: "#475569", display: "flex", alignItems: "center", gap: 6 }}><input type="checkbox" checked={m.maxPeriod} onChange={toggleMax} /> Max date: 40 years from the start date</label>
          </div>
          <Lbl t="End date (you can pick a different date)"><input type="date" style={inp} min={m.start} value={m.end} onChange={setEnd} /></Lbl>
        </div>
        <div style={{ display: "flex", gap: 8 }}><Btn accent={accent} ghost onClick={() => go(4)}>← Back</Btn><Btn accent={accent} onClick={submitMandate} disabled={busy}>Register mandate</Btn><Btn accent={accent} ghost onClick={() => { setStep(0); setMaxStep(0); setCode(""); setPan(""); setKyc(null); setMsg(null); setBankOk(false); setM({ amount: "100000", start: todayIso(), end: maxMandateEnd(todayIso()), member_mandate_no: "", maxPeriod: true }); setBank({ account_no: "", account_no_confirm: "", ifsc_code: "", account_type: "SB" }); setPinNote(null); }}>Onboard another</Btn></div>
        <ClientStatus api={api} code={code} accent={accent} />
      </>)}
    </div>
  );
}

/* ------------------------------------------------------------------ Order desk */
export function OrderDesk({ api, card, inp, accent, licenseRole }) {
  const [clients, setClients] = useState([]);
  const [q, setQ] = useState("");
  const [schemes, setSchemes] = useState([]);
  const [sel, setSel] = useState(null);
  const [f, setF] = useState({ client_code: "", type: "PURCHASE", amount: "5000", start: todayIso(), installments: "60", freq: "MONTHLY" });
  const [msg, setMsg] = useState(null);
  const [orders, setOrders] = useState([]);
  const [pay, setPay] = useState({ mode: "UPI", vpa: "", mandate_id: "", acc: "", ifsc: "" });
  const [chk, setChk] = useState({});
  const refresh = useCallback(async () => { try { setOrders((await api("/api/nse/orders")).orders || []); } catch {} }, []);
  useEffect(() => { api("/api/nse/investors").then((r) => { setClients(r.investors || []); if (r.investors?.length === 1) setF((x) => ({ ...x, client_code: r.investors[0].client_code })); }).catch(() => {}); refresh(); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setSchemes([]); return; }
    const t = setTimeout(async () => { try { const r = await api(`/api/nse/schemes?q=${encodeURIComponent(q.trim())}&purpose=${f.type === "SIP" ? "SIP" : "PURCHASE"}`); setSchemes(r.schemes || []); } catch {} }, 250);
    return () => clearTimeout(t);
  }, [q, f.type]);

  const place = async () => {
    setMsg(null);
    try {
      if (!f.client_code) throw new Error("Choose a client");
      if (!sel) throw new Error("Choose a scheme");
      if (!(Number(f.amount) > 0)) throw new Error("Enter an amount");
      let r;
      if (f.type === "SIP") {
        r = await api("/api/nse/orders/sip", "POST", { client_code: f.client_code, amc_code: sel.amc_code, sch_code: sel.nse_scheme_code, start_date: fmtDate(f.start), installment_amount: String(f.amount), installment_no: String(f.installments), frequency_type: f.freq });
      } else {
        r = await api("/api/nse/orders/normal", "POST", { client_code: f.client_code, scheme_code: sel.nse_scheme_code, trxn_type: "P", order_amount: String(f.amount), buy_sell_type: "FRESH" });
      }
      const d = r.data?.transaction_details?.[0] || r.data?.reg_data?.[0] || {};
      setMsg({ ok: r.http_status === 200, text: r.http_status === 200 ? `NSE: ${d.trxn_status || d.reg_status || "accepted"} ${d.trxn_remark || d.reg_remark || ""}` : `NSE responded ${r.http_status}: ${JSON.stringify(r.data).slice(0, 300)}` });
      refresh();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  };
  const payNow = async () => {
    setMsg(null);
    const ids = Object.keys(chk).filter((k) => chk[k]);
    try {
      if (!ids.length) throw new Error("Tick the orders to pay");
      const codes = new Set(orders.filter((o) => ids.includes(o.nse_order_id)).map((o) => o.client_code));
      if (codes.size !== 1) throw new Error("Pay orders of one client at a time");
      const body = { payment_mode: pay.mode, client_code: [...codes][0], order_ids: ids };
      if (pay.mode === "UPI") { Object.assign(body, { vpa: pay.vpa, bank_account_no: pay.acc, ifsc: pay.ifsc.toUpperCase(), callback_url: window.location.origin + "/" }); if (!pay.vpa || !pay.acc || !pay.ifsc) throw new Error("Enter the investor's UPI ID, bank account and IFSC"); }
      if (pay.mode === "MANDATE") { body.mandate_id = pay.mandate_id; if (!pay.mandate_id) throw new Error("Enter the mandate ID"); }
      const r = await api("/api/nse/payments/pay", "POST", body);
      setMsg({ ok: r.http_status === 200, text: `NSE responded ${r.http_status}: ${JSON.stringify(r.data).slice(0, 300)}` });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  };
  const [stat, setStat] = useState(null);
  const nseStatus = async () => {
    const d = new Date(); const dd = (x) => String(x).padStart(2, "0");
    const from = new Date(d.getTime() - 30 * 86400000);
    const f2 = (x) => `${dd(x.getDate())}-${dd(x.getMonth() + 1)}-${x.getFullYear()}`;
    try { setStat(await api("/api/nse/orders/nse-status", "POST", { from_date: f2(from), to_date: f2(d) })); } catch (e) { setMsg({ ok: false, text: e.message }); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="grid-2">
        <div style={card}>
          <h3 style={{ margin: "0 0 10px" }}>Find a scheme ({licenseRole === "RIA" ? "Direct plans" : "Regular plans"})</h3>
          <input style={{ ...inp, marginBottom: 8 }} placeholder="Type 2+ characters (name, ISIN, AMC)" value={q} onChange={(e) => setQ(e.target.value)} />
          <div style={{ maxHeight: 300, overflowY: "auto" }}>
            {schemes.map((sc) => (
              <div key={sc.nse_scheme_code} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "7px 4px", borderBottom: "1px solid #f1f5f9", fontSize: 12.5 }}>
                <div><div style={{ fontWeight: 600 }}>{sc.scheme_name}</div><div style={{ fontSize: 11, color: "#64748b" }}>{sc.nse_scheme_code} · min ₹{sc.min_purchase_amt}{sc.plan_category === "UNKNOWN" ? " · plan type not labelled" : ""}</div></div>
                <Btn accent={accent} ghost={sel?.nse_scheme_code !== sc.nse_scheme_code} onClick={() => setSel(sc)}>{sel?.nse_scheme_code === sc.nse_scheme_code ? "Selected" : "Select"}</Btn>
              </div>
            ))}
          </div>
        </div>
        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 9 }}>
          <h3 style={{ margin: 0 }}>Place order</h3>
          <Lbl t="Client"><select style={inp} value={f.client_code} onChange={(e) => setF({ ...f, client_code: e.target.value })}><option value="">Select client…</option>{clients.map((c) => <option key={c.client_code} value={c.client_code}>{c.full_name || c.pan_no} — {c.client_code}</option>)}</select></Lbl>
          <ClientStatus api={api} code={f.client_code} accent={accent} />
          <div style={{ fontSize: 12.5, background: "#f8fafc", border: "1px dashed #cbd5e1", borderRadius: 8, padding: 8 }}>{sel ? <><strong>{sel.scheme_name}</strong><div style={{ color: "#64748b", fontSize: 11 }}>{sel.nse_scheme_code}</div></> : "Choose a scheme on the left"}</div>
          <Lbl t="Type"><select style={inp} value={f.type} onChange={(e) => { setF({ ...f, type: e.target.value }); setSel(null); }}><option value="PURCHASE">Lumpsum purchase</option><option value="SIP">SIP</option></select></Lbl>
          <Lbl t={f.type === "SIP" ? "Instalment amount (₹)" : "Amount (₹)"}><input type="number" style={inp} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Lbl>
          {f.type === "SIP" && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            <Lbl t="First instalment"><input type="date" style={inp} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Lbl>
            <Lbl t="Instalments"><input type="number" style={inp} value={f.installments} onChange={(e) => setF({ ...f, installments: e.target.value })} /></Lbl>
            <Lbl t="Frequency"><select style={inp} value={f.freq} onChange={(e) => setF({ ...f, freq: e.target.value })}><option>MONTHLY</option><option>QUARTERLY</option><option>WEEKLY</option></select></Lbl>
          </div>}
          <div><Btn accent={accent} onClick={place}>Submit to NSE</Btn></div>
          <Msg m={msg} />
        </div>
      </div>
      <div style={card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0 }}>Order book</h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select style={{ ...inp, width: "auto" }} value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}><option value="UPI">Pay by UPI</option><option value="MANDATE">Pay by mandate</option></select>
            {pay.mode === "UPI" ? <><input style={{ ...inp, width: 140 }} placeholder="UPI ID" value={pay.vpa} onChange={(e) => setPay({ ...pay, vpa: e.target.value })} /><input style={{ ...inp, width: 140 }} placeholder="Bank account no." value={pay.acc} onChange={(e) => setPay({ ...pay, acc: e.target.value })} /><input style={{ ...inp, width: 110 }} placeholder="IFSC" value={pay.ifsc} onChange={(e) => setPay({ ...pay, ifsc: e.target.value })} /></> : <input style={{ ...inp, width: 160 }} placeholder="Mandate ID" value={pay.mandate_id} onChange={(e) => setPay({ ...pay, mandate_id: e.target.value })} />}
            <Btn accent={accent} onClick={payNow}>Pay selected</Btn><Btn accent={accent} ghost onClick={refresh}>Refresh</Btn><Btn accent={accent} ghost onClick={nseStatus}>NSE status (30 days)</Btn>
          </div>
        </div>
        <div style={{ overflowX: "auto" }}><table style={{ width: "100%", fontSize: 12.5, borderCollapse: "collapse" }}>
          <thead><tr style={{ textAlign: "left", color: "#64748b" }}><th></th><th>Date</th><th>Client</th><th>Scheme</th><th>Type</th><th>Amount</th><th>NSE ref</th><th>Status</th></tr></thead>
          <tbody>{orders.map((o) => <tr key={o.id} style={{ borderTop: "1px solid #f1f5f9" }}>
            <td>{o.order_category === "NORMAL" && o.nse_order_id ? <input type="checkbox" checked={!!chk[o.nse_order_id]} onChange={(e) => setChk({ ...chk, [o.nse_order_id]: e.target.checked })} /> : null}</td>
            <td>{String(o.created_at || "").slice(0, 10)}</td><td>{o.client_code}</td><td>{o.scheme_code}</td><td>{o.trxn_type}</td><td>{inr(o.amount)}</td><td>{o.nse_order_id}</td><td>{o.status}</td></tr>)}
            {!orders.length && <tr><td colSpan={8} style={{ padding: 12, color: "#64748b" }}>No orders yet.</td></tr>}</tbody></table></div>
        {stat && <pre style={{ background: "#f1f5f9", padding: 10, borderRadius: 8, fontSize: 11, overflowX: "auto", maxHeight: 240 }}>{JSON.stringify(stat.data || stat, null, 2)}</pre>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Agents */
export function AgentsPanel({ api, card, inp, accent }) {
  const [agents, setAgents] = useState([]);
  const [scripts, setScripts] = useState([]);
  const [msg, setMsg] = useState(null);
  const [f, setF] = useState({ full_name: "", pan: "", email: "", mobile: "", password: "", arn: "", euin: "", pay_script_id: "" });
  const load = async () => { try { setAgents((await api("/api/agents")).agents || []); setScripts((await api("/api/payouts/scripts")).scripts || []); } catch (e) { setMsg({ ok: false, text: e.message }); } };
  useEffect(() => { load(); }, []);
  const add = async () => {
    try {
      const b = { ...f, pan: f.pan.toUpperCase(), pay_script_id: f.pay_script_id ? Number(f.pay_script_id) : null };
      Object.keys(b).forEach((k) => (b[k] === "" || b[k] == null) && delete b[k]);
      await api("/api/agents", "POST", b);
      setMsg({ ok: true, text: "Agent appointed. Share the login email and the password you set." });
      setF({ full_name: "", pan: "", email: "", mobile: "", password: "", arn: "", euin: "", pay_script_id: "" }); load();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  };
  const upd = async (id, body) => { try { await api(`/api/agents/${id}`, "PUT", body); load(); } catch (e) { setMsg({ ok: false, text: e.message }); } };
  const g = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ ...card, display: "flex", flexDirection: "column", gap: 9 }}>
        <h3 style={{ margin: 0 }}>Appoint a sub-agent</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Lbl t="Full name"><input style={inp} value={f.full_name} onChange={g("full_name")} /></Lbl>
          <Lbl t="PAN"><input style={inp} value={f.pan} maxLength={10} onChange={g("pan")} /></Lbl>
          <Lbl t="Mobile"><input style={inp} value={f.mobile} maxLength={10} onChange={g("mobile")} /></Lbl>
          <Lbl t="Login email"><input style={inp} value={f.email} onChange={g("email")} /></Lbl>
          <Lbl t="Initial password (10+ chars)"><input style={inp} type="password" value={f.password} onChange={g("password")} /></Lbl>
          <Lbl t="Pay script"><select style={inp} value={f.pay_script_id} onChange={g("pay_script_id")}><option value="">None yet</option>{scripts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Lbl>
          <Lbl t="ARN (optional)"><input style={inp} value={f.arn} onChange={g("arn")} placeholder="ARN-123456" /></Lbl>
          <Lbl t="EUIN (optional)"><input style={inp} value={f.euin} onChange={g("euin")} placeholder="E123456" /></Lbl>
        </div>
        <div><Btn accent={accent} onClick={add}>Appoint agent</Btn></div><Msg m={msg} />
      </div>
      <div style={card}>
        <h3 style={{ margin: "0 0 8px" }}>Agents</h3>
        <div style={{ overflowX: "auto" }}><table style={{ width: "100%", fontSize: 12.5, borderCollapse: "collapse" }}>
          <thead><tr style={{ textAlign: "left", color: "#64748b" }}><th>Code</th><th>Name</th><th>PAN</th><th>Clients</th><th>Pay script</th><th>Due</th><th>Paid</th><th>Status</th></tr></thead>
          <tbody>{agents.map((a) => <tr key={a.id} style={{ borderTop: "1px solid #f1f5f9" }}>
            <td>{a.agent_code}</td><td>{a.full_name}</td><td>{a.pan}</td><td>{a.clients}</td>
            <td><select style={{ ...inp, padding: 4 }} value={a.pay_script_id || ""} onChange={(e) => upd(a.id, { pay_script_id: e.target.value ? Number(e.target.value) : null })}><option value="">None</option>{scripts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></td>
            <td>{inr(a.accrued_net)}</td><td>{inr(a.settled_net)}</td>
            <td><Btn accent={accent} ghost onClick={() => upd(a.id, { status: a.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>{a.status === "ACTIVE" ? "Suspend" : "Activate"}</Btn></td></tr>)}
            {!agents.length && <tr><td colSpan={8} style={{ padding: 12, color: "#64748b" }}>No agents yet.</td></tr>}</tbody></table></div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Pay scripts */
const blankRule = () => ({ source_type: "ORDER", product: "ANY", basis: "PCT_OF_ORDER", rate: "0.5", flat_amount: "", cap_amount: "", priority: 100 });
export function PayScriptsPanel({ api, card, inp, accent }) {
  const [scripts, setScripts] = useState([]);
  const [msg, setMsg] = useState(null);
  const [name, setName] = useState(""); const [tds, setTds] = useState("10");
  const [rules, setRules] = useState([blankRule()]);
  const load = async () => { try { setScripts((await api("/api/payouts/scripts")).scripts || []); } catch (e) { setMsg({ ok: false, text: e.message }); } };
  useEffect(() => { load(); }, []);
  const setRule = (i, k, v) => setRules(rules.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    try {
      const clean = rules.map((r) => ({ ...r, rate: r.basis === "FLAT" ? undefined : Number(r.rate), flat_amount: r.basis === "FLAT" ? Number(r.flat_amount) : undefined, cap_amount: r.cap_amount === "" ? null : Number(r.cap_amount), priority: Number(r.priority) }));
      await api("/api/payouts/scripts", "POST", { name, tds_pct: Number(tds), rules: clean });
      setMsg({ ok: true, text: "Pay script saved. It applies to earnings from now on; past ledger lines keep the rate they were earned at." });
      setName(""); setRules([blankRule()]); load();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ ...card, display: "flex", flexDirection: "column", gap: 9 }}>
        <h3 style={{ margin: 0 }}>New pay script</h3>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
          <Lbl t="Script name"><input style={inp} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Standard agent" /></Lbl>
          <Lbl t="TDS %"><input style={inp} type="number" value={tds} onChange={(e) => setTds(e.target.value)} /></Lbl>
        </div>
        {rules.map((r, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr) auto", gap: 6, alignItems: "end", background: "#f8fafc", padding: 8, borderRadius: 8 }}>
            <Lbl t="Earned on"><select style={inp} value={r.source_type} onChange={(e) => setRule(i, "source_type", e.target.value)}>{["ORDER", "TRAIL", "UPFRONT", "ADVISORY_FEE", "MANUAL", "ANY"].map((x) => <option key={x}>{x}</option>)}</select></Lbl>
            <Lbl t="Product"><select style={inp} value={r.product} onChange={(e) => setRule(i, "product", e.target.value)}>{["ANY", "LUMPSUM", "SIP", "REDEMPTION"].map((x) => <option key={x}>{x}</option>)}</select></Lbl>
            <Lbl t="Basis"><select style={inp} value={r.basis} onChange={(e) => setRule(i, "basis", e.target.value)}>{["PCT_OF_ORDER", "PCT_OF_REVENUE", "FLAT"].map((x) => <option key={x}>{x}</option>)}</select></Lbl>
            {r.basis === "FLAT" ? <Lbl t="Flat ₹"><input style={inp} type="number" value={r.flat_amount} onChange={(e) => setRule(i, "flat_amount", e.target.value)} /></Lbl> : <Lbl t="Rate %"><input style={inp} type="number" value={r.rate} onChange={(e) => setRule(i, "rate", e.target.value)} /></Lbl>}
            <Lbl t="Cap ₹"><input style={inp} type="number" value={r.cap_amount} onChange={(e) => setRule(i, "cap_amount", e.target.value)} /></Lbl>
            <Lbl t="Priority"><input style={inp} type="number" value={r.priority} onChange={(e) => setRule(i, "priority", e.target.value)} /></Lbl>
            <span />
            <Btn accent={accent} ghost onClick={() => setRules(rules.filter((_, j) => j !== i))} disabled={rules.length === 1}>✕</Btn>
          </div>
        ))}
        <div style={{ display: "flex", gap: 8 }}><Btn accent={accent} ghost onClick={() => setRules([...rules, blankRule()])}>Add rule</Btn><Btn accent={accent} onClick={save}>Save script</Btn></div>
        <div style={{ fontSize: 11.5, color: "#64748b" }}>Lowest priority number wins; if tied, the more specific rule wins. Rates are firm-defined; check your own regulatory position before sharing fees or commission.</div>
        <Msg m={msg} />
      </div>
      <div style={card}>
        <h3 style={{ margin: "0 0 8px" }}>Existing scripts</h3>
        {scripts.map((s) => <div key={s.id} style={{ borderTop: "1px solid #f1f5f9", padding: "8px 0", fontSize: 12.5 }}><strong>{s.name}</strong> · TDS {s.tds_pct}%<div style={{ color: "#64748b" }}>{s.rules.map((r) => `${r.source_type}/${r.product}: ${r.basis === "FLAT" ? "₹" + r.flat_amount : r.rate + "%"}${r.cap_amount ? " (cap ₹" + r.cap_amount + ")" : ""}`).join("  •  ")}</div></div>)}
        {!scripts.length && <div style={{ color: "#64748b", fontSize: 12.5 }}>None yet.</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Ledger / settle / statement */
export function LedgerPanel({ api, card, inp, accent, role, token }) {
  const isAgent = role === "AGENT";
  const [summary, setSummary] = useState([]);
  const [lines, setLines] = useState([]);
  const [agentId, setAgentId] = useState("");
  const [msg, setMsg] = useState(null);
  const [st, setSt] = useState({ paid_on: todayIso(), reference: "" });
  const load = async () => {
    try {
      if (!isAgent) setSummary((await api("/api/payouts/summary")).agents || []);
      const r = await api(`/api/payouts/statement${agentId ? "?agent_id=" + agentId : ""}`);
      setLines(r.lines || r.rows || r.statement || []);
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  };
  useEffect(() => { load(); }, [agentId]);
  const settle = async (id) => {
    try {
      const r = await api("/api/payouts/settle", "POST", { agent_id: id, paid_on: st.paid_on, reference: st.reference });
      setMsg({ ok: true, text: `Settled ${inr(r.settlement.total_net)} (${r.lines_settled} lines). Ref ${r.settlement.reference}` }); load();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  };
  const download = async () => {
    const res = await fetch(`/api/payouts/statement?format=csv${agentId ? "&agent_id=" + agentId : ""}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) { setMsg({ ok: false, text: "Could not download" }); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a"); a.href = url; a.download = "payout-statement.csv"; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Msg m={msg} />
      {!isAgent && <div style={card}>
        <h3 style={{ margin: "0 0 8px" }}>Due to agents</h3>
        <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
          <Lbl t="Paid on"><input type="date" style={inp} value={st.paid_on} onChange={(e) => setSt({ ...st, paid_on: e.target.value })} /></Lbl>
          <Lbl t="Bank reference / UTR"><input style={inp} value={st.reference} onChange={(e) => setSt({ ...st, reference: e.target.value })} /></Lbl>
        </div>
        <table style={{ width: "100%", fontSize: 12.5, borderCollapse: "collapse" }}>
          <thead><tr style={{ textAlign: "left", color: "#64748b" }}><th>Agent</th><th>Gross due</th><th>TDS</th><th>Net to transfer</th><th>Paid so far</th><th></th></tr></thead>
          <tbody>{summary.map((a) => <tr key={a.agent_id} style={{ borderTop: "1px solid #f1f5f9" }}>
            <td>{a.full_name} ({a.agent_code})</td><td>{inr(a.due_gross)}</td><td>{inr(a.due_tds)}</td><td><strong>{inr(a.due_net)}</strong></td><td>{inr(a.paid_net)}</td>
            <td><Btn accent={accent} ghost disabled={!(Number(a.due_net) > 0) || !st.reference} onClick={() => settle(a.agent_id)}>Mark paid</Btn> <Btn accent={accent} ghost onClick={() => setAgentId(String(a.agent_id))}>View</Btn></td></tr>)}</tbody></table>
        <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 6 }}>Transfer the net amount from your bank, then enter the reference above and press Mark paid. Nothing here moves money.</div>
      </div>}
      <div style={card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}><h3 style={{ margin: 0 }}>Statement {agentId && !isAgent ? `(agent ${agentId})` : ""}</h3><div style={{ display: "flex", gap: 8 }}>{agentId && !isAgent && <Btn accent={accent} ghost onClick={() => setAgentId("")}>All agents</Btn>}<Btn accent={accent} ghost onClick={download}>Download CSV</Btn></div></div>
        <div style={{ overflowX: "auto" }}><table style={{ width: "100%", fontSize: 12.5, borderCollapse: "collapse" }}>
          <thead><tr style={{ textAlign: "left", color: "#64748b" }}><th>Period</th>{!isAgent && <th>Agent</th>}<th>Client</th><th>Source</th><th>Product</th><th>Gross</th><th>TDS</th><th>Net</th><th>Status</th></tr></thead>
          <tbody>{lines.map((l) => <tr key={l.id} style={{ borderTop: "1px solid #f1f5f9" }}><td>{l.period}</td>{!isAgent && <td>{l.agent_code}</td>}<td>{l.client_code}</td><td>{l.source_type}</td><td>{l.product}</td><td>{inr(l.gross_amount)}</td><td>{inr(l.tds_amount)}</td><td>{inr(l.net_amount)}</td><td>{l.status}</td></tr>)}
            {!lines.length && <tr><td colSpan={9} style={{ padding: 12, color: "#64748b" }}>Nothing earned yet.</td></tr>}</tbody></table></div>
      </div>
    </div>
  );
}
