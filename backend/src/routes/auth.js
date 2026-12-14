const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { pool } = require("../config/db");
const { requireAuth, requireRoles, ROLES } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rateLimit");

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 10;

function signToken(user, tenant) {
  return jwt.sign(
    {
      user_id: user.id,
      email: user.email,
      user_role: user.user_role,
      tenant_id: tenant ? tenant.id : null,
      tenant_code: tenant ? tenant.tenant_code : null,
      license_role: tenant ? tenant.license_role : null,
    },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "7d" }
  );
}

function validateNewUser({ full_name, email, password }) {
  if (!full_name || !String(full_name).trim()) return "full_name is required";
  if (!email || !EMAIL_RE.test(String(email).trim())) return "A valid email is required";
  if (!password || String(password).length < MIN_PASSWORD) {
    return "Password must be at least " + MIN_PASSWORD + " characters";
  }
  return null;
}

async function createUser({ tenantId, full_name, email, mobile, password, role }) {
  const hash = await bcrypt.hash(String(password), 10);
  const r = await pool.query(
    "INSERT INTO users (tenant_id, full_name, email, mobile, password_hash, user_role) VALUES ($1,$2,$3,$4,$5,$6) " +
      "RETURNING id, full_name, email, user_role, tenant_id",
    [tenantId, String(full_name).trim(), String(email).toLowerCase().trim(), mobile || "", hash, role]
  );
  return r.rows[0];
}

// Public self-registration. This can only ever create an INVESTOR; the role in the
// request body is ignored. Staff accounts are created through POST /users below,
// and the first Super Admin through scripts/create_super_admin.js.
router.post(
  "/register",
  rateLimit({ windowMs: 60 * 60 * 1000, max: 20, message: "Too many sign-ups from this address. Try again later." }),
  async (req, res) => {
    try {
      const { full_name, email, mobile, password, tenant_code = "HOUSE_PROD" } = req.body || {};
      const problem = validateNewUser({ full_name, email, password });
      if (problem) return res.status(400).json({ error: problem });

      const t = await pool.query(
        "SELECT id, tenant_code, license_role FROM tenants WHERE tenant_code = $1 AND is_active = TRUE",
        [String(tenant_code)]
      );
      if (!t.rows[0]) return res.status(404).json({ error: "Unknown organisation" });
      const tenant = t.rows[0];

      const user = await createUser({
        tenantId: tenant.id, full_name, email, mobile, password, role: ROLES.INVESTOR,
      });
      res.status(201).json({ token: signToken(user, tenant), user, tenant });
    } catch (err) {
      if (err.code === "23505") return res.status(409).json({ error: "Email already registered" });
      console.error("register failed:", err.message);
      res.status(500).json({ error: "Registration failed" });
    }
  }
);

// Staff creation, by invitation only.
//  - SUPER_ADMIN may create a PARTNER_ADMIN for any tenant, or another SUPER_ADMIN (no tenant).
//  - PARTNER_ADMIN may create RM and INVESTOR users inside their own tenant only.
router.post("/users", requireAuth, requireRoles(ROLES.SUPER_ADMIN, ROLES.PARTNER_ADMIN), async (req, res) => {
  try {
    const { full_name, email, mobile, password, user_role, tenant_code } = req.body || {};
    const problem = validateNewUser({ full_name, email, password });
    if (problem) return res.status(400).json({ error: problem });

    const actor = req.user;
    let allowedRoles;
    if (actor.user_role === ROLES.SUPER_ADMIN) {
      allowedRoles = [ROLES.SUPER_ADMIN, ROLES.PARTNER_ADMIN, ROLES.RM, ROLES.INVESTOR];
    } else {
      allowedRoles = [ROLES.RM, ROLES.INVESTOR];
    }
    if (!allowedRoles.includes(user_role)) {
      return res.status(403).json({ error: "You cannot create a user with role " + user_role });
    }

    let tenant = null;
    if (user_role !== ROLES.SUPER_ADMIN) {
      if (actor.user_role === ROLES.PARTNER_ADMIN) {
        const own = await pool.query("SELECT id, tenant_code, license_role FROM tenants WHERE id = $1", [actor.tenant_id]);
        tenant = own.rows[0];
      } else {
        if (!tenant_code) return res.status(400).json({ error: "tenant_code is required" });
        const t = await pool.query(
          "SELECT id, tenant_code, license_role FROM tenants WHERE tenant_code = $1 AND is_active = TRUE",
          [String(tenant_code)]
        );
        tenant = t.rows[0];
      }
      if (!tenant) return res.status(404).json({ error: "Tenant not found" });
    }

    const user = await createUser({
      tenantId: tenant ? tenant.id : null, full_name, email, mobile, password, role: user_role,
    });
    res.status(201).json({ user });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Email already registered" });
    console.error("create user failed:", err.message);
    res.status(500).json({ error: "Could not create user" });
  }
});

router.post(
  "/login",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    key: (req) => req.ip + "|" + String((req.body && req.body.email) || "").toLowerCase(),
    message: "Too many login attempts. Try again in a few minutes.",
  }),
  async (req, res) => {
    try {
      const { email, password } = req.body || {};
      const result = await pool.query(
        "SELECT u.*, t.tenant_code, t.firm_name, t.license_role, t.arn_ria_code, t.nse_environment, t.is_active AS tenant_active " +
          "FROM users u LEFT JOIN tenants t ON u.tenant_id = t.id WHERE u.email = $1",
        [String(email || "").toLowerCase().trim()]
      );
      const row = result.rows[0];
      // Same message for unknown user, wrong password and disabled account.
      const bad = () => res.status(401).json({ error: "Invalid email or password" });
      if (!row) {
        await bcrypt.compare(String(password || ""), "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali");
        return bad();
      }
      const valid = await bcrypt.compare(String(password || ""), row.password_hash);
      if (!valid || row.is_active === false) return bad();
      if (row.user_role !== ROLES.SUPER_ADMIN && (!row.tenant_id || row.tenant_active === false)) return bad();

      const tenant = row.tenant_id
        ? { id: row.tenant_id, tenant_code: row.tenant_code, license_role: row.license_role }
        : null;
      res.json({
        token: signToken({ id: row.id, email: row.email, user_role: row.user_role }, tenant),
        user: { id: row.id, full_name: row.full_name, email: row.email, user_role: row.user_role },
        tenant: tenant && {
          id: row.tenant_id,
          tenant_code: row.tenant_code,
          firm_name: row.firm_name,
          license_role: row.license_role,
          arn_ria_code: row.arn_ria_code,
          nse_environment: row.nse_environment,
        },
      });
    } catch (err) {
      console.error("login failed:", err.message);
      res.status(500).json({ error: "Login failed" });
    }
  }
);

router.get("/me", requireAuth, async (req, res) => {
  const result = await pool.query(
    "SELECT u.id, u.full_name, u.email, u.user_role, u.client_code, t.tenant_code, t.firm_name, t.license_role, t.arn_ria_code, t.nse_environment " +
      "FROM users u LEFT JOIN tenants t ON u.tenant_id = t.id WHERE u.id = $1",
    [req.user.id]
  );
  res.json(result.rows[0] || {});
});

module.exports = router;
