import type { Context } from "koa";
import { LoginResponse } from "@brokerflow/api-contracts";
import type { SessionData, SessionStore } from "./session.js";

export interface GatewayRequest {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, in place of a JSON body. The name is percent-encoded. */
  file?: { content: Buffer; contentType: string; name: string };
  token?: string;
  requestId?: string;
  correlationId?: string;
  idempotencyKey?: string;
}

export interface GatewayResponse {
  status: number;
  body: unknown;
  headers: Headers;
}

export class GatewayUnavailableError extends Error {}

async function send(baseUrl: string, path: string, req: GatewayRequest, timeoutMs: number): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (req.body !== undefined) headers["Content-Type"] = "application/json";
  if (req.file) {
    headers["Content-Type"] = req.file.contentType;
    headers["X-File-Name"] = req.file.name;
  }
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  if (req.requestId) headers["X-Request-Id"] = req.requestId;
  if (req.correlationId) headers["X-Correlation-Id"] = req.correlationId;
  if (req.idempotencyKey) headers["Idempotency-Key"] = req.idempotencyKey;

  const json = req.body === undefined ? undefined : JSON.stringify(req.body);
  try {
    return await fetch(`${baseUrl}${path}`, {
      method: req.method ?? "GET",
      headers,
      body: req.file ? new Uint8Array(req.file.content) : json,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new GatewayUnavailableError(err instanceof Error ? err.message : String(err));
  }
}

async function readJson(res: Response): Promise<GatewayResponse> {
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

/** APIv3 client used by the web server. Returns the gateway's status and JSON body as-is. */
export async function callGateway(baseUrl: string, path: string, req: GatewayRequest, timeoutMs: number): Promise<GatewayResponse> {
  return readJson(await send(baseUrl, path, req, timeoutMs));
}

/**
 * A document's bytes, read whole within the time limit: the limit is for the gateway, not for the browser's own link.
 * A gateway that stalls or stops in the middle is unavailable, as for any call. Any answer but 200 is JSON, as everywhere.
 */
export async function openDocument(
  baseUrl: string,
  path: string,
  req: GatewayRequest,
  timeoutMs: number,
): Promise<GatewayResponse & { content?: Buffer }> {
  const res = await send(baseUrl, path, req, timeoutMs);
  if (res.status !== 200) return readJson(res);
  try {
    return { status: 200, body: undefined, headers: res.headers, content: Buffer.from(await res.arrayBuffer()) };
  } catch (err) {
    throw new GatewayUnavailableError(err instanceof Error ? err.message : String(err));
  }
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

/** A gateway login or refresh response as session data. */
export function toSession(body: LoginResponse, now: number, createdAt = now): SessionData {
  const { permissions, ...user } = body.user;
  return {
    accessToken: body.accessToken,
    refreshToken: body.refreshToken,
    accessExpiresAt: now + body.expiresIn * 1000,
    user,
    permissions,
    createdAt,
  };
}

/** Refresh this long before the access token expires. */
export const REFRESH_EARLY_MS = 60_000;
/**
 * How long a refresh result is shared with other requests that present the same token: one that read the session just
 * before the new tokens were stored, or any, if storing them failed. Longer than a request can go on with the old
 * token: a refresh, a file call and its retry (10 s + 30 s + 30 s).
 */
const SHARE_MS = 90_000;

type GatewayCall = (path: string, req: GatewayRequest) => Promise<GatewayResponse>;

/**
 * Refreshes tokens at the gateway. Refresh tokens rotate and a reused one revokes the session, so
 * concurrent requests from one browser must not each refresh: requests presenting the same refresh
 * token share one call, and its result for a short while afterwards.
 */
export class TokenRefresher {
  private readonly recent = new Map<string, { at: number; result: Promise<LoginResponse | undefined> }>();

  constructor(private readonly now: () => number) {}

  refresh(refreshToken: string, call: GatewayCall): Promise<LoginResponse | undefined> {
    const now = this.now();
    for (const [token, entry] of this.recent) if (now - entry.at > SHARE_MS) this.recent.delete(token);
    const shared = this.recent.get(refreshToken);
    if (shared) return shared.result;
    const result = call("/api/v3/auth/refresh", { method: "POST", body: { refreshToken } }).then((res) => {
      const parsed = res.status === 200 ? LoginResponse.safeParse(res.body) : undefined;
      return parsed?.success ? parsed.data : undefined;
    });
    this.recent.set(refreshToken, { at: now, result });
    // A gateway that couldn't be reached gave no result: the next request asks again.
    result.catch(() => this.recent.delete(refreshToken));
    return result;
  }
}

/**
 * Runs a gateway call with a valid access token:
 *   - refreshes first when the token expires within a minute;
 *   - on a 401, refreshes once and retries;
 *   - when a refresh fails, ends the session and returns undefined (the caller answers 401).
 *
 * The session was read when the request began. An upload's body can take minutes, and another request of the same
 * browser may have refreshed since. So the stored session is read again before each refresh, and newer tokens in it
 * are used as they are. New tokens are stored at once, not when the request ends: by then they may be old.
 */
export async function withFreshToken<T extends GatewayResponse>(
  ctx: Context,
  deps: { sessions: SessionStore; idleMs: number; refresher: TokenRefresher; now: () => number; call: GatewayCall },
  run: (accessToken: string) => Promise<T>,
): Promise<T | undefined> {
  const loaded = ctx.session as unknown as (SessionData & { externalKey: string }) | null;
  if (!loaded?.accessToken) return undefined;
  const key = loaded.externalKey;
  let held: SessionData = loaded;
  const due = () => held.accessExpiresAt - deps.now() < REFRESH_EARLY_MS;

  const refresh = async (): Promise<boolean> => {
    const stored = (await deps.sessions.get(key)) as SessionData | undefined;
    // Signed out or expired meanwhile. ctx.session stays: null would clear the cookie, by now perhaps the next sign-in's.
    if (!stored) return false;
    const replaced = stored.refreshToken !== held.refreshToken;
    held = stored;
    if (replaced && !due()) return true;
    const tokens = await deps.refresher.refresh(held.refreshToken, deps.call);
    if (!tokens) {
      ctx.session = null;
      return false;
    }
    held = toSession(tokens, deps.now(), held.createdAt);
    return deps.sessions.set(key, held, deps.idleMs, { onlyIfExists: true });
  };

  if (due() && !(await refresh())) return undefined;

  let res = await run(held.accessToken);
  if (res.status === 401) {
    if (!(await refresh())) return undefined;
    res = await run(held.accessToken);
    if (res.status === 401) {
      ctx.session = null;
      return undefined;
    }
  }
  return res;
}
