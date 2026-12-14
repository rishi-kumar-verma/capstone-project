import { Redis } from "ioredis";
import { createCounter, createLogger, listen } from "@brokerflow/observability";
import { RedisRefreshStore } from "@brokerflow/security";
import { createApp } from "./app.js";
import { AuditQueue, complianceSender } from "./audit-queue.js";
import { createThriftClients } from "./clients.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const logger = createLogger("gateway", config.version);
const redis = config.redisUrl ? new Redis(config.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 }) : undefined;
if (!redis) logger.warn("REDIS_URL is not set: refresh tokens are kept in memory (development only)");

const clients = createThriftClients(config);
const auditDrops = createCounter("audit_queue_dropped", "Audit events the gateway dropped: queue full, rejected, or unsent at shutdown.");
const auditQueue = new AuditQueue({ send: complianceSender(clients), logger, onDrop: () => auditDrops.add(1) });

const app = createApp({
  config,
  clients,
  logger,
  recordAudit: (event) => auditQueue.push(event),
  refreshStore: redis ? new RedisRefreshStore(redis) : undefined,
  ready: redis ? async () => void (await redis.ping()) : undefined,
});
listen(app, config.port, logger, async () => {
  await auditQueue.close(5000);
  await redis?.quit();
});
