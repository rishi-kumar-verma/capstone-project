import "@brokerflow/platform/tracing";
import { createLogger, listen } from "@brokerflow/platform";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { MemorySessionStore } from "./session.js";

const config = loadConfig();
const logger = createLogger("bff", config.version);
listen(createApp({ config, sessions: new MemorySessionStore(), logger }), config.port, logger);
