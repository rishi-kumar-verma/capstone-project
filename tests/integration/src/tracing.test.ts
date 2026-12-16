import { randomUUID } from "node:crypto";
import { describe, expect, it } from "@jest/globals";
import { newTransaction } from "./client.js";
import { demoPassword, JAEGER_URL, WEB_URL } from "./env.js";
import { pdf } from "./files.js";

/** A minimal cookie jar for the web server's session cookies. */
class Browser {
  private cookies = new Map<string, string>();

  async fetch(path: string, init: { method?: string; body?: unknown; pdf?: Buffer; headers?: Record<string, string> } = {}) {
    const json = init.body === undefined ? undefined : JSON.stringify(init.body);
    const body = init.pdf ? new Uint8Array(init.pdf) : json;
    const res = await fetch(`${WEB_URL}${path}`, {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": init.pdf ? "application/pdf" : "application/json" }),
        ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...init.headers,
      },
      body,
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair!.indexOf("=");
      this.cookies.set(pair!.slice(0, at), pair!.slice(at + 1));
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  }
}

/** A span from Jaeger's v3 API (OTLP JSON), with its service name. */
interface FoundSpan {
  service: string;
  traceId: string;
  name: string;
  attributes: string[];
  values: string[];
}

interface OtlpTraces {
  result?: {
    resourceSpans: {
      resource: { attributes: { key: string; value: { stringValue?: string } }[] };
      scopeSpans: { spans: { traceId: string; name: string; attributes: { key: string; value?: { stringValue?: string } }[] }[] }[];
    }[];
  };
}

/** Spans of the traces tagged with this correlation id, once every service's part has arrived. */
async function findTrace(correlationId: string, services: string[], timeoutMs = 30_000): Promise<FoundSpan[]> {
  const deadline = Date.now() + timeoutMs;
  let spans: FoundSpan[] = [];
  while (Date.now() < deadline) {
    const query = new URLSearchParams({
      "query.service_name": "web-server",
      "query.start_time_min": new Date(Date.now() - 15 * 60_000).toISOString(),
      "query.start_time_max": new Date(Date.now() + 60_000).toISOString(),
      "query.attributes": JSON.stringify({ "brokerflow.correlation_id": correlationId }),
    });
    const res = await fetch(`${JAEGER_URL}/api/v3/traces?${query}`);
    if (res.ok) {
      const body = (await res.json()) as OtlpTraces;
      spans = (body.result?.resourceSpans ?? []).flatMap((rs) => {
        const service = rs.resource.attributes.find((a) => a.key === "service.name")?.value.stringValue ?? "";
        return rs.scopeSpans.flatMap((ss) =>
          ss.spans.map((s) => ({
            service,
            traceId: s.traceId,
            name: s.name,
            attributes: s.attributes.map((a) => a.key),
            values: s.attributes.map((a) => a.value?.stringValue ?? ""),
          })),
        );
      });
      if (services.every((service) => spans.some((s) => s.service === service))) return spans;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return spans;
}

describe("one trace from the browser's request to the database", () => {
  it("links web-server, gateway and transaction-go by the correlation id", async () => {
    const browser = new Browser();
    const signIn = await browser.fetch("/bff/login", { body: { username: "coordinator", password: demoPassword() } });
    expect(signIn.status).toBe(200);

    const correlationId = `it-${randomUUID()}`;
    const created = await browser.fetch("/bff/api/transactions", {
      body: newTransaction(),
      headers: { "X-Correlation-Id": correlationId, "Idempotency-Key": randomUUID() },
    });
    expect(created.status).toBe(201);

    const services = ["web-server", "gateway", "transaction-go"];
    const spans = await findTrace(correlationId, services);
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    expect([...new Set(spans.map((s) => s.service))]).toEqual(expect.arrayContaining(services));
    // The service's database work is part of the same trace.
    const dbSpans = spans.filter((s) => s.service === "transaction-go" && s.attributes.includes("db.system.name"));
    expect(dbSpans.length).toBeGreaterThan(0);
  });

  it("follows an upload through compliance-node to transaction-go", async () => {
    const browser = new Browser();
    await browser.fetch("/bff/login", { body: { username: "coordinator", password: demoPassword() } });
    const created = await browser.fetch("/bff/api/transactions", { body: newTransaction(), headers: { "Idempotency-Key": randomUUID() } });

    const correlationId = `it-${randomUUID()}`;
    const uploaded = await browser.fetch(`/bff/api/transactions/${created.body.id}/documents?item=loan_approval`, {
      pdf: pdf(`Traced ${correlationId}`),
      headers: { "X-Correlation-Id": correlationId, "X-File-Name": "secret-name.pdf" },
    });
    expect(uploaded.status).toBe(200);

    const services = ["web-server", "gateway", "compliance-node", "transaction-go"];
    const spans = await findTrace(correlationId, services);
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    expect([...new Set(spans.map((s) => s.service))]).toEqual(expect.arrayContaining(services));
    expect(spans.some((s) => s.service === "compliance-node" && s.attributes.includes("db.system.name"))).toBe(true);
    expect(JSON.stringify(spans)).not.toContain("secret-name");
  });
});
