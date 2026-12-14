const express = require("express");
const { interpretKyc } = require("../services/kyc");
const router = express.Router();
const { pool } = require("../config/db");
const { requireAuth, requireRoles, requireTenant, ROLES } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rateLimit");
const { PAN_RE, CLIENT_CODE_RE } = require("../services/access");
const NSEGatewayClient = require("../services/nseGatewayClient");

const gateway = new NSEGatewayClient({ baseUrl: process.env.NSE_GATEWAY_URL || "http://127.0.0.1:8001", gatewaySecret: process.env.NSE_GATEWAY_SECRET });
const PRO_PLANS = new Set(["RESEARCH_PRO", "PARTNER_PRO", "ENTERPRISE"]);

async function getTenantAndPlan(user) {
  const tid = user.tenant_id;
  const uid = user.id;
  // Platform-level Super Admin has no tenant: show the house branding with full access.
  if (!tid) {
    const platform = { id: null, tenant_code: "PLATFORM", firm_name: "InvestAwareHub", license_role: null, arn_ria_code: null, brand_name: "InvestAwareHub", logo_url: "", primary_color: "#0F172A", accent_color: "#059669", custom_domain: "", plan_tier: "ENTERPRISE", amc_valid_until: null, kyc_credits: 0, aa_credits: 0 };
    return { tenant: platform, userSub: null, effectivePlan: "ENTERPRISE", isPro: true };
  }
  const tRes = await pool.query("SELECT id, tenant_code, firm_name, license_role, arn_ria_code, brand_name, logo_url, primary_color, accent_color, custom_domain, plan_tier, amc_valid_until, kyc_credits, aa_credits FROM tenants WHERE id = $1", [tid]);
  const tenant = tRes.rows[0];
  if (!tenant) throw new Error("Tenant not found");
  const sRes = await pool.query("SELECT plan_code, status, valid_until FROM user_subscriptions WHERE user_id = $1 ORDER BY id DESC LIMIT 1", [uid]);
  const userSub = sRes.rows[0];
  const effectivePlan = (userSub && userSub.status === "ACTIVE" && PRO_PLANS.has(userSub.plan_code)) ? userSub.plan_code : (tenant.plan_tier || "STARTER");
  return { tenant, userSub, effectivePlan, isPro: PRO_PLANS.has(effectivePlan) };
}

router.get("/tenant-config", requireAuth, async (req, res) => {
  try {
    const info = await getTenantAndPlan(req.user);
    // Staff see every saved portfolio in their tenant; an investor sees only their own.
    let portfolios = [];
    if (info.tenant.id) {
      const own = req.user.user_role === ROLES.INVESTOR || req.user.user_role === ROLES.AGENT;
      const pRes = await pool.query(
        "SELECT id, client_pan, client_name, source_type, holdings_json, updated_at FROM external_portfolios WHERE tenant_id = $1 AND ($2::int IS NULL OR user_id = $2) ORDER BY updated_at DESC LIMIT 20",
        [info.tenant.id, own ? req.user.id : null]
      );
      portfolios = pRes.rows;
    }
    res.json({ ...info, user_role: req.user.user_role, client_code: req.user.client_code || null, saved_portfolios: portfolios });
  } catch (err) { console.error(err.message); res.status(500).json({ error: "Could not load configuration" }); }
});

router.put("/tenant-branding", requireAuth, requireRoles(ROLES.PARTNER_ADMIN, ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const { brand_name, logo_url, primary_color, accent_color, custom_domain, tenant_id } = req.body || {};
    // A partner edits their own tenant. The Super Admin names the tenant explicitly.
    const targetId = req.user.user_role === ROLES.SUPER_ADMIN ? Number(tenant_id) : req.user.tenant_id;
    if (!Number.isInteger(targetId)) return res.status(400).json({ error: "tenant_id is required" });

    const hex = /^#[0-9a-fA-F]{6}$/;
    if (brand_name != null && (!String(brand_name).trim() || String(brand_name).length > 120)) return res.status(400).json({ error: "brand_name must be 1-120 characters" });
    if (primary_color != null && !hex.test(primary_color)) return res.status(400).json({ error: "primary_color must be a hex colour like #0F172A" });
    if (accent_color != null && !hex.test(accent_color)) return res.status(400).json({ error: "accent_color must be a hex colour like #059669" });
    if (logo_url != null && logo_url !== "" && !/^https:\/\/[^\s"'<>]+$/i.test(logo_url)) return res.status(400).json({ error: "logo_url must be an https:// address" });
    if (custom_domain != null && custom_domain !== "" && !/^(?=.{4,150}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(custom_domain)) return res.status(400).json({ error: "custom_domain must be a plain hostname" });

    const upd = await pool.query(
      "UPDATE tenants SET brand_name=COALESCE($1,brand_name), logo_url=COALESCE($2,logo_url), primary_color=COALESCE($3,primary_color), accent_color=COALESCE($4,accent_color), custom_domain=COALESCE($5,custom_domain) WHERE id=$6 " +
        "RETURNING id, tenant_code, brand_name, logo_url, primary_color, accent_color, custom_domain",
      [brand_name ?? null, logo_url ?? null, primary_color ?? null, accent_color ?? null, custom_domain ?? null, targetId]
    );
    if (!upd.rows[0]) return res.status(404).json({ error: "Tenant not found" });
    res.json({ status: "updated", tenant: upd.rows[0] });
  } catch (err) { console.error(err.message); res.status(500).json({ error: "Could not save branding" }); }
});

// Plans and credits are granted by the platform owner until a payment gateway
// (Razorpay / Cashfree) is wired in. Letting any signed-in user call this was a free upgrade.
router.post("/subscription/upgrade", requireAuth, requireRoles(ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const { tenant_id, plan_code, add_kyc_credits = 0, add_aa_credits = 0 } = req.body || {};
    const plans = ["STARTER", "RESEARCH_PRO", "PARTNER_PRO", "ENTERPRISE"];
    if (!Number.isInteger(Number(tenant_id))) return res.status(400).json({ error: "tenant_id is required" });
    if (!plans.includes(plan_code)) return res.status(400).json({ error: "plan_code must be one of " + plans.join(", ") });
    const kyc = Number(add_kyc_credits), aa = Number(add_aa_credits);
    if (!Number.isInteger(kyc) || !Number.isInteger(aa) || kyc < -100000 || aa < -100000 || kyc > 100000 || aa > 100000) {
      return res.status(400).json({ error: "Credit amounts must be whole numbers between -100000 and 100000" });
    }
    const upd = await pool.query(
      "UPDATE tenants SET plan_tier=$1, kyc_credits=GREATEST(COALESCE(kyc_credits,0)+$2,0), aa_credits=GREATEST(COALESCE(aa_credits,0)+$3,0) WHERE id=$4 RETURNING id, tenant_code, plan_tier, kyc_credits, aa_credits",
      [plan_code, kyc, aa, Number(tenant_id)]
    );
    if (!upd.rows[0]) return res.status(404).json({ error: "Tenant not found" });
    res.json({ status: "updated", tenant: upd.rows[0] });
  } catch (err) { console.error(err.message); res.status(500).json({ error: "Could not update plan" }); }
});

router.post("/research/analyze", requireAuth, async (req, res) => {
  try {
    const info = await getTenantAndPlan(req.user);
    if (!info.isPro) return res.status(402).json({ error: "Portfolio Research & Overlap Lab requires Research Pro.", upgrade_required: true });
    const { holdings = [], benchmark = "NIFTY_50_TRI", horizon = "3Y" } = req.body;
    const analysis = await gateway._request("/v1/research/analyze-portfolio", "POST", { holdings, benchmark, horizon });
    res.json(analysis);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post("/research/parse-cas", requireAuth, async (req, res) => {
  try {
    const info = await getTenantAndPlan(req.user);
    if (!info.isPro) return res.status(402).json({ error: "CAS PDF Import requires Research Pro.", upgrade_required: true });
    res.json(await gateway._request("/v1/research/parse-cas", "POST", req.body));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post("/research/upload-amc-file", requireAuth, requireRoles(ROLES.SUPER_ADMIN), async (req, res) => {
  try { res.json(await gateway._request("/v1/research/upload-amc-file", "POST", req.body)); }
  catch (err) { console.error(err.message); res.status(502).json({ error: "Upload failed" }); }
});

router.post("/research/sync-market-data", requireAuth, requireRoles(ROLES.SUPER_ADMIN), async (req, res) => {
  try { res.json(await gateway._request("/v1/research/sync-market-data", "POST", {})); }
  catch (err) { console.error(err.message); res.status(502).json({ error: "Sync failed" }); }
});

router.post("/kyc/smart-check", requireAuth, requireRoles(ROLES.PARTNER_ADMIN, ROLES.RM, ROLES.AGENT, ROLES.INVESTOR), requireTenant, rateLimit({ windowMs: 60 * 60 * 1000, max: 30, key: (r) => "smart-kyc:" + r.user.id }), async (req, res) => {
  try {
    const pan_no = String((req.body || {}).pan_no || "").trim().toUpperCase();
    if (!PAN_RE.test(pan_no)) return res.status(400).json({ error: "A valid PAN is required" });
    const k = interpretKyc(await gateway.checkKYC({ panNo: pan_no, tenantId: req.user.tenant_code === "HOUSE_PROD" ? null : req.user.tenant_code }));
    res.json({ pan_no, kra_verified: k.state === "VERIFIED", ...k });
  } catch (err) { console.error("smart-check failed:", err.message); res.status(502).json({ error: "KYC check unavailable" }); }
});

router.get("/portfolios", requireAuth, requireTenant, async (req, res) => {
  try {
    const own = req.user.user_role === ROLES.INVESTOR || req.user.user_role === ROLES.AGENT;
    const r = await pool.query(
      "SELECT id, client_pan, client_name, source_type, holdings_json, updated_at FROM external_portfolios WHERE tenant_id=$1 AND ($2::int IS NULL OR user_id=$2) ORDER BY updated_at DESC LIMIT 50",
      [req.user.tenant_id, own ? req.user.id : null]
    );
    res.json({ portfolios: r.rows });
  } catch (err) { console.error(err.message); res.status(500).json({ error: "Could not load portfolios" }); }
});

router.post("/portfolios/save", requireAuth, requireTenant, async (req, res) => {
  try {
    const { client_pan = "", client_name = "Sample Client", source_type = "MANUAL", holdings = [] } = req.body || {};
    const pan = String(client_pan).toUpperCase();
    if (!PAN_RE.test(pan)) return res.status(400).json({ error: "A valid client_pan is required" });
    if (!Array.isArray(holdings)) return res.status(400).json({ error: "holdings must be a list" });

    // An investor can only replace their own saved portfolio; staff replace within their tenant.
    const own = req.user.user_role === ROLES.INVESTOR || req.user.user_role === ROLES.AGENT;
    await pool.query(
      "DELETE FROM external_portfolios WHERE tenant_id=$1 AND client_pan=$2 AND ($3::int IS NULL OR user_id=$3)",
      [req.user.tenant_id, pan, own ? req.user.id : null]
    );
    const ins = await pool.query(
      "INSERT INTO external_portfolios (tenant_id, user_id, client_pan, client_name, source_type, holdings_json, updated_at) VALUES ($1,$2,$3,$4,$5,$6,NOW()) RETURNING *",
      [req.user.tenant_id, req.user.id, pan, String(client_name).slice(0, 150), String(source_type).slice(0, 30), JSON.stringify(holdings)]
    );
    res.json({ status: "saved", portfolio: ins.rows[0] });
  } catch (err) { console.error(err.message); res.status(500).json({ error: "Could not save portfolio" }); }
});

router.get("/admin/overview", requireAuth, requireRoles(ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const [tenants, users, orders, tickets] = await Promise.all([
      pool.query("SELECT id, tenant_code, firm_name, brand_name, license_role, arn_ria_code, plan_tier, kyc_credits, aa_credits, amc_valid_until FROM tenants ORDER BY id DESC"),
      pool.query("SELECT id, email, full_name, user_role, created_at FROM users ORDER BY id DESC LIMIT 50"),
      pool.query("SELECT COUNT(*)::int AS count, COALESCE(SUM(amount),0)::numeric AS volume FROM platform_orders"),
      pool.query("SELECT * FROM support_tickets ORDER BY id DESC LIMIT 30")
    ]);
    res.json({ tenants: tenants.rows, users: users.rows, order_stats: orders.rows[0], tickets: tickets.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get("/partner/crm", requireAuth, requireRoles(ROLES.PARTNER_ADMIN, ROLES.RM), requireTenant, async (req, res) => {
  try {
    const info = await getTenantAndPlan(req.user);
    const [leads, inv, ord] = await Promise.all([
      pool.query("SELECT * FROM crm_leads WHERE tenant_id=$1 ORDER BY id DESC", [info.tenant.id]),
      pool.query("SELECT * FROM investor_onboarding_progress WHERE tenant_id=$1 ORDER BY updated_at DESC", [info.tenant.id]),
      pool.query("SELECT * FROM platform_orders WHERE tenant_id=$1 ORDER BY id DESC LIMIT 30", [info.tenant.id])
    ]);
    res.json({ leads: leads.rows, onboarding: inv.rows, orders: ord.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post("/partner/leads", requireAuth, requireRoles(ROLES.PARTNER_ADMIN, ROLES.RM), requireTenant, async (req, res) => {
  try {
    const info = await getTenantAndPlan(req.user);
    const { full_name, mobile, pan = "", stage = "NEW", expected_sip = 5000, notes = "" } = req.body;
    const r = await pool.query("INSERT INTO crm_leads (tenant_id, full_name, mobile, pan, stage, expected_sip, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *", [info.tenant.id, full_name, mobile, pan.toUpperCase(), stage, expected_sip, notes]);
    res.json(r.rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post("/onboarding/progress", requireAuth, requireRoles(ROLES.PARTNER_ADMIN, ROLES.RM, ROLES.AGENT, ROLES.INVESTOR), requireTenant, async (req, res) => {
  try {
    const { client_code, full_name = "", pan = "", kyc_verified = false, bank_verified = false, ucc_created = false, fatca_uploaded = false, mandate_id = "" } = req.body || {};
    if (!CLIENT_CODE_RE.test(String(client_code || ""))) return res.status(400).json({ error: "A valid client_code is required" });
    if (req.user.user_role === ROLES.INVESTOR && req.user.client_code && req.user.client_code !== client_code) {
      return res.status(403).json({ error: "You can only update your own onboarding" });
    }
    // An agent may only record progress for clients they started or already own.
    if (req.user.user_role === ROLES.AGENT) {
      const mine = await pool.query(
        "SELECT 1 FROM client_code_reservations WHERE client_code=$1 AND tenant_id=$2 AND agent_id=$3 UNION SELECT 1 FROM investors WHERE client_code=$1 AND tenant_id=$2 AND agent_id=$3",
        [client_code, req.user.tenant_id, req.user.agent_id]
      );
      if (!mine.rows[0]) return res.status(403).json({ error: "That client is not in your client book" });
    }
    // client_code is unique across tenants, so the update is limited to this tenant's own row.
    const r = await pool.query(
      "INSERT INTO investor_onboarding_progress (tenant_id, client_code, full_name, pan, kyc_verified, bank_verified, ucc_created, fatca_uploaded, mandate_id, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()) " +
        "ON CONFLICT (client_code) DO UPDATE SET kyc_verified=investor_onboarding_progress.kyc_verified OR EXCLUDED.kyc_verified, bank_verified=investor_onboarding_progress.bank_verified OR EXCLUDED.bank_verified, ucc_created=investor_onboarding_progress.ucc_created OR EXCLUDED.ucc_created, fatca_uploaded=investor_onboarding_progress.fatca_uploaded OR EXCLUDED.fatca_uploaded, mandate_id=COALESCE(NULLIF(EXCLUDED.mandate_id,''), investor_onboarding_progress.mandate_id), updated_at=NOW() " +
        "WHERE investor_onboarding_progress.tenant_id = EXCLUDED.tenant_id RETURNING *",
      [req.user.tenant_id, client_code, String(full_name).slice(0, 120), String(pan).toUpperCase().slice(0, 15), !!kyc_verified, !!bank_verified, !!ucc_created, !!fatca_uploaded, String(mandate_id).slice(0, 60)]
    );
    if (!r.rows[0]) return res.status(409).json({ error: "That client code belongs to another account" });
    res.json(r.rows[0]);
  } catch (err) { console.error(err.message); res.status(500).json({ error: "Could not save progress" }); }
});

module.exports = router;
