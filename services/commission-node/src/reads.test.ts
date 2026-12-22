import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "@jest/globals";
import { common, property, PropertyService, transaction, TransactionService } from "@brokerflow/contracts";
import { createServiceApp, type ThriftProcessor } from "@brokerflow/observability";
import { int64, offerReader, transactionReader, type RequestContext } from "./reads.js";

const { TransactionStatus } = transaction;

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections(); // one of them never gets its answer
  server?.close();
  server = undefined;
});

const rc = new common.RequestContext({
  requestId: "r-1",
  userId: "u-finance",
  role: "finance",
  email: "finance@brokerflow.example",
  scope: "all",
  correlationId: "c-1",
});

/** Serves a fake service on a free port. */
async function serve(processor: ThriftProcessor): Promise<string> {
  server = createServiceApp({ processor }).listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
}

const sale = (status: number, offerId?: string) =>
  new transaction.Transaction({
    id: "0a1b2c3d-0000-4000-8000-000000000001",
    propertyAddress: "12 Harbour St",
    office: "Downtown",
    coordinatorId: "u-coordinator",
    acceptedDate: "2027-01-04",
    closingDate: "2027-02-15",
    status,
    parties: [],
    milestones: [],
    summary: new transaction.TransactionSummary({ total: 0, done: 0, atRisk: 0, overdue: 0 }),
    createdAt: "2027-01-04T10:00:00Z",
    offerId,
  });

const transactionGo = (getTransaction: (c: RequestContext, id: string) => Promise<unknown>) =>
  serve(new TransactionService.Processor({ getTransaction: (c: RequestContext, id: string) => getTransaction(c, id) }));

const offerWithListing = () =>
  new property.OfferWithListing({
    offer: new property.Offer({
      id: "o-1",
      listingId: "l-1",
      buyer: new property.Party({ name: "Alex Buyer" }),
      amount: new common.Money({ amountMinor: 50_000_000 as never, currency: "USD" }),
      status: property.OfferStatus.ACCEPTED,
      receivedAt: "2027-01-02T10:00:00Z",
    }),
    listing: new property.Listing({
      id: "l-1",
      property: new property.Property({ id: "pr-1", address: "12 Harbour St", city: "Springfield", state: "IL", postalCode: "62701", type: property.PropertyType.CONDO }),
      agent: new property.ListingAgent({ agentId: "a-1", name: "Riley Agent", email: "Riley.Agent@BrokerFlow.example", office: "Downtown" }),
      seller: new property.Party({ name: "Sam Seller" }),
      listPrice: new common.Money({ amountMinor: 52_000_000 as never, currency: "USD" }),
      status: property.ListingStatus.SOLD,
      offerCount: 1,
      createdAt: "2027-01-01T10:00:00Z",
      offers: [],
    }),
  });

const propertyGo = (getOffer: (c: RequestContext, id: string) => Promise<unknown>) =>
  serve(new PropertyService.Processor({ getOffer: (c: RequestContext, id: string) => getOffer(c, id) }));

const unavailable = (dependency: string) => ({ dependency, message: `${dependency} did not answer` });
const failure = (promise: Promise<unknown>) => promise.then(() => undefined, (err: unknown) => err);

describe("transactionReader", () => {
  it("reads a closed sale opened from an offer, under the caller's context", async () => {
    let seen: unknown;
    const url = await transactionGo(async (context, id) => {
      seen = { ...context, id };
      return sale(TransactionStatus.CLOSED, "o-1");
    });
    expect(await transactionReader(url)(rc, "T-1")).toEqual({
      id: "0a1b2c3d-0000-4000-8000-000000000001",
      address: "12 Harbour St",
      closed: true,
      offerId: "o-1",
    });
    expect(seen).toMatchObject({ id: "T-1", userId: "u-finance", requestId: "r-1", correlationId: "c-1" });
  });

  it("reads an active sale and one that was typed in", async () => {
    const url = await transactionGo(async () => sale(TransactionStatus.ACTIVE));
    expect(await transactionReader(url)(rc, "t-1")).toEqual({
      id: "0a1b2c3d-0000-4000-8000-000000000001",
      address: "12 Harbour St",
      closed: false,
      offerId: undefined,
    });
  });

  it("passes NotFound on", async () => {
    const url = await transactionGo(async (_c, id) => {
      throw new common.NotFound({ message: `transaction ${id} not found` });
    });
    const err = await failure(transactionReader(url)(rc, "t-9"));
    expect(err).toBeInstanceOf(common.NotFound);
    expect(err).toMatchObject({ message: "transaction t-9 not found" });
  });

  it("answers Unavailable when transaction-go can't be reached or doesn't answer in time", async () => {
    const down = await failure(transactionReader("http://127.0.0.1:1/thrift")(rc, "t-1"));
    expect(down).toBeInstanceOf(common.Unavailable);
    expect(down).toMatchObject(unavailable("transaction-go"));
    const url = await transactionGo(() => new Promise(() => undefined));
    expect(await failure(transactionReader(url, 50)(rc, "t-1"))).toMatchObject(unavailable("transaction-go"));
  });
});

describe("offerReader", () => {
  it("reads the price and the listing agent, under the caller's context", async () => {
    let seen: unknown;
    const url = await propertyGo(async (context, id) => {
      seen = { ...context, id };
      return offerWithListing();
    });
    expect(await offerReader(url)(rc, "o-1")).toEqual({
      amountMinor: 50_000_000,
      currency: "USD",
      agent: { id: "a-1", name: "Riley Agent", email: "Riley.Agent@BrokerFlow.example" },
    });
    expect(seen).toMatchObject({ id: "o-1", requestId: "r-1", correlationId: "c-1" });
  });

  it("passes NotFound on", async () => {
    const url = await propertyGo(async () => {
      throw new common.NotFound({ message: "offer not found" });
    });
    expect(await failure(offerReader(url)(rc, "o-9"))).toBeInstanceOf(common.NotFound);
  });

  it("answers Unavailable when property-go can't be reached", async () => {
    const down = await failure(offerReader("http://127.0.0.1:1/thrift")(rc, "o-1"));
    expect(down).toBeInstanceOf(common.Unavailable);
    expect(down).toMatchObject(unavailable("property-go"));
  });
});

describe("int64", () => {
  it("reads a number, a bigint and a missing value", () => {
    expect(int64(39_500)).toBe(39_500);
    expect(int64(BigInt(39_500))).toBe(39_500);
    expect(int64(undefined)).toBeNaN();
  });
});
