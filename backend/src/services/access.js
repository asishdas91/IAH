const { pool } = require("../config/db");

const CLIENT_CODE_RE = /^[A-Za-z0-9]{1,10}$/; // NSE client_code is VARCHAR(10)
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

// Everyone who works on clients inside a firm. AGENT is limited to their own client book.
const TENANT_STAFF = ["PARTNER_ADMIN", "RM", "AGENT"];

/**
 * Decides whether the signed-in user may act on a client (UCC).
 *  - PARTNER_ADMIN / RM: any investor that belongs to their own tenant.
 *  - AGENT: only investors in their own client book (investors.agent_id).
 *  - INVESTOR: only the client code bound to their own login.
 *  - SUPER_ADMIN: never; the platform owner does not transact for clients.
 * Returns { ok: true, investor } or { ok: false, status, error }.
 */
async function checkClientAccess(user, clientCode) {
  if (!clientCode || !CLIENT_CODE_RE.test(String(clientCode))) {
    return { ok: false, status: 400, error: "A valid client_code is required" };
  }
  if (!user.tenant_id) return { ok: false, status: 403, error: "No tenant context" };

  if (user.user_role === "INVESTOR") {
    if (!user.client_code || user.client_code !== clientCode) {
      return { ok: false, status: 403, error: "You can only act on your own account" };
    }
  } else if (!TENANT_STAFF.includes(user.user_role)) {
    return { ok: false, status: 403, error: "Insufficient permissions for this action" };
  }

  const r = await pool.query(
    "SELECT * FROM investors WHERE tenant_id = $1 AND client_code = $2",
    [user.tenant_id, clientCode]
  );
  if (!r.rows[0]) return { ok: false, status: 403, error: "Client not found in your account" };
  if (user.user_role === "AGENT" && r.rows[0].agent_id !== user.agent_id) {
    return { ok: false, status: 403, error: "That client is not in your client book" };
  }
  return { ok: true, investor: r.rows[0] };
}

/** Express middleware form: reads the client code from req.body[field]. */
function requireClientAccess(field = "client_code") {
  return async (req, res, next) => {
    try {
      const result = await checkClientAccess(req.user, (req.body || {})[field]);
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      req.investor = result.investor;
      next();
    } catch (err) {
      res.status(500).json({ error: "Access check failed" });
    }
  };
}

/** The set of client codes the user may see in NSE-wide reports. */
async function visibleClientCodes(user) {
  if (user.user_role === "INVESTOR") return new Set(user.client_code ? [user.client_code] : []);
  if (user.user_role === "AGENT") {
    const a = await pool.query("SELECT client_code FROM investors WHERE tenant_id = $1 AND agent_id = $2", [user.tenant_id, user.agent_id]);
    return new Set(a.rows.map((x) => x.client_code));
  }
  const r = await pool.query("SELECT client_code FROM investors WHERE tenant_id = $1", [user.tenant_id]);
  return new Set(r.rows.map((x) => x.client_code));
}

/**
 * NSE report endpoints answer for the whole member code, so every tenant's data
 * comes back together. Drop any record whose client_code is not in `allowed`.
 */
function filterByClientCodes(value, allowed) {
  if (Array.isArray(value)) {
    const looksLikeRecords = value.some((v) => v && typeof v === "object" && "client_code" in v);
    const kept = looksLikeRecords
      ? value.filter((v) => v && typeof v === "object" && allowed.has(String(v.client_code)))
      : value;
    return kept.map((v) => filterByClientCodes(v, allowed));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = filterByClientCodes(v, allowed);
    return out;
  }
  return value;
}

module.exports = {
  CLIENT_CODE_RE,
  PAN_RE,
  TENANT_STAFF,
  checkClientAccess,
  requireClientAccess,
  visibleClientCodes,
  filterByClientCodes,
};
