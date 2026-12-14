/**
 * The container health check's logic: 0 when this container's own GET /healthz answers 2xx, else 1.
 * src/healthcheck.ts runs it as `node platform/observability/node/dist/healthcheck.js`, a command with
 * no spaces in its arguments: Podman 4's Docker-compatible API (CI's runner) splits health-check
 * arguments on spaces, which broke the inline `node -e "<code>"` checks.
 */
export async function probeHealthz(port: string | undefined, timeoutMs = 2000): Promise<number> {
  if (!port) return 1;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? 0 : 1;
  } catch {
    return 1;
  }
}
