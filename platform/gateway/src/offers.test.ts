import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common, property, transaction } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { authFor, makeApp, sampleOfferWithListing, sampleTransaction } from "./test-helpers.js";

describe("deciding offers", () => {
  test("accepting answers the listing under contract", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).post("/api/v3/offers/o-1/accept").set(await authFor("agent")).send({});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("under_contract");
    expect(clients.property.acceptOffer.mock.calls[0]![0]).toMatchObject({ scope: "own" });
    expect(clients.property.acceptOffer.mock.calls[0]![1]).toBe("o-1");
  });

  test("rejecting without a reason sends 'Rejected'", async () => {
    const { app, clients } = makeApp();
    expect((await request(app).post("/api/v3/offers/o-1/reject").set(await authFor("agent")).send({})).status).toBe(200);
    expect((await request(app).post("/api/v3/offers/o-1/reject").set(await authFor("agent")).send({ reason: " Too low " })).status).toBe(200);
    expect(clients.property.rejectOffer.mock.calls.map((call) => call.slice(1))).toEqual([
      ["o-1", "Rejected"],
      ["o-1", "Too low"],
    ]);
  });

  test("a decided offer answers 409, recorded against the offer", async () => {
    const { app, clients, audits } = makeApp();
    clients.property.acceptOffer.mockRejectedValueOnce(new common.Conflict({ message: "This listing is not active." }));
    const res = await request(app).post("/api/v3/offers/o-2/accept").set(await authFor("agent")).send({});
    expect(res.status).toBe(409);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "offer.accept", outcome: "failure", resourceType: "offer", resourceId: "o-2", details: { status: "409" } }),
    ]);
  });
});

describe("ready to open", () => {
  test("lists accepted offers that have no transaction yet", async () => {
    const { app, clients } = makeApp();
    clients.property.listAcceptedOffers.mockResolvedValueOnce(
      new property.OfferPage({
        items: [sampleOfferWithListing({ id: "o-1" }), sampleOfferWithListing({ id: "o-2" })],
        page: new common.PageInfo({ page: 1, pageSize: 100, total: 2 }),
      }),
    );
    clients.transaction.transactionsForOffers.mockResolvedValueOnce({ "o-1": "t-1" });
    const res = await request(app).get("/api/v3/offers/ready-to-open").set(await authFor("coordinator"));
    expect(res.status).toBe(200);
    expect(clients.property.listAcceptedOffers.mock.calls[0]![1]).toMatchObject({ page: 1, pageSize: 100 });
    expect(clients.transaction.transactionsForOffers.mock.calls[0]![1]).toEqual(["o-1", "o-2"]);
    expect(res.body.items.map((i: { offer: { id: string } }) => i.offer.id)).toEqual(["o-2"]);
    expect(res.body.items[0]).toMatchObject({
      offer: { status: "accepted", amount: 500000, decidedAt: "2027-01-05T15:00:00Z" },
      listing: { status: "under_contract", property: { address: "12 Harbour St" }, offers: [] },
    });
  });

  test("with no accepted offers, transaction-go is not asked", async () => {
    const { app, clients } = makeApp();
    clients.property.listAcceptedOffers.mockResolvedValueOnce(
      new property.OfferPage({ items: [], page: new common.PageInfo({ page: 1, pageSize: 100, total: 0 }) }),
    );
    const res = await request(app).get("/api/v3/offers/ready-to-open").set(await authFor("coordinator"));
    expect(res.body).toEqual({ items: [] });
    expect(clients.transaction.transactionsForOffers).not.toHaveBeenCalled();
  });

  test("either service down → 503", async () => {
    const { app, clients } = makeApp();
    clients.transaction.transactionsForOffers.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    expect((await request(app).get("/api/v3/offers/ready-to-open").set(await authFor("coordinator"))).status).toBe(503);
  });

  test("GET /offers/:id reads one offer with its listing", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/offers/o-1").set(await authFor("coordinator"));
    expect(res.status).toBe(200);
    expect(clients.property.getOffer.mock.calls[0]![1]).toBe("o-1");
    expect(res.body.listing.agent.office).toBe("Downtown");
  });
});

describe("opening a transaction from an offer", () => {
  test("201 when it is created, with the idempotency key", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions/from-offer")
      .set(await authFor("coordinator"))
      .set("Idempotency-Key", "open-o-1")
      .send({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: "t-1", status: "active" });
    const [rc, req] = clients.transaction.createTransactionFromOffer.mock.calls[0]!;
    expect(rc).toMatchObject({ requestId: "open-o-1", scope: "all" });
    expect(req).toMatchObject({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(audits()).toEqual([]);
  });

  test("200 with the same transaction when the offer was already open", async () => {
    const { app, clients } = makeApp();
    clients.transaction.createTransactionFromOffer.mockResolvedValueOnce(
      new transaction.OpenedTransaction({ transaction: sampleTransaction(), created: false }),
    );
    const res = await request(app).post("/api/v3/transactions/from-offer").set(await authFor("coordinator")).send({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("t-1");
  });

  test("a bad body → 400; a refusal is recorded with the offer", async () => {
    const { app, clients, audits } = makeApp();
    const bad = await request(app).post("/api/v3/transactions/from-offer").set(await authFor("coordinator")).send({ offerId: "o-1", closingDate: "soon" });
    expect(bad.status).toBe(400);
    clients.transaction.createTransactionFromOffer.mockRejectedValueOnce(new common.Unavailable({ message: "property-go did not answer", dependency: "property-go" }));
    const down = await request(app).post("/api/v3/transactions/from-offer").set(await authFor("coordinator")).send({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(down.status).toBe(503);
    expect(down.body.error.message).toBe("Can't reach property-go right now. Try again.");
    expect(audits()).toEqual([
      expect.objectContaining({ action: "transaction.create", outcome: "failure", details: { offerId: "o-1", status: "400" } }),
      expect.objectContaining({ action: "transaction.create", outcome: "failure", details: { offerId: "o-1", status: "503" } }),
    ]);
  });
});
