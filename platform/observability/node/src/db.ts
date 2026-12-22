import pg from "pg";
import { runner } from "node-pg-migrate";
import type { Logger } from "./log.js";

/**
 * A pool of connections. A lost connection must not stop the process: pg emits `error` on the client, and Node exits
 * when nobody listens. pg-pool listens only while a client is idle, so each client gets its own listener, and the pool
 * gets one for the idle ones it re-emits. The query that was running rejects by itself and the pool replaces the
 * client, so all there is left to do is log it. The client's listener does that, once, for either case.
 *
 * `connectionTimeoutMillis` makes a query give up when no connection is made, or no client is free, within that many
 * ms; unset, it waits as long as it takes. A pool that serves a PostgresOutbox sets it (2000).
 */
export function createPool(databaseUrl: string, logger?: Logger, options: { connectionTimeoutMillis?: number } = {}): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, ...options });
  pool.on("error", () => undefined); // an idle client's loss: its own listener has logged it
  pool.on("connect", (client) => {
    let logged = false; // the server's FATAL and the socket's end are two errors of one loss
    client.on("error", (err: unknown) => {
      if (logged) return;
      logged = true;
      logger?.warn({ cause: String(err) }, "database connection lost");
    });
  });
  return pool;
}

/** Retry until the database answers (containers start in any order). */
export async function waitForDatabase(databaseUrl: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const client = new pg.Client({ connectionString: databaseUrl });
    try {
      await client.connect();
      await client.query("SELECT 1");
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}

/** Apply plain-SQL node-pg-migrate migrations from `dir` inside the service's own schema. */
export async function migrate(databaseUrl: string, dir: string, schema: string): Promise<void> {
  await runner({
    databaseUrl,
    dir,
    direction: "up",
    migrationsTable: "pgmigrations",
    schema,
    migrationsSchema: schema,
    createSchema: false,
    createMigrationsSchema: false,
    checkOrder: true,
    log: () => undefined,
  });
}
