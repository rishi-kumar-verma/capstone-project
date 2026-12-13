import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { createLogger, createPool, migrate, waitForDatabase } from "./index.js";
import { containersDisabled, startPostgres, type StartedService } from "./testing.js";

describe("database helpers", () => {
  it("waitForDatabase gives up after the timeout", async () => {
    await expect(waitForDatabase("postgres://nobody:x@127.0.0.1:1/none", 0)).rejects.toThrow();
  });
});

(containersDisabled ? describe.skip : describe)("database helpers against Postgres 16", () => {
  let postgres: StartedService;
  beforeAll(async () => {
    postgres = await startPostgres();
  });
  afterAll(() => postgres?.stop());

  it("migrate applies SQL migrations inside the given schema", async () => {
    const testUrl = postgres.url;
    const schema = `platform_ts_${Date.now()}`;
    const admin = new pg.Client({ connectionString: testUrl });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    try {
      const dir = mkdtempSync(join(tmpdir(), "bf-migrations-"));
      writeFileSync(join(dir, "1700000000000_probe.sql"), "-- Up Migration\nCREATE TABLE probe (id int);\n-- Down Migration\nDROP TABLE probe;\n");
      await waitForDatabase(testUrl, 5000);
      await migrate(testUrl, dir, schema);
      await migrate(testUrl, dir, schema);
      const pool = createPool(testUrl);
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${schema}.probe`);
      await pool.end();
      expect(rows[0]).toEqual({ n: 0 });
    } finally {
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });
});

describe("logger", () => {
  it("creates a JSON logger with service tags", () => {
    const logger = createLogger("probe", "1.0");
    expect(logger.bindings()).toMatchObject({ service: "probe", version: "1.0" });
  });
});
