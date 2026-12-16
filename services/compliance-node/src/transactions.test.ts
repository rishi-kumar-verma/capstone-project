import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, it } from "@jest/globals";
import { common, transaction, TransactionService } from "@brokerflow/contracts";
import { createServiceApp, ThriftCallError } from "@brokerflow/observability";
import { transactionReader, type RequestContext } from "./transactions.js";

const { PartyRole, TransactionStatus } = transaction;

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections(); // one of them never gets its answer
  server?.close();
  server = undefined;
});

const rc = new common.RequestContext({
  requestId: "r-1",
  userId: "u-agent",
  role: "agent",
  email: "agent@brokerflow.example",
  scope: "own",
  correlationId: "c-1",
});

const sample = (status: number) =>
  new transaction.Transaction({
    id: "t-1",
    propertyAddress: "12 Harbour St",
    office: "Downtown",
    coordinatorId: "u-coordinator",
    acceptedDate: "2027-01-04",
    closingDate: "2027-02-15",
    status,
    parties: [
      new transaction.Party({ role: PartyRole.LISTING_AGENT, name: "Riley Agent", email: "agent@brokerflow.example" }),
      new transaction.Party({ role: PartyRole.SELLER, name: "Sam Seller" }),
      new transaction.Party({ role: PartyRole.BUYER, name: "Alex Buyer", email: "alex@example.com" }),
      new transaction.Party({ role: PartyRole.LENDER, name: "First Bank" }),
    ],
    milestones: [],
    summary: new transaction.TransactionSummary({ total: 0, done: 0, atRisk: 0, overdue: 0 }),
    createdAt: "2027-01-04T10:00:00Z",
  });

/** A transaction-go that answers getTransaction with this. */
async function start(getTransaction: (rc: RequestContext, id: string) => Promise<unknown>): Promise<string> {
  server = createServiceApp({ processor: new TransactionService.Processor({ getTransaction: (c: RequestContext, id: string) => getTransaction(c, id) }) }).listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
}

it("reads what the rules need: only buyers and sellers sign, and emails stay behind", async () => {
  const url = await start(async () => sample(TransactionStatus.ACTIVE));
  expect(await transactionReader(url)(rc, "t-1")).toEqual({
    active: true,
    address: "12 Harbour St",
    closingDate: "2027-02-15",
    parties: [
      { role: "seller", name: "Sam Seller" },
      { role: "buyer", name: "Alex Buyer" },
    ],
  });
});

it.each([
  ["closed", TransactionStatus.CLOSED],
  ["cancelled", TransactionStatus.CANCELLED],
])("a %s transaction is not active", async (_name, status) => {
  const url = await start(async () => sample(status));
  expect((await transactionReader(url)(rc, "t-1")).active).toBe(false);
});

it("asks under the caller's context, so transaction-go applies their scope", async () => {
  let seen: unknown;
  const url = await start(async (context, id) => {
    seen = { ...context, id };
    throw new common.NotFound({ message: `transaction ${id} not found` });
  });
  await expect(transactionReader(url)(rc, "t-1")).rejects.toBeInstanceOf(common.NotFound);
  expect(seen).toMatchObject({ id: "t-1", userId: "u-agent", scope: "own", email: "agent@brokerflow.example", requestId: "r-1", correlationId: "c-1" });
});

it("gives up after its timeout", async () => {
  const url = await start(() => new Promise(() => undefined));
  await expect(transactionReader(url, 50)(rc, "t-1")).rejects.toBeInstanceOf(ThriftCallError);
});
