const { pool } = require("../config/db");

const SOURCES = ["ORDER", "TRAIL", "UPFRONT", "ADVISORY_FEE", "MANUAL", "ANY"];
const PRODUCTS = ["LUMPSUM", "SIP", "REDEMPTION", "ANY"];
const BASES = ["PCT_OF_ORDER", "PCT_OF_REVENUE", "FLAT"];

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const periodOf = (d = new Date()) => d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");

/** Checks a pay-script rule list. Returns an error string, or null when valid. */
function validateRules(rules) {
  if (!Array.isArray(rules) || rules.length === 0) return "A pay script needs at least one rule";
  if (rules.length > 50) return "A pay script can have at most 50 rules";
  for (const [i, r] of rules.entries()) {
    const at = "Rule " + (i + 1) + ": ";
    if (!SOURCES.includes(r.source_type || "ANY")) return at + "source_type must be one of " + SOURCES.join(", ");
    if (!PRODUCTS.includes(r.product || "ANY")) return at + "product must be one of " + PRODUCTS.join(", ");
    if (!BASES.includes(r.basis)) return at + "basis must be one of " + BASES.join(", ");
    const src = r.source_type || "ANY";
    if (r.basis === "PCT_OF_ORDER" && !["ORDER", "ANY"].includes(src)) return at + "PCT_OF_ORDER only applies to source_type ORDER";
    if (r.basis === "PCT_OF_REVENUE" && src === "ORDER") return at + "PCT_OF_REVENUE applies to TRAIL, UPFRONT, ADVISORY_FEE or MANUAL revenue, not ORDER";
    if (r.basis === "FLAT") {
      if (!(Number(r.flat_amount) >= 0)) return at + "FLAT needs flat_amount of zero or more";
    } else if (!(Number(r.rate) >= 0 && Number(r.rate) <= 100)) {
      return at + "rate must be between 0 and 100 (percent)";
    }
    if (r.cap_amount != null && r.cap_amount !== "" && !(Number(r.cap_amount) >= 0)) return at + "cap_amount must be zero or more";
    if (r.priority != null && !Number.isInteger(Number(r.priority))) return at + "priority must be a whole number";
  }
  return null;
}

/**
 * Picks the first rule (lowest priority number, then most specific) that fits the event.
 * event = { source_type, product, base_amount }
 */
function pickRule(rules, event) {
  const fits = rules.filter((r) =>
    (r.source_type === "ANY" || r.source_type === event.source_type) &&
    (r.product === "ANY" || r.product === event.product) &&
    // an order event is paid on the order amount; a revenue event on the revenue received
    (event.source_type === "ORDER" ? r.basis !== "PCT_OF_REVENUE" : r.basis !== "PCT_OF_ORDER")
  );
  const specificity = (r) => (r.source_type !== "ANY" ? 1 : 0) + (r.product !== "ANY" ? 1 : 0);
  fits.sort((a, b) => a.priority - b.priority || specificity(b) - specificity(a) || a.id - b.id);
  return fits[0] || null;
}

/** Works out gross, TDS and net for one event under one rule. */
function computeShare(rule, tdsPct, baseAmount) {
  const base = Number(baseAmount);
  let gross = rule.basis === "FLAT" ? Number(rule.flat_amount) * (base < 0 ? -1 : 1) : (base * Number(rule.rate)) / 100;
  if (rule.cap_amount != null && Number(rule.cap_amount) > 0 && Math.abs(gross) > Number(rule.cap_amount)) {
    gross = Math.sign(gross) * Number(rule.cap_amount);
  }
  gross = round2(gross);
  const tds = round2((gross * Number(tdsPct || 0)) / 100);
  return { gross, tds, net: round2(gross - tds) };
}

async function loadScriptForAgent(db, tenantId, agentId) {
  const a = await db.query(
    "SELECT a.id, a.status, s.id AS script_id, s.tds_pct, s.is_active FROM agents a LEFT JOIN pay_scripts s ON s.id = a.pay_script_id WHERE a.id = $1 AND a.tenant_id = $2",
    [agentId, tenantId]
  );
  const agent = a.rows[0];
  if (!agent || !agent.script_id || !agent.is_active) return null;
  const r = await db.query("SELECT * FROM pay_script_rules WHERE script_id = $1", [agent.script_id]);
  return { script_id: agent.script_id, tds_pct: agent.tds_pct, rules: r.rows };
}

/**
 * Records the agent's share of an order. Safe to call twice: the unique index on
 * order_id means a retry cannot pay the same order again. Never throws into the caller;
 * a payout problem must not break an order that NSE already accepted.
 */
async function accrueForOrder({ tenantId, agentId, order }) {
  try {
    if (!agentId) return null;
    const cfg = await loadScriptForAgent(pool, tenantId, agentId);
    if (!cfg) return null;
    const product = order.order_category === "SIP" ? "SIP" : order.trxn_type === "R" ? "REDEMPTION" : "LUMPSUM";
    const rule = pickRule(cfg.rules, { source_type: "ORDER", product, base_amount: order.amount });
    if (!rule) return null;
    const { gross, tds, net } = computeShare(rule, cfg.tds_pct, order.amount);
    if (gross === 0) return null;
    const r = await pool.query(
      "INSERT INTO payout_ledger (tenant_id, agent_id, script_id, rule_id, source_type, product, order_id, client_code, base_amount, basis, rate, flat_amount, gross_amount, tds_pct, tds_amount, net_amount, period, narration) " +
        "VALUES ($1,$2,$3,$4,'ORDER',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT DO NOTHING RETURNING *",
      [tenantId, agentId, cfg.script_id, rule.id, product, order.id, order.client_code, round2(order.amount), rule.basis, rule.rate, rule.flat_amount, gross, cfg.tds_pct, tds, net, periodOf(), "Order " + (order.nse_order_id || order.id)]
    );
    return r.rows[0] || null;
  } catch (err) {
    console.error("payout accrual failed for order " + (order && order.id) + ":", err.message);
    return null;
  }
}

/** Records the agent's share of revenue the firm received (trail, upfront, advisory fee, manual). */
async function accrueForRevenue(db, { tenantId, entry }) {
  const cfg = await loadScriptForAgent(db, tenantId, entry.agent_id);
  if (!cfg) return { skipped: "Agent has no active pay script" };
  const rule = pickRule(cfg.rules, { source_type: entry.source_type, product: entry.product, base_amount: entry.gross_amount });
  if (!rule) return { skipped: "No rule in the pay script matches this revenue" };
  const { gross, tds, net } = computeShare(rule, cfg.tds_pct, entry.gross_amount);
  const r = await db.query(
    "INSERT INTO payout_ledger (tenant_id, agent_id, script_id, rule_id, source_type, product, revenue_entry_id, client_code, base_amount, basis, rate, flat_amount, gross_amount, tds_pct, tds_amount, net_amount, period, narration) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *",
    [tenantId, entry.agent_id, cfg.script_id, rule.id, entry.source_type, entry.product, entry.id, entry.client_code, entry.gross_amount, rule.basis, rule.rate, rule.flat_amount, gross, cfg.tds_pct, tds, net, entry.period, entry.narration || entry.reference || ""]
  );
  return { line: r.rows[0] };
}

module.exports = { validateRules, pickRule, computeShare, accrueForOrder, accrueForRevenue, periodOf, round2, SOURCES, PRODUCTS, BASES };
