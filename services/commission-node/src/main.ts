import { fileURLToPath } from "node:url";
import { CommissionService } from "@brokerflow/contracts";
import {
  AuditRelay,
  createLogger,
  createPool,
  createServiceApp,
  envInt,
  envString,
  listen,
  migrate,
  PostgresOutbox,
  requireEnv,
  ThriftAuditSender,
  waitForDatabase,
} from "@brokerflow/observability";
import { createHandler, SERVICE_NAME } from "./handler.js";
import { offerReader, transactionReader } from "./reads.js";
import { CommissionStore } from "./store.js";

const version = envString("SERVICE_VERSION", "dev");
const logger = createLogger(SERVICE_NAME, version);
const databaseUrl = requireEnv("DATABASE_URL");
const transactionGoUrl = requireEnv("TRANSACTION_GO_URL");
const propertyGoUrl = requireEnv("PROPERTY_GO_URL");
const complianceNodeUrl = requireEnv("COMPLIANCE_NODE_URL");

await waitForDatabase(databaseUrl);
await migrate(
  databaseUrl,
  envString("MIGRATIONS_DIR", fileURLToPath(new URL("../migrations", import.meta.url))),
  envString("DB_SCHEMA", "commission"),
);

// The audit outbox needs a pool that gives up connecting after 2 s (see PostgresOutbox).
const pool = createPool(databaseUrl, logger, { connectionTimeoutMillis: 2000 });
const ready = async () => {
  await pool.query("SELECT 1");
};
const handler = createHandler(version, ready, {
  store: new CommissionStore(pool),
  readTransaction: transactionReader(transactionGoUrl),
  readOffer: offerReader(propertyGoUrl),
  logger,
});
// Audit events wait in the outbox until compliance-node has them (ADR-009), so this service stays ready while
// compliance-node is down.
const stopRelay = new AuditRelay(new PostgresOutbox(pool), new ThriftAuditSender(complianceNodeUrl, SERVICE_NAME)).start();
const app = createServiceApp({ processor: new CommissionService.Processor(handler), ready, logger });
listen(app, envInt("PORT", 9104), logger, async () => {
  await stopRelay();
  await pool.end();
});
