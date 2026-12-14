// Creates a platform Super Admin. Super Admins belong to no tenant, so they need
// no ARN or RIA number.
//
//   node scripts/create_super_admin.js "Full Name" you@example.com
//
// The password is read from the SA_PASSWORD environment variable, or typed at a
// hidden prompt if that is not set. It is never accepted on the command line.
require("dotenv").config();
const readline = require("readline");
const bcrypt = require("bcryptjs");
const { pool } = require("../src/config/db");

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

(async () => {
  const [name, email] = process.argv.slice(2);
  if (!name || !email) {
    console.error('Usage: node scripts/create_super_admin.js "Full Name" email@example.com');
    process.exit(1);
  }
  const password = process.env.SA_PASSWORD || (await promptHidden("Password (min 10 characters): "));
  if (!password || password.length < 10) {
    console.error("Password must be at least 10 characters.");
    process.exit(1);
  }
  const hash = await bcrypt.hash(password, 10);
  try {
    const r = await pool.query(
      "INSERT INTO users (tenant_id, full_name, email, password_hash, user_role) VALUES (NULL,$1,$2,$3,'SUPER_ADMIN') RETURNING id, email",
      [name.trim(), email.toLowerCase().trim(), hash]
    );
    console.log("Super Admin created:", r.rows[0]);
  } catch (err) {
    console.error(err.code === "23505" ? "That email already has an account." : err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
