import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));

(containersDisabled ? describe.skip : describe)("compliance migrations on Postgres 16", () => {
  let postgres: StartedService;
  let client: pg.Client;

  beforeAll(async () => {
    postgres = await startPostgres();
    client = new pg.Client({ connectionString: postgres.url });
    await client.connect();
    await client.query("CREATE SCHEMA compliance");
    await migrate(postgres.url, MIGRATIONS, "compliance");
  });
  afterAll(async () => {
    await client?.end();
    await postgres?.stop();
  });

  it("creates the owned records", async () => {
    const { rows } = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'compliance' ORDER BY table_name",
    );
    expect(rows.map((r) => r.table_name)).toEqual(["audit_events", "checklists", "documents", "pgmigrations", "reviews"]);
  });

  it("keeps one row per document version", async () => {
    const insert = `INSERT INTO compliance.documents (id, transaction_id, name, content_type, object_key, version, uploaded_by)
      VALUES (gen_random_uuid(), 't-1', 'disclosure.pdf', 'application/pdf', $1, $2, 'u-casey')`;
    await client.query(insert, ["t-1/disclosure.pdf/1", 1]);
    await client.query(insert, ["t-1/disclosure.pdf/2", 2]);
    await expect(client.query(insert, ["t-1/disclosure.pdf/2b", 2])).rejects.toThrow(/unique/i);
  });

  it("allows only known review states", async () => {
    await expect(
      client.query("INSERT INTO compliance.reviews (id, transaction_id, status) VALUES (gen_random_uuid(), 't-1', 'maybe')"),
    ).rejects.toThrow(/check constraint/i);
  });

  it("is idempotent", async () => {
    await expect(migrate(postgres.url, MIGRATIONS, "compliance")).resolves.toBeUndefined();
  });
});
