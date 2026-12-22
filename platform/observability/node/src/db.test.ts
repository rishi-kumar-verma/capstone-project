import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { jest } from "@jest/globals";
import { createLogger, createPool, migrate, waitForDatabase } from "./index.js";
import { containersDisabled, startPostgres, type StartedService } from "./testing.js";

describe("database helpers", () => {
  it("waitForDatabase gives up after the timeout", async () => {
    await expect(waitForDatabase("postgres://nobody:x@127.0.0.1:1/none", 0)).rejects.toThrow();
  });

  it("createPool sets no connection timeout unless asked", async () => {
    const pool = createPool("postgres://nobody:x@127.0.0.1:1/none");
    expect(pool.options.max).toBe(10);
    expect(pool.options.connectionTimeoutMillis).toBeUndefined();
    await pool.end();
  });

  it("createPool with connectionTimeoutMillis gives up on a database that never answers", async () => {
    // Accepts connections and never answers, as a hung database would.
    const sockets = new Set<Socket>();
    const silent = createServer((socket) => sockets.add(socket)).listen(0, "127.0.0.1");
    await once(silent, "listening");
    const { port } = silent.address() as AddressInfo;
    const pool = createPool(`postgres://nobody:x@127.0.0.1:${port}/none`, undefined, { connectionTimeoutMillis: 200 });
    try {
      const started = Date.now();
      await expect(pool.query("SELECT 1")).rejects.toThrow(/timeout/i);
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      await pool.end();
      for (const socket of sockets) socket.destroy();
      silent.close();
    }
  });
});

(containersDisabled ? describe.skip : describe)("database helpers against Postgres 16", () => {
  let postgres: StartedService;
  beforeAll(async () => {
    postgres = await startPostgres();
  });
  afterAll(() => postgres?.stop());

  /** Ends every other session of this database, as a restart or a network failure would. */
  async function endOtherSessions(): Promise<void> {
    const admin = new pg.Client({ connectionString: postgres.url });
    await admin.connect();
    await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()");
    await admin.end();
  }
  const fakeLogger = () => ({ warn: jest.fn() }) as unknown as import("./log.js").Logger & { warn: jest.Mock };

  it("a connection lost while a client is checked out fails its query and not the process", async () => {
    const logger = fakeLogger();
    const pool = createPool(postgres.url, logger);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await endOtherSessions();
      await expect(client.query("SELECT 1")).rejects.toThrow();
    } finally {
      client.release(true);
    }
    expect((await pool.query("SELECT 1 AS n")).rows).toEqual([{ n: 1 }]);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ cause: expect.any(String) }), "database connection lost");
    expect(logger.warn).toHaveBeenCalledTimes(1);
    await pool.end();
  });

  it("a connection lost while a client is idle is logged, and the pool replaces it", async () => {
    const logger = fakeLogger();
    const pool = createPool(postgres.url, logger);
    await pool.query("SELECT 1");
    await endOtherSessions();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await pool.query("SELECT 1 AS n")).rows).toEqual([{ n: 1 }]);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ cause: expect.any(String) }), "database connection lost");
    await pool.end();
  });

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
