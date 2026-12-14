const jwt = require("jsonwebtoken");
const { pool } = require("../config/db");

const ROLES = Object.freeze({
  SUPER_ADMIN: "SUPER_ADMIN",
  PARTNER_ADMIN: "PARTNER_ADMIN",
  RM: "RM",
  AGENT: "AGENT",
  INVESTOR: "INVESTOR",
});

/**
 * Verifies the JWT, then reloads the user and tenant from the database on every
 * request. The database is the source of truth for role, tenant, client code and
 * active flags, so a stale or forged claim can never widen access, and a
 * deactivated user or tenant is locked out immediately.
 */
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Missing authentication token" });
  }

  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  try {
    const result = await pool.query(
      "SELECT u.*, t.tenant_code, t.license_role, t.is_active AS tenant_active, a.id AS agent_id, a.status AS agent_status " +
        "FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id LEFT JOIN agents a ON a.user_id = u.id WHERE u.id = $1",
      [claims.user_id]
    );
    const row = result.rows[0];
    if (!row || row.is_active === false) {
      return res.status(401).json({ error: "Account not found or disabled" });
    }
    if (row.user_role !== ROLES.SUPER_ADMIN) {
      if (!row.tenant_id || row.tenant_active === false) {
        return res.status(403).json({ error: "Your organisation is not active" });
      }
    }

    if (row.user_role === ROLES.AGENT && (!row.agent_id || row.agent_status !== "ACTIVE")) {
      return res.status(403).json({ error: "Your agent profile is not active" });
    }

    // Both camelCase and snake_case names are set so older route code keeps working.
    req.user = {
      id: row.id,
      user_id: row.id,
      userId: row.id,
      email: row.email,
      full_name: row.full_name,
      user_role: row.user_role,
      userRole: row.user_role,
      tenant_id: row.tenant_id,
      tenantId: row.tenant_id,
      tenant_code: row.tenant_code,
      tenantCode: row.tenant_code,
      license_role: row.license_role,
      client_code: row.client_code,
      clientCode: row.client_code,
      agent_id: row.agent_id || null,
    };
    next();
  } catch (err) {
    console.error("requireAuth lookup failed:", err.message);
    res.status(500).json({ error: "Authentication check failed" });
  }
}

function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.user_role)) {
      return res.status(403).json({ error: "Insufficient permissions for this action" });
    }
    next();
  };
}

/** For routes that act inside one tenant. A platform-level Super Admin has none. */
function requireTenant(req, res, next) {
  if (!req.user || !req.user.tenant_id) {
    return res.status(403).json({ error: "This action needs a tenant account" });
  }
  next();
}

module.exports = { requireAuth, requireRoles, requireTenant, ROLES };
