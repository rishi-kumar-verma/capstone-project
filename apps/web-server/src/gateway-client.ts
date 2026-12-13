export interface GatewayRequest {
  method?: string;
  body?: unknown;
  token?: string;
  requestId?: string;
  idempotencyKey?: string;
}

export interface GatewayResponse {
  status: number;
  body: unknown;
  headers: Headers;
}

export class GatewayUnavailableError extends Error {}

/** APIv3 client used by the BFF. Returns the gateway's status and JSON body as-is. */
export async function callGateway(
  baseUrl: string,
  path: string,
  req: GatewayRequest,
  timeoutMs: number,
): Promise<GatewayResponse> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (req.body !== undefined) headers["Content-Type"] = "application/json";
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  if (req.requestId) headers["X-Request-Id"] = req.requestId;
  if (req.idempotencyKey) headers["Idempotency-Key"] = req.idempotencyKey;

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: req.method ?? "GET",
      headers,
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new GatewayUnavailableError(err instanceof Error ? err.message : String(err));
  }
  const text = await res.text();
  let body: unknown = undefined;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { error: { code: "bad_gateway", message: "Gateway returned a non-JSON response" } };
    }
  }
  return { status: res.status, body, headers: res.headers };
}

/** Parses `X-Experiments: a=x;b=y` into an object. */
export function parseExperiments(header: string | null): Record<string, string> {
  if (!header) return {};
  return Object.fromEntries(
    header
      .split(";")
      .map((pair) => pair.split("="))
      .filter((parts): parts is [string, string] => parts.length === 2 && !!parts[0] && !!parts[1]),
  );
}
