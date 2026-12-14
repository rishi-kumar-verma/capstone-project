import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));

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
    const { rows } = await client.query<{ id: string }>(
      "INSERT INTO commission_plans (id, name, agent_split_bps) VALUES (gen_random_uuid(), 'Standard 70/30', 7000) RETURNING id",
    );
    planId = rows[0]!.id;
  });
  afterAll(async () => {
    await client?.end();
    await postgres?.stop();
  });

  const calculation = (preparedBy: string, approvedBy: string | null) =>
    client.query(
      `INSERT INTO calculations (id, transaction_id, plan_id, gross_minor, breakdown, status, prepared_by, approved_by)
       VALUES (gen_random_uuid(), 't-1', $1, 1350000, '{}', 'approved', $2, $3)`,
      [planId, preparedBy, approvedBy],
    );

  it("creates the owned records", async () => {
    const { rows } = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'commission' AND table_name <> 'pgmigrations' ORDER BY table_name",
    );
    expect(rows.map((r) => r.table_name)).toEqual(["calculations", "commission_plans", "payouts"]);
  });

  it("enforces maker-checker: the preparer cannot approve", async () => {
    await expect(calculation("u-avery", "u-avery")).rejects.toThrow(/check constraint/i);
    await expect(calculation("u-avery", "u-taylor")).resolves.toBeDefined();
    await expect(calculation("u-avery", null)).resolves.toBeDefined();
  });

  it("keeps splits between 0 and 100%", async () => {
    await expect(
      client.query("INSERT INTO commission_plans (id, name, agent_split_bps) VALUES (gen_random_uuid(), 'Too generous', 10001)"),
    ).rejects.toThrow(/check constraint/i);
  });
});
