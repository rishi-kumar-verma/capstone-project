import "@brokerflow/observability/tracing";
import { Redis } from "ioredis";
import { createLogger, listen } from "@brokerflow/observability";
import { RedisRefreshStore } from "@brokerflow/security";
import { createApp } from "./app.js";
import { createThriftClients } from "./clients.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const logger = createLogger("gateway", config.version);
const redis = config.redisUrl ? new Redis(config.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 }) : undefined;
if (!redis) logger.warn("REDIS_URL is not set: refresh tokens are kept in memory (development only)");

const app = createApp({
  config,
  clients: createThriftClients(config),
  logger,
  refreshStore: redis ? new RedisRefreshStore(redis) : undefined,
  ready: redis ? async () => void (await redis.ping()) : undefined,
});
listen(app, config.port, logger, async () => void (await redis?.quit()));
