import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { migrate, OUTBOX_SCHEMA } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const COMMISSIONS = "1797897600000_commissions-and-payouts.sql";

(containersDisabled ? describe.skip : describe)("commission migrations on Postgres 16", () => {
  let postgres: StartedService;
  let client: pg.Client;
  let planId: string;

  beforeAll(async () => {
    postgres = await startPostgres();
    client = new pg.Client({ connectionString: postgres.url });
    await client.connect();
    await client.query("CREATE SCHEMA commission");
    await migrate(postgres.url, MIGRATIONS, "commission");
    await client.query("SET search_path = commission");
    const { rows } = await client.query<{ id: string }>("SELECT id FROM commission_plans WHERE name = 'Standard 70/30'");
    planId = rows[0]!.id;
  });
  afterAll(async () => {
    await client?.end();
    await postgres?.stop();
  });

  let n = 0;
  const calculation = (transactionId: string, status: string, preparedBy: string, decidedBy: string | null) =>
    client.query(
      `INSERT INTO calculations (id, transaction_id, property_address, agent_id, agent_name, agent_email, plan_id, plan_name,
                                 rate_bps, currency, breakdown, status, prepared_by, prepared_at, decided_by, request_id)
       VALUES (gen_random_uuid(), $1, '1 Main St', 'a-1', 'Agent One', 'agent@example.com', $2, 'Standard 70/30',
               300, 'USD', '{}', $3, $4, now(), $5, $6)`,
      [transactionId, planId, status, preparedBy, decidedBy, `req-${++n}`],
    );

  it("creates the owned records and the audit outbox", async () => {
    const { rows } = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'commission' AND table_name <> 'pgmigrations' ORDER BY table_name",
    );
    expect(rows.map((r) => r.table_name)).toEqual(["audit_outbox", "calculation_requests", "calculations", "commission_plans", "payouts"]);
  });

  it("indexes calculations by transaction alone", async () => {
    const { rows } = await client.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'commission' AND indexname = 'calculations_transaction'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.indexdef).not.toMatch(/WHERE/);
  });

  it("seeds the two plans", async () => {
    const { rows } = await client.query("SELECT name, agent_split_bps, brokerage_fee_minor, referral_bps FROM commission_plans ORDER BY name");
    expect(rows).toEqual([
      { name: "Senior 80/20", agent_split_bps: 8000, brokerage_fee_minor: "29500", referral_bps: 2500 },
      { name: "Standard 70/30", agent_split_bps: 7000, brokerage_fee_minor: "39500", referral_bps: 2500 },
    ]);
  });

  it("allows one calculation per transaction that is not rejected", async () => {
    await calculation("t-1", "draft", "u-finance", null);
    await expect(calculation("t-1", "submitted", "u-finance", null)).rejects.toThrow(/calculations_one_live/);
    await calculation("t-2", "rejected", "u-finance", "u-broker");
    await expect(calculation("t-2", "rejected", "u-finance", "u-broker")).resolves.toBeDefined();
    await expect(calculation("t-2", "draft", "u-finance", null)).resolves.toBeDefined();
  });

  it("enforces maker-checker: the preparer cannot decide", async () => {
    await expect(calculation("t-3", "approved", "u-avery", "u-avery")).rejects.toThrow(/check constraint/i);
    await expect(calculation("t-3", "approved", "u-avery", "u-taylor")).resolves.toBeDefined();
  });

  it("keeps plan values within their limits", async () => {
    const plan = (split: number, fee: number, referral: number) =>
      client.query(
        "INSERT INTO commission_plans (id, name, agent_split_bps, brokerage_fee_minor, referral_bps, created_by) VALUES (gen_random_uuid(), gen_random_uuid()::text, $1, $2, $3, 'u')",
        [split, fee, referral],
      );
    await expect(plan(10_001, 0, 0)).rejects.toThrow(/check constraint/i);
    await expect(plan(7000, 1_000_001, 0)).rejects.toThrow(/check constraint/i);
    await expect(plan(7000, 0, 5001)).rejects.toThrow(/check constraint/i);
    await expect(plan(10_000, 1_000_000, 5000)).resolves.toBeDefined();
  });

  it("has the audit outbox of the kit", () => {
    expect(readFileSync(join(MIGRATIONS, COMMISSIONS), "utf8")).toContain(OUTBOX_SCHEMA);
  });

  it("stops rather than drop commission tables that hold rows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "commission-migrations-"));
    try {
      for (const name of ["1765584000000_init.sql", "1765670400000_owned_records.sql"]) copyFileSync(join(MIGRATIONS, name), join(dir, name));
      await client.query("CREATE SCHEMA commission_old");
      await migrate(postgres.url, dir, "commission_old");
      await client.query("SET search_path = commission_old");
      await client.query("INSERT INTO commission_plans (id, name, agent_split_bps) VALUES (gen_random_uuid(), 'Old plan', 7000)");
      copyFileSync(join(MIGRATIONS, COMMISSIONS), join(dir, COMMISSIONS));
      await expect(migrate(postgres.url, dir, "commission_old")).rejects.toThrow(/commission tables hold rows/);
      const { rows } = await client.query("SELECT name FROM commission_plans");
      expect(rows).toEqual([{ name: "Old plan" }]);
      const columns = await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'commission_old' AND table_name = 'commission_plans'");
      expect(columns.rows.map((r) => r.column_name)).not.toContain("created_by");
    } finally {
      await client.query("SET search_path = commission");
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
