// Creates a staff user inside an existing tenant (firm). Intended for UAT/testing and first-time set-up.
//
//   node scripts/create_user.js "Full Name" email@example.com PARTNER_ADMIN [TENANT_CODE]
//
// Roles: PARTNER_ADMIN (firm owner), RM, AGENT, INVESTOR. Tenant defaults to HOUSE_PROD.
// The password is read from the NEW_USER_PASSWORD environment variable or typed at a hidden prompt,
// never accepted on the command line.
require("dotenv").config();
const readline = require("readline");
const bcrypt = require("bcryptjs");
const { pool } = require("../src/config/db");

const ROLES = ["PARTNER_ADMIN", "RM", "AGENT", "INVESTOR"];

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

(async () => {
  const [name, email, role, tenantCode = "HOUSE_PROD"] = process.argv.slice(2);
  if (!name || !email || !ROLES.includes(role)) {
    console.error('Usage: node scripts/create_user.js "Full Name" email@example.com <' + ROLES.join("|") + "> [TENANT_CODE]");
    process.exit(1);
  }
  const password = process.env.NEW_USER_PASSWORD || (await promptHidden("Password (min 10 characters): "));
  if (!password || password.length < 10) { console.error("Password must be at least 10 characters."); process.exit(1); }
  try {
    const t = await pool.query("SELECT id, tenant_code FROM tenants WHERE tenant_code=$1 AND is_active=TRUE", [tenantCode]);
    if (!t.rows[0]) { console.error("Tenant not found: " + tenantCode); process.exit(1); }
    const hash = await bcrypt.hash(password, 10);
    const r = await pool.query(
      "INSERT INTO users (tenant_id, full_name, email, password_hash, user_role) VALUES ($1,$2,$3,$4,$5) RETURNING id, email, user_role",
      [t.rows[0].id, name.trim(), email.toLowerCase().trim(), hash, role]
    );
    console.log("User created:", r.rows[0], "tenant:", tenantCode);
  } catch (err) {
    console.error(err.code === "23505" ? "That email already has an account." : err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
