const express = require("express");
const bcrypt = require("bcryptjs");
const { pool } = require("../config/db");
const { requireAuth, requireRoles, requireTenant, ROLES } = require("../middleware/auth");
const { PAN_RE } = require("../services/access");

const router = express.Router();
const owner = [requireAuth, requireRoles(ROLES.PARTNER_ADMIN), requireTenant];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ARN_RE = /^ARN-\d{3,7}$/;
const EUIN_RE = /^E\d{6}$/;

// A sub-agent is added by the firm owner, with a login of their own. The agent is
// identified by PAN. ARN / EUIN are optional: when present they are passed to NSE on the
// agent's orders, otherwise the order carries the firm's own details.
router.post("/", ...owner, async (req, res) => {
  const b = req.body || {};
  const pan = String(b.pan || "").trim().toUpperCase();
  const email = String(b.email || "").trim().toLowerCase();
  if (!b.full_name || !String(b.full_name).trim()) return res.status(400).json({ error: "full_name is required" });
  if (!PAN_RE.test(pan)) return res.status(400).json({ error: "A valid PAN is required" });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "A valid email is required (it is the agent's login)" });
  if (!b.password || String(b.password).length < 10) return res.status(400).json({ error: "Password must be at least 10 characters" });
  if (b.arn && !ARN_RE.test(b.arn)) return res.status(400).json({ error: "ARN must look like ARN-123456" });
  if (b.euin && !EUIN_RE.test(b.euin)) return res.status(400).json({ error: "EUIN must look like E123456" });

  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    if (b.pay_script_id != null) {
      const s = await db.query("SELECT 1 FROM pay_scripts WHERE id = $1 AND tenant_id = $2 AND is_active", [b.pay_script_id, req.user.tenant_id]);
      if (!s.rows[0]) { await db.query("ROLLBACK"); return res.status(400).json({ error: "Unknown pay script" }); }
    }
    const hash = await bcrypt.hash(String(b.password), 10);
    const u = await db.query(
      "INSERT INTO users (tenant_id, full_name, email, mobile, password_hash, user_role) VALUES ($1,$2,$3,$4,$5,'AGENT') RETURNING id",
      [req.user.tenant_id, String(b.full_name).trim(), email, b.mobile || "", hash]
    );
    const idRow = await db.query("SELECT nextval(pg_get_serial_sequence('agents','id')) AS id");
    const id = Number(idRow.rows[0].id);
    const code = "AG" + String(id).padStart(4, "0");
    const a = await db.query(
      "INSERT INTO agents (id, tenant_id, user_id, full_name, pan, mobile, email, agent_code, arn, euin, pay_script_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *",
      [id, req.user.tenant_id, u.rows[0].id, String(b.full_name).trim(), pan, b.mobile || "", email, code, b.arn || null, b.euin || null, b.pay_script_id ?? null]
    );
    await db.query("COMMIT");
    res.status(201).json({ agent: a.rows[0] });
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") return res.status(409).json({ error: "That email or PAN is already registered" });
    console.error("create agent failed:", err.message);
    res.status(500).json({ error: "Could not create agent" });
  } finally {
    db.release();
  }
});

router.get("/", requireAuth, requireRoles(ROLES.PARTNER_ADMIN, ROLES.RM), requireTenant, async (req, res) => {
  const r = await pool.query(
    `SELECT a.id, a.agent_code, a.full_name, a.pan, a.mobile, a.email, a.arn, a.euin, a.status, a.pay_script_id, s.name AS pay_script,
            (SELECT COUNT(*) FROM investors i WHERE i.agent_id = a.id)::int AS clients,
            COALESCE((SELECT SUM(net_amount) FROM payout_ledger l WHERE l.agent_id = a.id AND l.status = 'ACCRUED'), 0) AS accrued_net,
            COALESCE((SELECT SUM(net_amount) FROM payout_ledger l WHERE l.agent_id = a.id AND l.status = 'SETTLED'), 0) AS settled_net
       FROM agents a LEFT JOIN pay_scripts s ON s.id = a.pay_script_id
      WHERE a.tenant_id = $1 ORDER BY a.id`,
    [req.user.tenant_id]
  );
  res.json({ agents: r.rows });
});

router.get("/me", requireAuth, requireRoles(ROLES.AGENT), async (req, res) => {
  const r = await pool.query(
    "SELECT a.id, a.agent_code, a.full_name, a.pan, a.arn, a.euin, a.status, s.name AS pay_script, s.tds_pct FROM agents a LEFT JOIN pay_scripts s ON s.id = a.pay_script_id WHERE a.id = $1",
    [req.user.agent_id]
  );
  res.json({ agent: r.rows[0] || null });
});

router.put("/:id", ...owner, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const b = req.body || {};
    if (!Number.isInteger(id)) return res.status(400).json({ error: "Invalid agent id" });
    if (b.status != null && !["ACTIVE", "SUSPENDED"].includes(b.status)) return res.status(400).json({ error: "status must be ACTIVE or SUSPENDED" });
    if (b.arn && !ARN_RE.test(b.arn)) return res.status(400).json({ error: "ARN must look like ARN-123456" });
    if (b.euin && !EUIN_RE.test(b.euin)) return res.status(400).json({ error: "EUIN must look like E123456" });
    if (b.pay_script_id != null) {
      const s = await pool.query("SELECT 1 FROM pay_scripts WHERE id = $1 AND tenant_id = $2 AND is_active", [b.pay_script_id, req.user.tenant_id]);
      if (!s.rows[0]) return res.status(400).json({ error: "Unknown pay script" });
    }
    const r = await pool.query(
      "UPDATE agents SET status=COALESCE($1,status), pay_script_id=CASE WHEN $2::boolean THEN $3 ELSE pay_script_id END, mobile=COALESCE($4,mobile), arn=CASE WHEN $5::boolean THEN $6 ELSE arn END, euin=CASE WHEN $7::boolean THEN $8 ELSE euin END " +
        "WHERE id=$9 AND tenant_id=$10 RETURNING *",
      [b.status ?? null, "pay_script_id" in b, b.pay_script_id ?? null, b.mobile ?? null, "arn" in b, b.arn || null, "euin" in b, b.euin || null, id, req.user.tenant_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: "Agent not found" });
    res.json({ agent: r.rows[0] });
  } catch (err) {
    console.error("update agent failed:", err.message);
    res.status(500).json({ error: "Could not update agent" });
  }
});

// Moves clients between agents (or back to the firm with to_agent_id = null). Past orders and
// the payouts already earned stay with the original agent; only future business follows the client.
router.post("/:id/reassign-clients", ...owner, async (req, res) => {
  try {
    const from = Number(req.params.id);
    const { to_agent_id = null, client_codes } = req.body || {};
    if (to_agent_id !== null) {
      const t = await pool.query("SELECT 1 FROM agents WHERE id = $1 AND tenant_id = $2 AND status = 'ACTIVE'", [to_agent_id, req.user.tenant_id]);
      if (!t.rows[0]) return res.status(400).json({ error: "Target agent not found or not active" });
    }
    const codes = Array.isArray(client_codes) ? client_codes.map(String) : null;
    const r = await pool.query(
      "UPDATE investors SET agent_id = $1 WHERE tenant_id = $2 AND agent_id = $3 AND ($4::text[] IS NULL OR client_code = ANY($4::text[]))",
      [to_agent_id, req.user.tenant_id, from, codes]
    );
    res.json({ moved: r.rowCount });
  } catch (err) {
    console.error("reassign failed:", err.message);
    res.status(500).json({ error: "Could not reassign clients" });
  }
});

module.exports = router;
