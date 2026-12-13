// Calls every IDL function on the running services (inside the compose network):
//   podman compose --profile tests run --rm contract-tests
// A normal reply or a declared exception conforms; an application error or a transport error does not.
import { afterAll, describe, expect, test } from "@jest/globals";
import { callThrift, type ServiceModule } from "@brokerflow/observability";
import { buildPlan, serviceModule, type Idl } from "./plan.js";
import { currentIdl } from "./idl.js";

const idl: Idl = new Map([...currentIdl()].map(([file, json]) => [file.replace(/\.json$/, ""), json]));

describe("services conform to the IDL", () => {
  const outcomes: Record<string, string> = {};
  afterAll(() => console.log(Object.entries(outcomes).map(([call, outcome]) => `${call}: ${outcome}`).join("\n")));

  for (const call of buildPlan(idl)) {
    test(`${call.service}.${call.method} at ${new URL(call.url).host}`, async () => {
      let outcome: string;
      try {
        await callThrift(
          serviceModule(call.service) as ServiceModule<Record<string, (...args: unknown[]) => Promise<unknown>>>,
          call.url,
          (client) => client[call.method]!(...call.args),
          { timeoutMs: 5000, requestId: `conformance-${call.method}` },
        );
        outcome = "reply";
      } catch (err) {
        const declared = call.declared.find(({ cls }) => err instanceof cls);
        outcome = declared ? `declared exception ${declared.name}` : `${(err as Error)?.name ?? typeof err}: ${(err as Error)?.message ?? String(err)}`;
      }
      outcomes[`${call.service}.${call.method}`] = outcome;
      expect(outcome).toMatch(/^(reply|declared exception)/);
    });
  }
});
