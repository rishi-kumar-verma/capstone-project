import { fileURLToPath } from "node:url";
import { ComplianceService } from "@brokerflow/contracts";
import {
  allReady,
  createLogger,
  createPool,
  createServiceApp,
  envInt,
  envString,
  listen,
  migrate,
  requireEnv,
  waitForDatabase,
} from "@brokerflow/observability";
import { AuditStore } from "./audit-store.js";
import { createHandler, SERVICE_NAME } from "./service.js";
import { createDocumentStorage, storageOptionsFromEnv } from "./storage.js";

const version = envString("SERVICE_VERSION", "dev");
const logger = createLogger(SERVICE_NAME, version);
const databaseUrl = requireEnv("DATABASE_URL");
const storage = createDocumentStorage(storageOptionsFromEnv(process.env));

await waitForDatabase(databaseUrl);
await migrate(
  databaseUrl,
  envString("MIGRATIONS_DIR", fileURLToPath(new URL("../migrations", import.meta.url))),
  envString("DB_SCHEMA", "compliance"),
);

const pool = createPool(databaseUrl);
const checks = {
  database: async () => {
    await pool.query("SELECT 1");
  },
  documents: () => storage.check(),
};
const app = createServiceApp({
  processor: new ComplianceService.Processor(createHandler(version, checks, new AuditStore(pool))),
  ready: allReady(checks),
  logger,
});
listen(app, envInt("PORT", 9102), logger, () => pool.end());
