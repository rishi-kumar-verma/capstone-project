import "@brokerflow/observability/tracing";
import { Redis } from "ioredis";
import { createLogger, listen } from "@brokerflow/observability";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { MemorySessionStore, RedisSessionStore } from "./session.js";

const config = loadConfig();
const logger = createLogger("web-server", config.version);
const redis = config.redisUrl ? new Redis(config.redisUrl, { maxRetriesPerRequest: 2 }) : undefined;
if (!redis) logger.warn("REDIS_URL is not set: sessions are kept in memory (development only)");

const app = createApp({
  config,
  sessions: redis ? new RedisSessionStore(redis) : new MemorySessionStore(),
  logger,
  ready: redis ? async () => void (await redis.ping()) : undefined,
});
listen(app, config.port, logger, async () => void (await redis?.quit()));
