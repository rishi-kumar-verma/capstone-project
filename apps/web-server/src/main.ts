import "@brokerflow/observability/tracing";
import { createLogger, listen } from "@brokerflow/observability";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { MemorySessionStore } from "./session.js";

const config = loadConfig();
const logger = createLogger("web-server", config.version);
listen(createApp({ config, sessions: new MemorySessionStore(), logger }), config.port, logger);
