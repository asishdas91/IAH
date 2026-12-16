const express = require("express");
const { pool } = require("../config/db");
const { requireAuth, requireRoles, requireTenant, ROLES } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rateLimit");
const {
  CLIENT_CODE_RE,
  PAN_RE,
  TENANT_STAFF,
  requireClientAccess,
  visibleClientCodes,
  filterByClientCodes,
} = require("../services/access");
const NSEGatewayClient = require("../services/nseGatewayClient");
const { interpretKyc } = require("../services/kyc");
const { lookupPincode } = require("../services/pincode");

const router = express.Router();
const { accrueForOrder } = require("../services/payout");
const gateway = new NSEGatewayClient({
  baseUrl: process.env.NSE_GATEWAY_URL,
  gatewaySecret: process.env.NSE_GATEWAY_SECRET,
});

// Everyone who works inside a tenant. Super Admin is deliberately not here.
const TENANT_USERS = [ROLES.PARTNER_ADMIN, ROLES.RM, ROLES.AGENT, ROLES.INVESTOR];
const tenantUsers = [requireAuth, requireRoles(...TENANT_USERS), requireTenant];
const staffOnly = [requireAuth, requireRoles(...TENANT_STAFF), requireTenant];

// The house desk uses the gateway's own credentials; partners use their vaulted ones.
const gatewayTenantId = (req) => (req.user.tenant_code === "HOUSE_PROD" ? null : req.user.tenant_code);

// Fields that decide who gets paid and who is on record. They come from the tenant's
// own record on the gateway, never from the browser.
// (Agent-specific ARN/EUIN are looked up on the server in a later step; today every order carries the firm's own details.)
const SERVER_OWNED_ORDER_FIELDS = ["euin_number", "euin_declaration", "sub_broker_arn", "sub_broker_code", "member_code"];
function stripServerOwned(body) {
  const clean = { ...body };
  for (const f of SERVER_OWNED_ORDER_FIELDS) delete clean[f];
  return clean;
}

const ARN_RE = /^ARN-\d{3,7}$/;
const RIA_RE = /^INA\d{9}$/;
const EUIN_RE = /^E\d{6}$/;

// ---- Partner provisioning: platform owner only -------------------------------------
router.post("/partners/onboard", requireAuth, requireRoles(ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const {
      tenant_code,
      firm_name,
      license_role,
      arn_ria_code,
      euin = "",
      nse_environment = "PROD",
      nse_member_id,
      nse_user_id,
      nse_api_key,
      nse_api_secret,
      ip_whitelisted = false,
    } = req.body || {};

    if (!/^[A-Z0-9_]{3,50}$/.test(String(tenant_code || ""))) {
      return res.status(400).json({ error: "tenant_code must be 3-50 characters: A-Z, 0-9, underscore" });
    }
    if (!firm_name || !String(firm_name).trim()) return res.status(400).json({ error: "firm_name is required" });
    if (!["MFD", "RIA"].includes(license_role)) return res.status(400).json({ error: "license_role must be MFD or RIA" });
    if (!["UAT", "PROD"].includes(nse_environment)) return res.status(400).json({ error: "nse_environment must be UAT or PROD" });
    const idOk = license_role === "MFD" ? ARN_RE.test(String(arn_ria_code || "")) : RIA_RE.test(String(arn_ria_code || ""));
    if (!idOk) {
      return res.status(400).json({
        error: license_role === "MFD" ? "MFD needs an ARN such as ARN-123456" : "RIA needs a registration number such as INA000012345",
      });
    }
    if (license_role === "MFD" && euin && !EUIN_RE.test(String(euin))) {
      return res.status(400).json({ error: "EUIN must look like E123456" });
    }
    if (!nse_member_id || !nse_user_id || !nse_api_key || !nse_api_secret) {
      return res.status(400).json({ error: "NSE member id, user id, API key and API secret are required" });
    }

    const euinValue = license_role === "MFD" ? String(euin || "") : "";

    await gateway.registerPartnerTenant({
      tenant_id: tenant_code,
      partner_name: firm_name,
      role: license_role,
      arn_ria_code,
      euin: euinValue,
      environment: nse_environment,
      member_id: nse_member_id,
      user_id: nse_user_id,
      api_key: nse_api_key,
      api_secret: nse_api_secret,
      ip_whitelisted,
    });

    const pgRes = await pool.query(
      "INSERT INTO tenants (tenant_code, firm_name, license_role, arn_ria_code, euin, nse_member_id, nse_environment, ip_whitelisted) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) " +
        "ON CONFLICT (tenant_code) DO UPDATE SET firm_name=EXCLUDED.firm_name, license_role=EXCLUDED.license_role, arn_ria_code=EXCLUDED.arn_ria_code, euin=EXCLUDED.euin, nse_member_id=EXCLUDED.nse_member_id, nse_environment=EXCLUDED.nse_environment, ip_whitelisted=EXCLUDED.ip_whitelisted " +
        "RETURNING id, tenant_code, firm_name, license_role, arn_ria_code, euin, nse_member_id, nse_environment, ip_whitelisted, is_active",
      [tenant_code, String(firm_name).trim(), license_role, arn_ria_code, euinValue, String(nse_member_id), nse_environment, !!ip_whitelisted]
    );

    res.json({ status: "onboarded", partner: pgRes.rows[0] });
  } catch (err) {
    console.error("partner onboard failed:", err.message);
    res.status(502).json({ error: "Could not onboard partner" });
  }
});

// ---- Scheme search -------------------------------------------------------------------
router.get("/schemes", requireAuth, async (req, res) => {
  try {
    // Plan type follows the tenant's licence: MFD sees Regular, RIA sees Direct.
    // The Super Admin has no licence and may pick one explicitly to preview a catalogue.
    let role = req.user.license_role;
    if (!role && req.user.user_role === ROLES.SUPER_ADMIN && ["MFD", "RIA"].includes(req.query.role)) role = req.query.role;
    if (!role) return res.status(403).json({ error: "No licence context for scheme search" });

    const q = String(req.query.q || "").slice(0, 80);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
    const purpose = ["PURCHASE", "SIP", "REDEEM"].includes(String(req.query.purpose || "").toUpperCase()) ? String(req.query.purpose).toUpperCase() : "";
    res.json(await gateway.searchSchemes({ role, query: q, limit, purpose }));
  } catch (err) {
    console.error("scheme search failed:", err.message);
    res.status(502).json({ error: "Scheme search unavailable" });
  }
});

// Pincode -> city/state helper for the onboarding form (the pincode is the only thing sent out).
router.get("/lookup/pincode/:pin", ...tenantUsers, rateLimit({ windowMs: 60 * 1000, max: 60, key: (req) => "pin:" + req.user.id, message: "Too many lookups. Try again shortly." }), async (req, res) => {
  res.json(await lookupPincode(String(req.params.pin || "").trim()));
});

// ---- Onboarding ----------------------------------------------------------------------
router.post(
  "/onboarding/kyc-check",
  ...tenantUsers,
  rateLimit({ windowMs: 60 * 60 * 1000, max: 30, key: (req) => "kyc:" + req.user.id, message: "KYC check limit reached. Try again later." }),
  async (req, res) => {
    try {
      const pan = String((req.body || {}).pan_no || "").trim().toUpperCase();
      if (!PAN_RE.test(pan)) return res.status(400).json({ error: "A valid PAN is required" });
      res.json({ pan_no: pan, ...interpretKyc(await gateway.checkKYC({ panNo: pan, tenantId: gatewayTenantId(req) })) });
    } catch (err) {
      console.error("kyc-check failed:", err.message);
      res.status(502).json({ error: "KYC check unavailable" });
    }
  }
);

// Why can't this client trade yet? Asks NSE (CLIENT_DETAIL_REPORT) and returns its own status and reason.
router.post("/onboarding/client-status", ...tenantUsers, requireClientAccess("client_code"), async (req, res) => {
  try {
    const code = String((req.body || {}).client_code || "").trim();
    res.json({ client_code: code, ...(await gateway.getClientStatus({ clientCode: code, tenantId: gatewayTenantId(req) })) });
  } catch (err) {
    console.error("client-status failed:", err.message);
    res.status(502).json({ error: "Client status unavailable" });
  }
});

// Fresh eKYC: NSE returns a link the investor opens to complete KYC. Spec v1.9.8; confirm on UAT before relying on it.
router.post(
  "/onboarding/ekyc-register",
  ...tenantUsers,
  rateLimit({ windowMs: 60 * 60 * 1000, max: 15, key: (req) => "ekyc:" + req.user.id, message: "Too many eKYC requests. Try again later." }),
  async (req, res) => {
    try {
      const b = req.body || {};
      const pan = String(b.pan_no || "").trim().toUpperCase();
      const mobile = String(b.mobile_no || "").trim();
      const email = String(b.email || "").trim();
      if (!PAN_RE.test(pan)) return res.status(400).json({ error: "A valid PAN is required" });
      if (!/^[6-9]\d{9}$/.test(mobile)) return res.status(400).json({ error: "A valid 10-digit mobile number is required" });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 100) return res.status(400).json({ error: "A valid email is required" });
      const amcCode = process.env.EKYC_AMC_CODE;
      if (!amcCode) return res.status(503).json({ error: "eKYC is not configured on this install (EKYC_AMC_CODE missing)" });
      const gw = await gateway.registerEKYC({ panNo: pan, mobileNo: mobile, email, amcCode, tenantId: gatewayTenantId(req) });
      const d = gw.data || {};
      if (gw.http_status === 200 && d.link) return res.json({ state: "LINK_ISSUED", link: d.link });
      res.status(502).json({ state: "FAILED", http_status: gw.http_status, message: d.message || d.error || "NSE did not issue an eKYC link" });
    } catch (err) {
      console.error("ekyc-register failed:", err.message);
      res.status(502).json({ error: "eKYC unavailable" });
    }
  }
);

// Format-only bank check. This is NOT a penny-drop: it does not prove the account exists or belongs to the investor.
router.post("/onboarding/bank-check", ...tenantUsers, (req, res) => {
  const b = req.body || {};
  const ifsc = String(b.ifsc_code || "").trim().toUpperCase();
  const acc = String(b.account_no || "").trim();
  const acc2 = String(b.account_no_confirm || "").trim();
  const errors = [];
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) errors.push("IFSC must be 11 characters: 4 letters, a zero, then 6 letters or digits");
  if (!/^\d{9,18}$/.test(acc)) errors.push("Account number must be 9 to 18 digits");
  if (acc !== acc2) errors.push("Account numbers do not match");
  if (errors.length) return res.status(400).json({ ok: false, errors });
  res.json({ ok: true, level: "FORMAT_ONLY", note: "Format checked. Account ownership is not verified." });
});

// Step 0 of onboarding: the server issues the client code (IA + 8 digits). The browser never
// invents one, so codes cannot collide or be guessed, and each is bound to who started it.
router.post("/onboarding/start", ...tenantUsers, async (req, res) => {
  try {
    const user = req.user;
    if (user.user_role === ROLES.INVESTOR && user.client_code) {
      return res.json({ client_code: user.client_code, existing: true });
    }
    let agentId = user.user_role === ROLES.AGENT ? user.agent_id : null;
    if (user.user_role !== ROLES.AGENT && req.body && req.body.agent_id != null) {
      if (user.user_role === ROLES.INVESTOR) return res.status(403).json({ error: "Not allowed" });
      const a = await pool.query("SELECT id FROM agents WHERE id = $1 AND tenant_id = $2 AND status = 'ACTIVE'", [Number(req.body.agent_id), user.tenant_id]);
      if (!a.rows[0]) return res.status(400).json({ error: "Agent not found or not active" });
      agentId = a.rows[0].id;
    }
    const r = await pool.query(
      "INSERT INTO client_code_reservations (client_code, tenant_id, user_id, agent_id) VALUES ('IA' || lpad(nextval('client_code_seq')::text, 8, '0'), $1, $2, $3) RETURNING client_code, agent_id",
      [user.tenant_id, user.id, agentId]
    );
    res.status(201).json({ client_code: r.rows[0].client_code, agent_id: r.rows[0].agent_id });
  } catch (err) {
    console.error("onboarding start failed:", err.message);
    res.status(500).json({ error: "Could not start onboarding" });
  }
});

router.post("/onboarding/ucc-register", ...tenantUsers, async (req, res) => {
  try {
    const investorData = req.body || {};
    const clientCode = String(investorData.client_code || "");
    const pan = String(investorData.primary_holder_pan || "").toUpperCase();
    if (!CLIENT_CODE_RE.test(clientCode)) {
      return res.status(400).json({ error: "client_code must be 1-10 letters or digits" });
    }
    if (!PAN_RE.test(pan)) return res.status(400).json({ error: "A valid primary_holder_pan is required" });

    const user = req.user;
    if (user.user_role === ROLES.INVESTOR && user.client_code && user.client_code !== clientCode) {
      return res.status(403).json({ error: "You can only register your own account" });
    }

    // A client code is unique across the whole NSE member. Never take over someone else's.
    const existing = await pool.query("SELECT tenant_id, pan_no, agent_id FROM investors WHERE client_code = $1", [clientCode]);
    if (existing.rows[0] && (existing.rows[0].tenant_id !== user.tenant_id || existing.rows[0].pan_no !== pan)) {
      return res.status(409).json({ error: "That client code is already in use" });
    }
    // Only staff may re-submit a client that already exists. An investor can create a
    // new client for themselves, but never attach their login to an existing one.
    if (existing.rows[0] && user.user_role === ROLES.INVESTOR) {
      return res.status(409).json({ error: "That client code is already in use" });
    }
    // An agent may only re-submit a client in their own book.
    if (existing.rows[0] && user.user_role === ROLES.AGENT && existing.rows[0].agent_id !== user.agent_id) {
      return res.status(403).json({ error: "That client is not in your client book" });
    }

    // A new client must use a code this server issued (POST /onboarding/start) to this user's scope.
    let agentId = existing.rows[0] ? existing.rows[0].agent_id : null;
    let reservation = null;
    if (!existing.rows[0]) {
      const rv = await pool.query("SELECT * FROM client_code_reservations WHERE client_code = $1 AND tenant_id = $2 AND used = FALSE", [clientCode, user.tenant_id]);
      reservation = rv.rows[0];
      const mine = reservation && (
        user.user_role === ROLES.INVESTOR ? reservation.user_id === user.id :
        user.user_role === ROLES.AGENT ? reservation.agent_id === user.agent_id :
        true);
      if (!mine) return res.status(400).json({ error: "Start onboarding first to get a client code" });
      agentId = reservation.agent_id;
    }

    const data = await gateway.registerUCC({ investorData: { ...investorData, primary_holder_pan: pan }, tenantId: gatewayTenantId(req) });

    const fullName = ((investorData.primary_holder_first_name || "") + " " + (investorData.primary_holder_last_name || "")).trim();
    await pool.query(
      "INSERT INTO investors (tenant_id, client_code, full_name, pan_no, email, mobile, ucc_status, agent_id) VALUES ($1, $2, $3, $4, $5, $6, 'SUBMITTED', $7) " +
        "ON CONFLICT (tenant_id, client_code) DO UPDATE SET ucc_status='SUBMITTED' WHERE investors.pan_no = EXCLUDED.pan_no",
      [user.tenant_id, clientCode, fullName, pan, investorData.email || "", investorData.indian_mobile_no || "", agentId]
    );
    if (reservation) await pool.query("UPDATE client_code_reservations SET used = TRUE WHERE client_code = $1", [clientCode]);
    if (user.user_role === ROLES.INVESTOR && !user.client_code) {
      await pool.query("UPDATE users SET client_code = $1 WHERE id = $2 AND client_code IS NULL", [clientCode, user.id]);
    }
    res.json(data);
  } catch (err) {
    console.error("ucc-register failed:", err.message);
    res.status(502).json({ error: "Client registration failed" });
  }
});

router.post("/onboarding/fatca-upload", ...tenantUsers, async (req, res) => {
  try {
    const pan = String((req.body || {}).pan_rp || "").trim().toUpperCase();
    if (!PAN_RE.test(pan)) return res.status(400).json({ error: "A valid pan_rp is required" });

    // FATCA is filed for a client that already exists in this tenant.
    const inv = await pool.query("SELECT client_code, agent_id FROM investors WHERE tenant_id = $1 AND pan_no = $2", [req.user.tenant_id, pan]);
    if (!inv.rows[0]) return res.status(403).json({ error: "Client not found in your account" });
    if (req.user.user_role === ROLES.AGENT && inv.rows[0].agent_id !== req.user.agent_id) {
      return res.status(403).json({ error: "That client is not in your client book" });
    }
    if (req.user.user_role === ROLES.INVESTOR && inv.rows[0].client_code !== req.user.client_code) {
      return res.status(403).json({ error: "You can only act on your own account" });
    }
    res.json(await gateway.uploadFATCA({ fatcaData: { ...req.body, pan_rp: pan }, tenantId: gatewayTenantId(req) }));
  } catch (err) {
    console.error("fatca-upload failed:", err.message);
    res.status(502).json({ error: "FATCA upload failed" });
  }
});

// ---- Read-only lists, scoped ---------------------------------------------------------
router.get("/investors", ...tenantUsers, async (req, res) => {
  // The firm and its RMs see everything; an agent sees their own client book; an investor only themselves.
  const own = req.user.user_role === ROLES.INVESTOR;
  const result = await pool.query(
    "SELECT * FROM investors WHERE tenant_id = $1 AND ($2::text IS NULL OR client_code = $2) AND ($3::int IS NULL OR agent_id = $3) ORDER BY created_at DESC",
    [req.user.tenant_id, own ? req.user.client_code || "" : null, req.user.user_role === ROLES.AGENT ? req.user.agent_id : null]
  );
  res.json({ investors: result.rows });
});

router.get("/orders", ...tenantUsers, async (req, res) => {
  const own = req.user.user_role === ROLES.INVESTOR;
  const result = await pool.query(
    "SELECT * FROM platform_orders WHERE tenant_id = $1 AND ($2::text IS NULL OR client_code = $2) AND ($3::int IS NULL OR agent_id = $3) ORDER BY created_at DESC LIMIT 100",
    [req.user.tenant_id, own ? req.user.client_code || "" : null, req.user.user_role === ROLES.AGENT ? req.user.agent_id : null]
  );
  res.json({ orders: result.rows });
});

// ---- Money movement: client ownership is checked before anything reaches NSE ---------
router.post("/payments/mandate", ...tenantUsers, requireClientAccess("client_code"), async (req, res) => {
  try {
    res.json(await gateway.registerMandate({ mandateData: req.body, tenantId: gatewayTenantId(req) }));
  } catch (err) {
    console.error("mandate failed:", err.message);
    res.status(502).json({ error: "Mandate registration failed" });
  }
});

router.post("/payments/pay", ...tenantUsers, requireClientAccess("client_code"), async (req, res) => {
  try {
    const { payment_mode, ...paymentData } = req.body;
    if (!["UPI", "NETBANKING", "MANDATE"].includes(payment_mode)) {
      return res.status(400).json({ error: "payment_mode must be UPI, NETBANKING or MANDATE" });
    }
    const ids = Array.isArray(paymentData.order_ids)
      ? paymentData.order_ids.map(String)
      : String(paymentData.order_ids || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!ids.length) return res.status(400).json({ error: "order_ids is required" });

    // Every order being paid must be one this client placed through this tenant.
    const owned = await pool.query(
      "SELECT nse_order_id FROM platform_orders WHERE tenant_id = $1 AND client_code = $2 AND nse_order_id = ANY($3::text[])",
      [req.user.tenant_id, req.body.client_code, ids]
    );
    if (owned.rowCount !== new Set(ids).size) {
      return res.status(403).json({ error: "One or more orders do not belong to this client" });
    }
    res.json(await gateway.initiatePayment({ paymentMode: payment_mode, paymentData, tenantId: gatewayTenantId(req) }));
  } catch (err) {
    console.error("payment failed:", err.message);
    res.status(502).json({ error: "Payment request failed" });
  }
});

router.post("/orders/normal", ...tenantUsers, requireClientAccess("client_code"), async (req, res) => {
  try {
    const order = stripServerOwned(req.body);
    const trxnType = String(order.trxn_type || "P").toUpperCase();
    if (!["P", "R"].includes(trxnType)) return res.status(400).json({ error: "trxn_type must be P or R" });
    if (!order.scheme_code) return res.status(400).json({ error: "scheme_code is required" });
    if (trxnType === "P" && !(Number(order.order_amount) > 0)) {
      return res.status(400).json({ error: "order_amount must be greater than zero" });
    }

    const data = await gateway.placeNormalOrder({ orderData: { ...order, trxn_type: trxnType }, tenantId: gatewayTenantId(req) });
    const tx = (data && data.data && data.data.transaction_details && data.data.transaction_details[0]) || {};
    const saved = await pool.query(
      "INSERT INTO platform_orders (tenant_id, client_code, order_category, scheme_code, trxn_type, amount, nse_order_id, status, agent_id) VALUES ($1, $2, 'NORMAL', $3, $4, $5, $6, $7, $8) RETURNING *",
      [req.user.tenant_id, order.client_code, order.scheme_code, trxnType, Number(order.order_amount || 0), tx.trxn_order_id || "", tx.trxn_status || "SUBMITTED", req.investor.agent_id]
    );
    await accrueForOrder({ tenantId: req.user.tenant_id, agentId: req.investor.agent_id, order: saved.rows[0] });
    res.json(data);
  } catch (err) {
    console.error("order failed:", err.message);
    res.status(502).json({ error: "Order could not be placed" });
  }
});

router.post("/orders/sip", ...tenantUsers, requireClientAccess("client_code"), async (req, res) => {
  try {
    const sip = stripServerOwned(req.body);
    if (!sip.sch_code) return res.status(400).json({ error: "sch_code is required" });
    if (!(Number(sip.installment_amount) > 0)) return res.status(400).json({ error: "installment_amount must be greater than zero" });

    const data = await gateway.registerSIP({ sipData: sip, tenantId: gatewayTenantId(req) });
    const reg = (data && data.data && data.data.reg_data && data.data.reg_data[0]) || {};
    const saved = await pool.query(
      "INSERT INTO platform_orders (tenant_id, client_code, order_category, scheme_code, trxn_type, amount, nse_order_id, status, agent_id) VALUES ($1, $2, 'SIP', $3, 'SIP', $4, $5, $6, $7) RETURNING *",
      [req.user.tenant_id, sip.client_code, sip.sch_code, Number(sip.installment_amount), reg.reg_id || "", reg.reg_status || "SUBMITTED", req.investor.agent_id]
    );
    await accrueForOrder({ tenantId: req.user.tenant_id, agentId: req.investor.agent_id, order: saved.rows[0] });
    res.json(data);
  } catch (err) {
    console.error("sip failed:", err.message);
    res.status(502).json({ error: "SIP could not be registered" });
  }
});

// NSE answers this report for the whole member code, so filter it down to this
// user's own clients before returning it.
router.post("/orders/nse-status", ...tenantUsers, async (req, res) => {
  try {
    const { from_date, to_date, trans_type = "ALL" } = req.body || {};
    const dateOk = (d) => /^\d{2}-\d{2}-\d{4}$/.test(String(d || ""));
    if (!dateOk(from_date) || !dateOk(to_date)) return res.status(400).json({ error: "Dates must be DD-MM-YYYY" });
    const data = await gateway.getOrderStatus({ fromDate: from_date, toDate: to_date, transType: String(trans_type).toUpperCase(), tenantId: gatewayTenantId(req) });
    res.json(filterByClientCodes(data, await visibleClientCodes(req.user)));
  } catch (err) {
    console.error("order status failed:", err.message);
    res.status(502).json({ error: "Order status unavailable" });
  }
});

module.exports = router;
