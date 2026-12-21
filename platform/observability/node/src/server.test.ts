import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "@jest/globals";
import Koa from "koa";
import { listen } from "./server.js";

const servers: Server[] = [];
const signals = ["SIGINT", "SIGTERM"] as const;
const listenersBefore = new Map(signals.map((signal) => [signal, process.listeners(signal)]));

async function addressOf(server: Server): Promise<AddressInfo> {
  servers.push(server);
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
  return server.address() as AddressInfo;
}

afterEach(async () => {
  delete process.env.HOST;
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  // listen() registers shutdown handlers; remove only the ones these tests added.
  for (const signal of signals) {
    for (const listener of process.listeners(signal)) {
      if (!listenersBefore.get(signal)!.includes(listener)) process.removeListener(signal, listener);
    }
  }
});

describe("listen", () => {
  it("listens only on HOST when it is set", async () => {
    process.env.HOST = "127.0.0.1";
    expect((await addressOf(listen(new Koa(), 0))).address).toBe("127.0.0.1");
  });

  it("listens on every interface without HOST", async () => {
    expect(["::", "0.0.0.0"]).toContain((await addressOf(listen(new Koa(), 0))).address);
  });
});
