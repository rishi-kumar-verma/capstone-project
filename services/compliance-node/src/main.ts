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
import { ComplianceFiles } from "./compliance-files.js";
import { documentHandlers } from "./documents-handler.js";
import { FileStore } from "./file-store.js";
import { createHandler, SERVICE_NAME } from "./service.js";
import { createDocumentStorage, storageOptionsFromEnv } from "./storage.js";
import { transactionReader } from "./transactions.js";

/** A 10 MB document and the request around it. */
const MAX_REQUEST_BYTES = 11 * 1024 * 1024;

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

const pool = createPool(databaseUrl, logger);
const checks = {
  database: async () => {
    await pool.query("SELECT 1");
  },
  documents: () => storage.check(),
};
const files = new ComplianceFiles({
  store: new FileStore(pool),
  storage,
  readTransaction: transactionReader(envString("TRANSACTION_GO_URL", "http://transaction-go:9101/thrift")),
  logger,
});
const app = createServiceApp({
  processor: new ComplianceService.Processor(createHandler(version, checks, new AuditStore(pool), documentHandlers(files, logger))),
  ready: allReady(checks),
  logger,
  maxBodyBytes: MAX_REQUEST_BYTES,
});
listen(app, envInt("PORT", 9102), logger, () => pool.end());
