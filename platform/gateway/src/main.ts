import "@brokerflow/observability/tracing";
import { createLogger, listen } from "@brokerflow/observability";
import { createApp } from "./app.js";
import { createThriftClients } from "./clients.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const logger = createLogger("gateway", config.version);
const app = createApp({ config, clients: createThriftClients(config), logger });
listen(app, config.port, logger);
