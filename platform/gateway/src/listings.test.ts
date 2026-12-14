import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common, property } from "@brokerflow/contracts";
import { int64, toMoney } from "./mappers/listings.js";
import { authFor, makeApp, registerBody } from "./test-helpers.js";

describe("money", () => {
  test("dollars cross REST, cents cross Thrift", () => {
    expect(int64(51_200_000)).toBe(51_200_000);
    expect(int64({ toNumber: () => 42 })).toBe(42);
    expect(int64(7n)).toBe(7);
    expect(toMoney(512000)).toMatchObject({ amountMinor: 51_200_000, currency: "USD" });
  });
});

describe("listings", () => {
  test("GET /listings maps the filter, the scope and the listings in dollars", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/listings?status=under_contract&q=harbour").set(await authFor("agent"));
    expect(res.status).toBe(200);
    const [rc, filter] = clients.property.listListings.mock.calls[0]!;
    expect(rc).toMatchObject({ role: "agent", scope: "own", email: "agent@brokerflow.example" });
    expect(filter).toMatchObject({ status: property.ListingStatus.UNDER_CONTRACT, query: "harbour" });
    expect(res.body.items[0]).toEqual({
      id: "l-1",
      property: { id: "p-1", address: "12 Harbour St", city: "Austin", state: "TX", postalCode: "78701", type: "single_family", bedrooms: 3, bathrooms: 2.5 },
      agent: { agentId: "a-1", name: "Riley Agent", email: "agent@brokerflow.example", office: "Downtown" },
      seller: { name: "Sam Seller" },
      listPrice: 512000,
      status: "active",
      offerCount: 1,
      createdAt: "2027-01-05T09:00:00Z",
      publishedAt: "2027-01-05T10:00:00Z",
      offers: [],
    });
  });

  test("POST /listings converts dollars to cents; 201 with the draft", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app).post("/api/v3/listings").set(await authFor("agent")).send(registerBody());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "draft", offerCount: 0, offers: [] });
    const [, req] = clients.property.registerProperty.mock.calls[0]!;
    expect(req).toMatchObject({ address: "12 Harbour St", type: property.PropertyType.SINGLE_FAMILY, bedrooms: 3, agentEmail: "agent@brokerflow.example" });
    expect(req.listPrice).toMatchObject({ amountMinor: 51_200_000, currency: "USD" });
    expect(req.seller).toMatchObject({ name: "Sam Seller" });
    expect(audits()).toEqual([]);
  });

  test("an agent lists only as themselves", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/listings")
      .set(await authFor("agent"))
      .send({ ...registerBody(), agentEmail: "casey@brokerflow.example" });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "agentEmail", message: "You can only list your own properties." }]);
    expect(clients.property.registerProperty).not.toHaveBeenCalled();
    expect(audits()).toEqual([expect.objectContaining({ action: "listing.register", outcome: "failure", details: { status: "400" } })]);

    const staff = await request(app)
      .post("/api/v3/listings")
      .set(await authFor("office_manager"))
      .send({ ...registerBody(), agentEmail: "casey@brokerflow.example" });
    expect(staff.status).toBe(201);
  });

  test("GET /listings/:id carries the offers", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/listings/l-1").set(await authFor("coordinator"));
    expect(res.status).toBe(200);
    expect(clients.property.getListing.mock.calls[0]![1]).toBe("l-1");
    expect(res.body.offers).toEqual([
      { id: "o-1", listingId: "l-1", buyer: { name: "Alex Buyer", email: "alex@example.com" }, amount: 500000, status: "received", receivedAt: "2027-01-05T11:00:00Z" },
    ]);
  });

  test("a refused publish answers 409 with the reason and is recorded", async () => {
    const { app, clients, audits } = makeApp();
    clients.property.publishListing.mockRejectedValueOnce(new common.Conflict({ message: "Riley Agent's license is not verified." }));
    const res = await request(app).post("/api/v3/listings/l-1/publish").set(await authFor("agent")).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("Riley Agent's license is not verified.");
    expect(audits()).toEqual([
      expect.objectContaining({ action: "listing.publish", outcome: "failure", resourceType: "listing", resourceId: "l-1", details: { status: "409" } }),
    ]);
  });

  test("publishing while backoffice-go is down answers 503 naming it", async () => {
    const { app, clients } = makeApp();
    clients.property.publishListing.mockRejectedValueOnce(new common.Unavailable({ message: "backoffice-go did not answer", dependency: "backoffice-go" }));
    const res = await request(app).post("/api/v3/listings/l-1/publish").set(await authFor("office_manager")).send({});
    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({ code: "service_unavailable", message: "Can't reach backoffice-go right now. Try again." });
  });

  test("POST /listings/:id/offers records an offer in cents", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/listings/l-1/offers")
      .set(await authFor("agent"))
      .send({ buyerName: "Alex Buyer", buyerEmail: "", amount: 500000 });
    expect(res.status).toBe(200);
    const [, req] = clients.property.recordOffer.mock.calls[0]!;
    expect(req).toMatchObject({ listingId: "l-1", buyer: { name: "Alex Buyer", email: null } });
    expect(req.amount).toMatchObject({ amountMinor: 50_000_000, currency: "USD" });
  });

  test("an offer on another agent's listing is not found", async () => {
    const { app, clients } = makeApp();
    clients.property.recordOffer.mockRejectedValueOnce(new common.NotFound({ message: "listing not found" }));
    const res = await request(app).post("/api/v3/listings/l-9/offers").set(await authFor("agent")).send({ buyerName: "Alex", amount: 1 });
    expect(res.status).toBe(404);
  });
});
