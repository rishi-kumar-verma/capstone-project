import { once } from "node:events";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import request from "supertest";
import { FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { createApp } from "./app.js";
import { MemorySessionStore } from "./session.js";
import { browser, collectingLogger, DOCUMENT, makeConfig, signedIn, startFakeGateway, type FakeGateway } from "./test-gateway.js";

const waitFor = async (done: () => boolean, ms = 3000) => {
  for (const start = Date.now(); !done(); await new Promise((r) => setTimeout(r, 20))) {
    if (Date.now() - start > ms) throw new Error("still waiting");
  }
};

const UPLOAD = "/bff/api/transactions/t-1/documents";
const CONTENT = `${UPLOAD}/d-1/content`;

let gw: FakeGateway;
beforeAll(async () => {
  gw = await startFakeGateway();
});
afterAll(() => gw.close());
beforeEach(() => {
  gw.seen.length = 0;
  gw.refreshWorks = true;
  gw.fileDelayMs = 0;
});

type Browser = ReturnType<typeof browser>;
const upload = (b: Browser, body: Buffer | string = DOCUMENT, type = "application/pdf", path = UPLOAD) =>
  b
    .post(`${path}?item=loan_approval`)
    // As browsers send it. Otherwise Node closes the connection with an early answer, and the client sees a reset.
    .set("Connection", "keep-alive")
    .set("Content-Type", type)
    .set("X-File-Name", "deal%20%F0%9F%8F%A0.pdf")
    .send(body);

describe("uploading a document", () => {
  it("forwards the bytes, the type, the name and the item", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const res = await upload(b);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ type: "application/pdf", name: "deal%20%F0%9F%8F%A0.pdf", content: DOCUMENT.toString("base64") });
    const [seen] = gw.calls("/api/v3/transactions/t-1/documents");
    expect(seen).toMatchObject({ method: "POST", url: "/api/v3/transactions/t-1/documents?item=loan_approval", auth: expect.stringMatching(/^Bearer at-/) });
    expect(seen!.correlationId).toBe(res.headers["x-correlation-id"]);
  });

  it("sends the same bytes again after refreshing the access token", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.validAccess.clear();
    const res = await upload(b);
    expect(res.status).toBe(200);
    expect(res.body.content).toBe(DOCUMENT.toString("base64"));
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(2);
  });

  it.each(["application/json", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain"])("refuses the type %s", async (type) => {
    const { b } = await signedIn(makeConfig(gw.url));
    // The router also takes these spellings of the path, so the guard must too.
    for (const path of [UPLOAD, `${UPLOAD}/`, UPLOAD.replace("documents", "Documents")]) {
      const res = await upload(b, "{}", type, path);
      expect(res.status).toBe(415);
      expect(res.body.error).toEqual({ code: "unsupported_media_type", message: WRONG_FILE_TYPE });
    }
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(0);
  });

  it("every other change still takes JSON only", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    for (const path of ["/bff/api/transactions", "/bff/api/transactions/t-1/checklist", "/bff/api/transactions/t-1/documents/d-1/review", "/bff/logout"]) {
      const res = await upload(b, DOCUMENT, "application/pdf", path);
      expect(res.status).toBe(415);
      expect(res.body.error.message).toBe("Send JSON");
    }
    expect((await b.put(UPLOAD).type("application/pdf").send(DOCUMENT)).status).toBe(415);
  });

  it("refuses more than 10 MB without calling the gateway", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const res = await upload(b, Buffer.alloc(MAX_DOCUMENT_BYTES + 1));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: { code: "file_too_large", message: FILE_TOO_LARGE }, requestId: expect.any(String) });
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(0);
  });

  it("checks the session before the body arrives", async () => {
    const server = createServer(createApp({ config: makeConfig(gw.url), sessions: new MemorySessionStore() }).callback()).listen(0, "127.0.0.1");
    await once(server, "listening");
    const req = httpRequest({
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      method: "POST",
      path: UPLOAD,
      headers: { "Content-Type": "application/pdf", "Content-Length": 1000 },
    });
    req.flushHeaders(); // and never a body
    const [res] = (await once(req, "response")) as [IncomingMessage];
    expect(res.statusCode).toBe(401);
    req.destroy();
    server.closeAllConnections();
    server.close();
  });

  it("waits longer for a file than for anything else", async () => {
    const { b } = await signedIn(makeConfig(gw.url, { GATEWAY_TIMEOUT_MS: "150" }));
    gw.fileDelayMs = 400;
    expect((await upload(b)).status).toBe(200);
  });
});

describe("opening a document", () => {
  it("streams the bytes with the headers that keep them a document", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const res = await b.get(CONTENT).responseType("blob");
    expect(res.status).toBe(200);
    expect((res.body as Buffer).equals(DOCUMENT)).toBe(true);
    expect(res.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-length": String(DOCUMENT.length),
      "content-disposition": 'inline; filename="deal.pdf"',
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
    expect(res.headers).not.toHaveProperty("x-internal");
  });

  it("refreshes the access token like any other call", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.validAccess.clear();
    const res = await b.get(CONTENT).responseType("blob");
    expect((res.body as Buffer).equals(DOCUMENT)).toBe(true);
  });

  it("answers errors as JSON, and 401 without a session", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const missing = await b.get(`${UPLOAD}/missing/content`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.message).toBe("document missing not found");
    expect((await browser(makeConfig(gw.url)).get(CONTENT)).status).toBe(401);
  });

  it("lets the gateway go when the browser goes away", async () => {
    const server = createServer(createApp({ config: makeConfig(gw.url), sessions: new MemorySessionStore() }).callback()).listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = await fetch(`${origin}/bff/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "coordinator", password: "pw" }),
    });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const before = gw.streamsClosed;
    const res = await fetch(`${origin}${UPLOAD}/stalls/content`, { headers: { cookie } });
    const reader = res.body!.getReader();
    await reader.read(); // the first bytes, and then the browser goes away
    await reader.cancel();
    await waitFor(() => gw.streamsClosed > before);
    server.closeAllConnections();
    server.close();
  });

  it("ends the answer when the gateway stops in the middle", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    // The promised 1000 bytes never come; the answer must fail, not wait for them.
    await expect(b.get(`${UPLOAD}/cut/content`).timeout({ deadline: 5000 })).rejects.toThrow(/aborted|socket hang up|ECONNRESET|parse/i);
  });

  it("answers 502 when the gateway is unreachable", async () => {
    const config = makeConfig(gw.url);
    const { b } = await signedIn(config);
    config.gatewayUrl = "http://127.0.0.1:1";
    for (const res of [await b.get(CONTENT), await upload(b)]) {
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("gateway_unavailable");
    }
  });
});

describe("bytes labelled as JSON", () => {
  it("are refused as the wrong type before they are read, and are not logged", async () => {
    const { logger, lines } = collectingLogger();
    const app = createApp({ config: makeConfig(gw.url), sessions: new MemorySessionStore(), logger });
    // Written as bytes: superagent would serialise a Buffer sent under a JSON type.
    const req = request(app.callback()).post(`${UPLOAD}?item=loan_approval`).set({ "Content-Type": "application/json", Connection: "keep-alive" });
    req.write(Buffer.from("%PDF-1.4 marker-in-the-file\u0000\u0001", "latin1"));
    const res = await req;
    expect(res.status).toBe(415);
    expect(res.body.error).toEqual({ code: "unsupported_media_type", message: WRONG_FILE_TYPE });
    expect(lines.join("\n")).not.toContain("marker-in-the-file");
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(0);
  });
});
