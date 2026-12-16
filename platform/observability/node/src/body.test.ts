import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "@jest/globals";
import { HealthService } from "@brokerflow/contracts";
import { BodyTooLargeError, createServiceApp, healthStatus, readBody } from "./index.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function listening(server: Server): Promise<string> {
  servers.push(server);
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Answers the body's length, or the error's status and message. */
function start(maxBytes?: number): Promise<string> {
  const server = createServer((req, res) => {
    readBody(req, maxBytes).then(
      (body) => res.end(String(body.length)),
      (err: BodyTooLargeError) => {
        res.statusCode = err.status;
        res.end(err.message);
      },
    );
  });
  return listening(server.listen(0));
}

/** A body sent in pieces, so it has no Content-Length. */
function chunked(pieces: number, size: number): RequestInit {
  let left = pieces;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left-- > 0) controller.enqueue(new Uint8Array(size));
      else controller.close();
    },
  });
  return { method: "POST", body, duplex: "half" } as RequestInit;
}

describe("readBody", () => {
  it("reads a whole body up to and including the limit", async () => {
    const url = await start(1000);
    expect(await (await fetch(url, { method: "POST", body: new Uint8Array(1000) })).text()).toBe("1000");
    expect(await (await fetch(url, chunked(10, 100))).text()).toBe("1000");
    expect(await (await fetch(url, { method: "POST" })).text()).toBe("0");
  });

  it("has no limit unless one is given", async () => {
    const url = await start();
    expect(await (await fetch(url, { method: "POST", body: new Uint8Array(200_000) })).text()).toBe("200000");
  });

  it("refuses a larger body, whether or not its length was declared", async () => {
    const url = await start(1000);
    for (const init of [{ method: "POST", body: new Uint8Array(1001) }, chunked(50, 100)]) {
      const res = await fetch(url, init);
      expect(res.status).toBe(413);
      expect(await res.text()).toBe("The request body is larger than 1000 bytes");
    }
    // The client got its answer, and the server still takes the next request.
    expect((await fetch(url, { method: "POST", body: "ok" })).status).toBe(200);
  });
});

describe("createServiceApp's body limit", () => {
  it("answers 413 above maxBodyBytes", async () => {
    const processor = new HealthService.Processor({ health: () => healthStatus("probe", "test") });
    const url = await listening(createServiceApp({ processor, maxBodyBytes: 100 }).listen(0));
    const res = await fetch(`${url}/thrift`, { method: "POST", body: new Uint8Array(101) });
    expect(res.status).toBe(413);
  });
});
