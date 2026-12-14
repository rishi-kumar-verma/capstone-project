// Container health check entry point (see probe.ts): exits 0 when this service's /healthz on $PORT is up.
import { probeHealthz } from "./probe.js";

process.exitCode = await probeHealthz(process.env.PORT);
