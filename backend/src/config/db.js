const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

async function initSchema() {
  const client = await pool.connect();
  try {
    await client.query([
      "CREATE TABLE IF NOT EXISTS tenants (",
      "  id SERIAL PRIMARY KEY,",
      "  tenant_code VARCHAR(50) UNIQUE NOT NULL,",
      "  firm_name VARCHAR(150) NOT NULL,",
      "  license_role VARCHAR(10) NOT NULL CHECK (license_role IN ('MFD', 'RIA')),",
      "  arn_ria_code VARCHAR(50) NOT NULL,",
      "  euin VARCHAR(30),",
      "  nse_member_id VARCHAR(50),",
      "  nse_environment VARCHAR(10) DEFAULT 'PROD',",
      "  ip_whitelisted BOOLEAN DEFAULT FALSE,",
      "  is_active BOOLEAN DEFAULT TRUE,",
      "  created_at TIMESTAMPTZ DEFAULT NOW()",
      ");",
      "CREATE TABLE IF NOT EXISTS users (",
      "  id SERIAL PRIMARY KEY,",
      "  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,",
      "  full_name VARCHAR(120) NOT NULL,",
      "  email VARCHAR(150) UNIQUE NOT NULL,",
      "  mobile VARCHAR(20),",
      "  password_hash TEXT NOT NULL,",
      "  user_role VARCHAR(20) NOT NULL CHECK (user_role IN ('SUPER_ADMIN', 'PARTNER_ADMIN', 'RM', 'INVESTOR')),",
      "  client_code VARCHAR(30),",
      "  created_at TIMESTAMPTZ DEFAULT NOW()",
      ");",
      "CREATE TABLE IF NOT EXISTS investors (",
      "  id SERIAL PRIMARY KEY,",
      "  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,",
      "  client_code VARCHAR(30) NOT NULL,",
      "  full_name VARCHAR(150) NOT NULL,",
      "  pan_no VARCHAR(15) NOT NULL,",
      "  email VARCHAR(150),",
      "  mobile VARCHAR(20),",
      "  kyc_status VARCHAR(30) DEFAULT 'PENDING',",
      "  ucc_status VARCHAR(30) DEFAULT 'PENDING',",
      "  fatca_status VARCHAR(30) DEFAULT 'PENDING',",
      "  mandate_id VARCHAR(50),",
      "  created_at TIMESTAMPTZ DEFAULT NOW(),",
      "  UNIQUE(tenant_id, client_code)",
      ");",
      "CREATE TABLE IF NOT EXISTS platform_orders (",
      "  id SERIAL PRIMARY KEY,",
      "  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,",
      "  client_code VARCHAR(30) NOT NULL,",
      "  order_category VARCHAR(20) NOT NULL,",
      "  scheme_code VARCHAR(50) NOT NULL,",
      "  scheme_name VARCHAR(200),",
      "  trxn_type VARCHAR(10),",
      "  amount NUMERIC(14,2) DEFAULT 0,",
      "  nse_order_id VARCHAR(60),",
      "  status VARCHAR(30) DEFAULT 'SUBMITTED',",
      "  created_at TIMESTAMPTZ DEFAULT NOW()",
      ");",
      "INSERT INTO tenants (tenant_code, firm_name, license_role, arn_ria_code, nse_member_id, nse_environment, ip_whitelisted)",
      "VALUES ('HOUSE_PROD', 'InvestAwareHub Master Desk', 'MFD', 'ARN-MASTER', '1003421', 'UAT', TRUE)",
      "ON CONFLICT (tenant_code) DO NOTHING;"
    ].join("\n"));
    await runMigrations(client);
  } finally {
    client.release();
  }
}

// Idempotent upgrades for databases created before roles and isolation were enforced.
// Each statement is isolated so one failure (for example, existing duplicate data)
// is logged without stopping the service.
async function runMigrations(client) {
  // Each entry is [label, sql]. Failures are logged loudly but never stop the service.
  const statements = [
    ["users.is_active", "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE"],
    ["users.client_code unique", "CREATE UNIQUE INDEX IF NOT EXISTS users_client_code_uniq ON users (client_code) WHERE client_code IS NOT NULL"],
    ["investors.client_code unique", "CREATE UNIQUE INDEX IF NOT EXISTS investors_client_code_uniq ON investors (client_code)"],

    // ---- Sub-agents ------------------------------------------------------------------
    ["users role check", "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_user_role_check"],
    ["users role check", "ALTER TABLE users ADD CONSTRAINT users_user_role_check CHECK (user_role IN ('SUPER_ADMIN','PARTNER_ADMIN','RM','AGENT','INVESTOR'))"],
    ["pay_scripts", `CREATE TABLE IF NOT EXISTS pay_scripts (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        description TEXT DEFAULT '',
        tds_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (tds_pct >= 0 AND tds_pct <= 100),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (tenant_id, name)
      )`],
    ["pay_script_rules", `CREATE TABLE IF NOT EXISTS pay_script_rules (
        id SERIAL PRIMARY KEY,
        script_id INTEGER NOT NULL REFERENCES pay_scripts(id) ON DELETE CASCADE,
        priority INTEGER NOT NULL DEFAULT 100,
        source_type VARCHAR(20) NOT NULL DEFAULT 'ANY',
        product VARCHAR(20) NOT NULL DEFAULT 'ANY',
        basis VARCHAR(20) NOT NULL,
        rate NUMERIC(9,4),
        flat_amount NUMERIC(14,2),
        cap_amount NUMERIC(14,2)
      )`],
    ["agents", `CREATE TABLE IF NOT EXISTS agents (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
        full_name VARCHAR(150) NOT NULL,
        pan VARCHAR(10) NOT NULL,
        mobile VARCHAR(20),
        email VARCHAR(150),
        agent_code VARCHAR(20) NOT NULL,
        arn VARCHAR(20),
        euin VARCHAR(20),
        pay_script_id INTEGER REFERENCES pay_scripts(id) ON DELETE SET NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (tenant_id, pan),
        UNIQUE (tenant_id, agent_code)
      )`],
    ["investors.agent_id", "ALTER TABLE investors ADD COLUMN IF NOT EXISTS agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL"],
    ["platform_orders.agent_id", "ALTER TABLE platform_orders ADD COLUMN IF NOT EXISTS agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL"],

    // ---- Client codes: issued by the server, never chosen by the browser ---------------
    ["client_code_seq", "CREATE SEQUENCE IF NOT EXISTS client_code_seq START 1"],
    ["client_code_reservations", `CREATE TABLE IF NOT EXISTS client_code_reservations (
        client_code VARCHAR(10) PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL,
        used BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`],

    // ---- Revenue, payout ledger, settlements ------------------------------------------
    ["revenue_entries", `CREATE TABLE IF NOT EXISTS revenue_entries (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        client_code VARCHAR(10) NOT NULL,
        agent_id INTEGER NOT NULL REFERENCES agents(id),
        source_type VARCHAR(20) NOT NULL CHECK (source_type IN ('TRAIL','UPFRONT','ADVISORY_FEE','MANUAL')),
        product VARCHAR(20) NOT NULL DEFAULT 'ANY',
        gross_amount NUMERIC(14,2) NOT NULL,
        period VARCHAR(7) NOT NULL,
        reference VARCHAR(100) DEFAULT '',
        narration VARCHAR(200) DEFAULT '',
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`],
    ["payout_settlements", `CREATE TABLE IF NOT EXISTS payout_settlements (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        agent_id INTEGER NOT NULL REFERENCES agents(id),
        total_gross NUMERIC(14,2) NOT NULL,
        total_tds NUMERIC(14,2) NOT NULL,
        total_net NUMERIC(14,2) NOT NULL,
        paid_on DATE NOT NULL,
        reference VARCHAR(100) NOT NULL,
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`],
    ["payout_ledger", `CREATE TABLE IF NOT EXISTS payout_ledger (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        agent_id INTEGER NOT NULL REFERENCES agents(id),
        script_id INTEGER,
        rule_id INTEGER,
        source_type VARCHAR(20) NOT NULL,
        product VARCHAR(20) NOT NULL DEFAULT 'ANY',
        order_id INTEGER REFERENCES platform_orders(id),
        revenue_entry_id INTEGER REFERENCES revenue_entries(id),
        client_code VARCHAR(10),
        base_amount NUMERIC(14,2) NOT NULL,
        basis VARCHAR(20) NOT NULL,
        rate NUMERIC(9,4),
        flat_amount NUMERIC(14,2),
        gross_amount NUMERIC(14,2) NOT NULL,
        tds_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
        tds_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        net_amount NUMERIC(14,2) NOT NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'ACCRUED' CHECK (status IN ('ACCRUED','SETTLED')),
        settlement_id INTEGER REFERENCES payout_settlements(id),
        period VARCHAR(7) NOT NULL,
        narration VARCHAR(200) DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`],
    // One ledger line per order, and one per revenue entry, so a retry can never pay twice.
    ["ledger idempotency (order)", "CREATE UNIQUE INDEX IF NOT EXISTS payout_ledger_order_uniq ON payout_ledger (order_id) WHERE order_id IS NOT NULL"],
    ["ledger idempotency (revenue)", "CREATE UNIQUE INDEX IF NOT EXISTS payout_ledger_revenue_uniq ON payout_ledger (revenue_entry_id) WHERE revenue_entry_id IS NOT NULL"],
    ["ledger lookup", "CREATE INDEX IF NOT EXISTS payout_ledger_agent_idx ON payout_ledger (tenant_id, agent_id, status)"],
    // The ledger is append-only: lines can be settled but never edited or deleted. Mistakes are
    // fixed with an opposite (negative) revenue entry so the history stays auditable.
    ["ledger guard function", `CREATE OR REPLACE FUNCTION payout_ledger_guard() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payout_ledger lines cannot be deleted'; END IF;
        IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.agent_id IS DISTINCT FROM OLD.agent_id
           OR NEW.gross_amount IS DISTINCT FROM OLD.gross_amount OR NEW.tds_amount IS DISTINCT FROM OLD.tds_amount
           OR NEW.net_amount IS DISTINCT FROM OLD.net_amount OR NEW.base_amount IS DISTINCT FROM OLD.base_amount
           OR NEW.rate IS DISTINCT FROM OLD.rate OR NEW.order_id IS DISTINCT FROM OLD.order_id
           OR NEW.revenue_entry_id IS DISTINCT FROM OLD.revenue_entry_id OR NEW.period IS DISTINCT FROM OLD.period THEN
          RAISE EXCEPTION 'payout_ledger amounts cannot be changed';
        END IF;
        IF OLD.status = 'SETTLED' THEN RAISE EXCEPTION 'a settled payout line cannot be changed'; END IF;
        RETURN NEW;
      END; $$ LANGUAGE plpgsql`],
    ["ledger guard trigger", `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'payout_ledger_guard_trg') THEN
          CREATE TRIGGER payout_ledger_guard_trg BEFORE UPDATE OR DELETE ON payout_ledger
          FOR EACH ROW EXECUTE FUNCTION payout_ledger_guard();
        END IF; END $$`],
  ];
  for (const [label, sql] of statements) {
    try {
      await client.query(sql);
    } catch (err) {
      console.error("MIGRATION FAILED [" + label + "]: " + err.message);
    }
  }
}

module.exports = { pool, initSchema };
