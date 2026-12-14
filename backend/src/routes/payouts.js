const express = require("express");
const { pool } = require("../config/db");
const { requireAuth, requireRoles, requireTenant, ROLES } = require("../middleware/auth");
const { validateRules, accrueForRevenue, periodOf, round2, SOURCES } = require("../services/payout");

const router = express.Router();
const owner = [requireAuth, requireRoles(ROLES.PARTNER_ADMIN), requireTenant];
const ownerOrAgent = [requireAuth, requireRoles(ROLES.PARTNER_ADMIN, ROLES.AGENT), requireTenant];
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const normaliseRules = (rules) =>
  rules.map((r, i) => ({
    priority: Number.isInteger(Number(r.priority)) ? Number(r.priority) : (i + 1) * 10,
    source_type: r.source_type || "ANY",
    product: r.product || "ANY",
    basis: r.basis,
    rate: r.basis === "FLAT" ? null : Number(r.rate),
    flat_amount: r.basis === "FLAT" ? Number(r.flat_amount) : null,
    cap_amount: r.cap_amount === "" || r.cap_amount == null ? null : Number(r.cap_amount),
  }));

async function writeRules(db, scriptId, rules) {
  await db.query("DELETE FROM pay_script_rules WHERE script_id = $1", [scriptId]);
  for (const r of normaliseRules(rules)) {
    await db.query(
      "INSERT INTO pay_script_rules (script_id, priority, source_type, product, basis, rate, flat_amount, cap_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [scriptId, r.priority, r.source_type, r.product, r.basis, r.rate, r.flat_amount, r.cap_amount]
    );
  }
}

// ---- Pay-script templates (what each agent earns) ------------------------------------------
router.get("/scripts", ...owner, async (req, res) => {
  const s = await pool.query("SELECT * FROM pay_scripts WHERE tenant_id = $1 ORDER BY id", [req.user.tenant_id]);
  const r = await pool.query("SELECT r.* FROM pay_script_rules r JOIN pay_scripts s ON s.id = r.script_id WHERE s.tenant_id = $1 ORDER BY r.priority, r.id", [req.user.tenant_id]);
  res.json({ scripts: s.rows.map((x) => ({ ...x, rules: r.rows.filter((y) => y.script_id === x.id) })) });
});

router.post("/scripts", ...owner, async (req, res) => {
  const { name, description = "", tds_pct = 0, rules } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: "name is required" });
  if (!(Number(tds_pct) >= 0 && Number(tds_pct) <= 100)) return res.status(400).json({ error: "tds_pct must be between 0 and 100" });
  const problem = validateRules(rules);
  if (problem) return res.status(400).json({ error: problem });
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const s = await db.query("INSERT INTO pay_scripts (tenant_id, name, description, tds_pct) VALUES ($1,$2,$3,$4) RETURNING *", [req.user.tenant_id, String(name).trim(), String(description).slice(0, 500), Number(tds_pct)]);
    await writeRules(db, s.rows[0].id, rules);
    await db.query("COMMIT");
    res.status(201).json({ script: s.rows[0] });
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") return res.status(409).json({ error: "A pay script with that name already exists" });
    console.error("create script failed:", err.message);
    res.status(500).json({ error: "Could not create pay script" });
  } finally { db.release(); }
});

// Editing a script changes future earnings only. Every ledger line keeps the rate it was earned at.
router.put("/scripts/:id", ...owner, async (req, res) => {
  const id = Number(req.params.id);
  const { name, description, tds_pct, rules, is_active } = req.body || {};
  if (!Number.isInteger(id)) return res.status(400).json({ error: "Invalid script id" });
  if (tds_pct != null && !(Number(tds_pct) >= 0 && Number(tds_pct) <= 100)) return res.status(400).json({ error: "tds_pct must be between 0 and 100" });
  if (rules != null) { const p = validateRules(rules); if (p) return res.status(400).json({ error: p }); }
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const s = await db.query(
      "UPDATE pay_scripts SET name=COALESCE($1,name), description=COALESCE($2,description), tds_pct=COALESCE($3,tds_pct), is_active=COALESCE($4,is_active) WHERE id=$5 AND tenant_id=$6 RETURNING *",
      [name ?? null, description ?? null, tds_pct ?? null, is_active ?? null, id, req.user.tenant_id]
    );
    if (!s.rows[0]) { await db.query("ROLLBACK"); return res.status(404).json({ error: "Pay script not found" }); }
    if (rules != null) await writeRules(db, id, rules);
    await db.query("COMMIT");
    res.json({ script: s.rows[0] });
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") return res.status(409).json({ error: "A pay script with that name already exists" });
    console.error("update script failed:", err.message);
    res.status(500).json({ error: "Could not update pay script" });
  } finally { db.release(); }
});

// ---- Revenue the firm received (trail, upfront, advisory fee) -> the agent's share --------------
router.post("/revenue", ...owner, async (req, res) => {
  const b = req.body || {};
  const source = b.source_type;
  const amount = Number(b.gross_amount);
  const period = b.period || periodOf();
  if (!SOURCES.filter((x) => !["ORDER", "ANY"].includes(x)).includes(source)) return res.status(400).json({ error: "source_type must be TRAIL, UPFRONT, ADVISORY_FEE or MANUAL" });
  if (!Number.isFinite(amount) || amount === 0) return res.status(400).json({ error: "gross_amount must be a non-zero number (use a negative amount to reverse)" });
  if (!PERIOD_RE.test(period)) return res.status(400).json({ error: "period must look like 2026-12" });
  const reference = String(b.reference || "").slice(0, 100);

  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const inv = await db.query("SELECT client_code, agent_id FROM investors WHERE tenant_id = $1 AND client_code = $2", [req.user.tenant_id, String(b.client_code || "")]);
    if (!inv.rows[0]) { await db.query("ROLLBACK"); return res.status(404).json({ error: "Client not found" }); }
    if (!inv.rows[0].agent_id) { await db.query("ROLLBACK"); return res.status(422).json({ error: "This client belongs to the firm, not an agent, so there is no agent share" }); }
    if (reference) {
      const dup = await db.query("SELECT 1 FROM revenue_entries WHERE tenant_id=$1 AND client_code=$2 AND source_type=$3 AND period=$4 AND reference=$5 AND gross_amount > 0 AND $6::numeric > 0", [req.user.tenant_id, b.client_code, source, period, reference, amount]);
      if (dup.rows[0]) { await db.query("ROLLBACK"); return res.status(409).json({ error: "This revenue was already recorded (same client, source, period and reference)" }); }
    }
    const e = await db.query(
      "INSERT INTO revenue_entries (tenant_id, client_code, agent_id, source_type, product, gross_amount, period, reference, narration, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
      [req.user.tenant_id, b.client_code, inv.rows[0].agent_id, source, b.product || "ANY", round2(amount), period, reference, String(b.narration || "").slice(0, 200), req.user.id]
    );
    const out = await accrueForRevenue(db, { tenantId: req.user.tenant_id, entry: e.rows[0] });
    if (out.skipped) { await db.query("ROLLBACK"); return res.status(422).json({ error: out.skipped + ". Nothing was recorded." }); }
    await db.query("COMMIT");
    res.status(201).json({ revenue: e.rows[0], payout_line: out.line });
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    console.error("revenue entry failed:", err.message);
    res.status(500).json({ error: "Could not record revenue" });
  } finally { db.release(); }
});

// ---- Statements: what each agent has earned, and what to transfer ---------------------------------
function csvCell(v) { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }

router.get("/statement", ...ownerOrAgent, async (req, res) => {
  try {
    const isAgent = req.user.user_role === ROLES.AGENT;
    const agentId = isAgent ? req.user.agent_id : req.query.agent_id ? Number(req.query.agent_id) : null;
    const { from, to, status } = req.query;
    if (from && !PERIOD_RE.test(from)) return res.status(400).json({ error: "from must look like 2026-01" });
    if (to && !PERIOD_RE.test(to)) return res.status(400).json({ error: "to must look like 2026-12" });
    if (status && !["ACCRUED", "SETTLED"].includes(status)) return res.status(400).json({ error: "status must be ACCRUED or SETTLED" });

    const r = await pool.query(
      `SELECT l.id, l.period, l.created_at, l.agent_id, a.agent_code, a.full_name AS agent_name, l.client_code, l.source_type, l.product,
              l.base_amount, l.basis, l.rate, l.flat_amount, l.gross_amount, l.tds_pct, l.tds_amount, l.net_amount, l.status, l.settlement_id, l.narration
         FROM payout_ledger l JOIN agents a ON a.id = l.agent_id
        WHERE l.tenant_id = $1 AND ($2::int IS NULL OR l.agent_id = $2) AND ($3::text IS NULL OR l.period >= $3)
          AND ($4::text IS NULL OR l.period <= $4) AND ($5::text IS NULL OR l.status = $5)
        ORDER BY l.period, l.id`,
      [req.user.tenant_id, agentId, from || null, to || null, status || null]
    );
    const sum = (k) => round2(r.rows.reduce((t, x) => t + Number(x[k]), 0));
    const totals = { lines: r.rows.length, gross: sum("gross_amount"), tds: sum("tds_amount"), net: sum("net_amount") };

    if (req.query.format === "csv") {
      const head = ["Date", "Period", "Agent code", "Agent", "Client", "Source", "Product", "Base amount", "Rate %", "Flat", "Gross", "TDS %", "TDS", "Net payable", "Status", "Narration"];
      const lines = r.rows.map((x) => [x.created_at.toISOString().slice(0, 10), x.period, x.agent_code, x.agent_name, x.client_code, x.source_type, x.product, x.base_amount, x.rate ?? "", x.flat_amount ?? "", x.gross_amount, x.tds_pct, x.tds_amount, x.net_amount, x.status, x.narration].map(csvCell).join(","));
      lines.push(["", "", "", "", "", "", "", "", "", "TOTAL", totals.gross, "", totals.tds, totals.net, "", ""].map(csvCell).join(","));
      res.set("Content-Type", "text/csv; charset=utf-8").set("Content-Disposition", 'attachment; filename="payout-statement.csv"');
      return res.send([head.map(csvCell).join(","), ...lines].join("\n"));
    }
    res.json({ totals, lines: r.rows });
  } catch (err) {
    console.error("statement failed:", err.message);
    res.status(500).json({ error: "Could not load statement" });
  }
});

// One row per agent: how much is waiting to be paid and how much has been paid.
router.get("/summary", ...owner, async (req, res) => {
  const r = await pool.query(
    `SELECT a.id AS agent_id, a.agent_code, a.full_name,
            COALESCE(SUM(l.gross_amount) FILTER (WHERE l.status='ACCRUED'),0) AS due_gross,
            COALESCE(SUM(l.tds_amount)   FILTER (WHERE l.status='ACCRUED'),0) AS due_tds,
            COALESCE(SUM(l.net_amount)   FILTER (WHERE l.status='ACCRUED'),0) AS due_net,
            COALESCE(SUM(l.net_amount)   FILTER (WHERE l.status='SETTLED'),0) AS paid_net
       FROM agents a LEFT JOIN payout_ledger l ON l.agent_id = a.id
      WHERE a.tenant_id = $1 GROUP BY a.id ORDER BY a.id`,
    [req.user.tenant_id]
  );
  res.json({ agents: r.rows });
});

// Marks an agent's accrued lines as paid and records the bank reference. All or nothing.
router.post("/settle", ...owner, async (req, res) => {
  const { agent_id, paid_on, reference, up_to_period } = req.body || {};
  if (!Number.isInteger(Number(agent_id))) return res.status(400).json({ error: "agent_id is required" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(paid_on || ""))) return res.status(400).json({ error: "paid_on must look like 2026-12-31" });
  if (!reference || !String(reference).trim()) return res.status(400).json({ error: "reference (bank transfer / UTR) is required" });
  if (up_to_period && !PERIOD_RE.test(up_to_period)) return res.status(400).json({ error: "up_to_period must look like 2026-12" });

  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const lines = await db.query(
      "SELECT * FROM payout_ledger WHERE tenant_id=$1 AND agent_id=$2 AND status='ACCRUED' AND ($3::text IS NULL OR period <= $3) FOR UPDATE",
      [req.user.tenant_id, Number(agent_id), up_to_period || null]
    );
    if (!lines.rows.length) { await db.query("ROLLBACK"); return res.status(422).json({ error: "Nothing is due for this agent" }); }
    const total = (k) => round2(lines.rows.reduce((t, x) => t + Number(x[k]), 0));
    const t = { gross: total("gross_amount"), tds: total("tds_amount"), net: total("net_amount") };
    if (t.net <= 0) { await db.query("ROLLBACK"); return res.status(422).json({ error: "The amount due is zero or negative, so there is nothing to transfer yet" }); }
    const s = await db.query(
      "INSERT INTO payout_settlements (tenant_id, agent_id, total_gross, total_tds, total_net, paid_on, reference, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [req.user.tenant_id, Number(agent_id), t.gross, t.tds, t.net, paid_on, String(reference).trim().slice(0, 100), req.user.id]
    );
    await db.query("UPDATE payout_ledger SET status='SETTLED', settlement_id=$1 WHERE id = ANY($2::int[])", [s.rows[0].id, lines.rows.map((x) => x.id)]);
    await db.query("COMMIT");
    res.status(201).json({ settlement: s.rows[0], lines_settled: lines.rows.length });
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    console.error("settle failed:", err.message);
    res.status(500).json({ error: "Could not settle payouts" });
  } finally { db.release(); }
});

router.get("/settlements", ...ownerOrAgent, async (req, res) => {
  const isAgent = req.user.user_role === ROLES.AGENT;
  const agentId = isAgent ? req.user.agent_id : req.query.agent_id ? Number(req.query.agent_id) : null;
  const r = await pool.query(
    "SELECT s.*, a.agent_code, a.full_name AS agent_name FROM payout_settlements s JOIN agents a ON a.id = s.agent_id WHERE s.tenant_id = $1 AND ($2::int IS NULL OR s.agent_id = $2) ORDER BY s.id DESC LIMIT 200",
    [req.user.tenant_id, agentId]
  );
  res.json({ settlements: r.rows });
});

module.exports = router;
