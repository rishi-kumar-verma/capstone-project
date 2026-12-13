import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "@jest/globals";
import { probeHealthz } from "./probe.js";

let server: Server | undefined;

/** Serves GET /healthz with the given status on a free loopback port; resolves to that port. */
async function serve(status: number): Promise<string> {
  server = createServer((req, res) => {
    res.statusCode = req.url === "/healthz" ? status : 404;
    res.end();
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return String((server.address() as AddressInfo).port);
}

afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
  server = undefined;
});

describe("probeHealthz", () => {
  it("passes (0) when /healthz answers 200", async () => {
    expect(await probeHealthz(await serve(200))).toBe(0);
  });

  it("fails (1) when /healthz answers an error", async () => {
    expect(await probeHealthz(await serve(503))).toBe(1);
  });

  it("fails (1) when nothing listens on the port", async () => {
    const port = await serve(200);
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
    expect(await probeHealthz(port)).toBe(1);
  });

  it("fails (1) without a port", async () => {
    expect(await probeHealthz(undefined)).toBe(1);
    expect(await probeHealthz("")).toBe(1);
  });
});
