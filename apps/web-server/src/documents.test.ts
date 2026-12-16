import { once } from "node:events";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import request from "supertest";
import { FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { createApp } from "./app.js";
import { MemorySessionStore } from "./session.js";
import { BIG, browser, collectingLogger, DOCUMENT, makeConfig, signedIn, startFakeGateway, type FakeGateway } from "./test-gateway.js";

/** The app on a real port, with a signed-in cookie, for what supertest cannot do: raw sockets and slow readers. */
async function live(config: ReturnType<typeof makeConfig>, logger?: Parameters<typeof createApp>[0]["logger"]) {
  const server = createServer(createApp({ config, sessions: new MemorySessionStore(), logger }).callback()).listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const login = await fetch(`http://127.0.0.1:${port}/bff/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "coordinator", password: "pw" }),
  });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return {
    port,
    cookie,
    origin: `http://127.0.0.1:${port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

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
    for (const path of [UPLOAD, `${UPLOAD}/`, UPLOAD.replace("documents", "Documents"), UPLOAD.replace("/bff", "/BFF")]) {
      const res = await upload(b, "{}", type, path);
      expect(res.status).toBe(415);
      expect(res.body.error).toEqual({ code: "unsupported_media_type", message: WRONG_FILE_TYPE });
    }
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(0);
  });

  it("every other change still takes JSON only", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    for (const path of ["/bff/api/transactions", "/bff/api/transactions/t-1/checklist", "/bff/api/transactions/t-1/documents/d-1/review", "/bff/logout", "/BFF/api/transactions", "/BFF/logout"]) {
      const res = await upload(b, DOCUMENT, "application/pdf", path);
      expect(res.status).toBe(415);
      expect(res.body.error.message).toBe("Send JSON");
    }
    expect((await b.put(UPLOAD).type("application/pdf").send(DOCUMENT)).status).toBe(415);
    for (const res of [await b.post("/BFF/api/transactions").type("text/plain").send("{}"), await b.post(UPLOAD.replace("/bff", "/BFF")).type("text/plain").send("{}")]) {
      expect(res.status).toBe(415);
    }
    expect(gw.seen.filter((s) => s.method === "POST" && !s.url.includes("/auth"))).toEqual([]);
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

  it("waits longer for a document to open than for anything else", async () => {
    const { b } = await signedIn(makeConfig(gw.url, { GATEWAY_TIMEOUT_MS: "150" }));
    gw.fileDelayMs = 400;
    const res = await b.get(CONTENT).responseType("blob");
    expect(res.status).toBe(200);
    expect((res.body as Buffer).equals(DOCUMENT)).toBe(true);
  });

  it("answers 502 when the gateway stalls, or stops, in the middle of the file", async () => {
    const { b } = await signedIn(makeConfig(gw.url, { GATEWAY_FILE_TIMEOUT_MS: "300" }));
    for (const id of ["stalls", "cut"]) {
      const res = await b.get(`${UPLOAD}/${id}/content`);
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("gateway_unavailable");
    }
  });

  it("gives every byte to a browser that reads more slowly than the file limit", async () => {
    const app = await live(makeConfig(gw.url, { GATEWAY_FILE_TIMEOUT_MS: "400" }));
    const res = await fetch(`${app.origin}${UPLOAD}/big/content`, { headers: { cookie: app.cookie } });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 1000));
    expect(Buffer.from(await res.arrayBuffer()).equals(BIG)).toBe(true);
    app.close();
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

describe("a request that breaks the HTTP rules", () => {
  it("logs none of the packet: not the file, its name, nor the cookie", async () => {
    const { logger, lines } = collectingLogger();
    const app = await live(makeConfig(gw.url), logger);
    const socket = connect(app.port, "127.0.0.1");
    await once(socket, "connect");
    const chunk = "marker-in-the-file!!"; // 20 bytes
    socket.write(
      [
        `POST ${UPLOAD}?item=loan_approval HTTP/1.1`,
        "Host: x",
        `Cookie: ${app.cookie}`,
        "Content-Type: application/pdf",
        "X-File-Name: marker-name.pdf",
        "Transfer-Encoding: chunked",
        "",
        `14\r\n${chunk}\r\n`,
        "zz\r\n", // not a chunk size
      ].join("\r\n"),
    );
    socket.on("error", () => undefined);
    await new Promise((r) => setTimeout(r, 500)); // the server answers and drops the connection, or waits: either way, it has logged by now
    socket.destroy();
    const log = lines.join("\n");
    for (const secret of ["marker-in-the-file", "marker-name", app.cookie.split("=")[1]!.slice(0, 20)]) expect(log).not.toContain(secret);
    app.close();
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
