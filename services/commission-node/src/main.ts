import "@brokerflow/observability/tracing";
import { fileURLToPath } from "node:url";
import { CommissionService } from "@brokerflow/contracts";
import {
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
import { createHandler, SERVICE_NAME } from "./handler.js";

const version = envString("DD_VERSION", "dev");
const logger = createLogger(SERVICE_NAME, version);
const databaseUrl = requireEnv("DATABASE_URL");

await waitForDatabase(databaseUrl);
await migrate(
  databaseUrl,
  envString("MIGRATIONS_DIR", fileURLToPath(new URL("../migrations", import.meta.url))),
  envString("DB_SCHEMA", "commission"),
);

const pool = createPool(databaseUrl);
const ready = async () => {
  await pool.query("SELECT 1");
};
const app = createServiceApp({
  processor: new CommissionService.Processor(createHandler(version, ready)),
  ready,
  logger,
});
listen(app, envInt("PORT", 9104), logger, () => pool.end());
