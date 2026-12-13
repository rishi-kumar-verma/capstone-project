import pg from "pg";
import { runner } from "node-pg-migrate";

export function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl, max: 10 });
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
