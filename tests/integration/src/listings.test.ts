import { describe, expect, it } from "@jest/globals";
import type { Agent, AuditEntry, Listing, ReadyToOpen, Transaction } from "@brokerflow/api-contracts";
import { ensureRileyVerified, gateway, isoDate, newAgent, newListing, officeId, RILEY, tokenFor } from "./client.js";

/** Polls until probe returns a value: the outbox relay delivers within about a second. */
async function eventually<T>(probe: () => Promise<T | undefined>, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`not seen within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const days = (n: number) => isoDate(new Date(Date.now() + n * 24 * 3600 * 1000));

async function onboard(): Promise<Agent> {
  const res = await gateway<Agent>("/agents", { token: await tokenFor("office"), body: newAgent(await officeId("Uptown")) });
  expect(res.status).toBe(201);
  return res.body;
}

describe("agents (demo steps 1-2)", () => {
  it("onboards an agent pending the broker's decision", async () => {
    const agent = await onboard();
    expect(agent).toMatchObject({ status: "onboarding", mayList: false, office: { name: "Uptown" }, license: { status: "pending" } });
    const read = await gateway<Agent>(`/agents/${agent.id}`, { token: await tokenFor("broker") });
    expect(read.body.license.number).toBe(agent.license.number);
  });

  it("keeps onboarding and verifying apart", async () => {
    const agent = await onboard();
    const brokerOnboards = await gateway("/agents", { token: await tokenFor("broker"), body: newAgent(await officeId("Uptown")) });
    expect(brokerOnboards.status).toBe(403);
    const managerVerifies = await gateway(`/agents/${agent.id}/license/verify`, { token: await tokenFor("office"), body: {} });
    expect(managerVerifies.status).toBe(403);
  });

  it("refuses a second agent with the same email, on the email field", async () => {
    const agent = await onboard();
    const again = await gateway("/agents", { token: await tokenFor("office"), body: { ...newAgent(await officeId("Uptown")), email: agent.email } });
    expect(again.status).toBe(400);
    expect(again.body.error.fields).toEqual([{ field: "email", message: "An agent with this email is already onboarded." }]);
  });

  it("a rejected license is corrected, then verified", async () => {
    const agent = await onboard();
    const broker = await tokenFor("broker");
    const rejected = await gateway<Agent>(`/agents/${agent.id}/license/reject`, { token: broker, body: { reason: "Number does not match the state register" } });
    expect(rejected.body.license).toMatchObject({ status: "rejected", rejectionReason: "Number does not match the state register", decidedBy: "u-broker" });

    const corrected = await gateway<Agent>(`/agents/${agent.id}/license`, {
      token: await tokenFor("office"),
      method: "PUT",
      body: { state: "TX", number: `${agent.license.number}-2`, expiresOn: agent.license.expiresOn },
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.license.status).toBe("pending");

    const verified = await gateway<Agent>(`/agents/${agent.id}/license/verify`, { token: broker, body: {} });
    expect(verified.body).toMatchObject({ status: "active", mayList: true, license: { status: "verified" } });
    const twice = await gateway(`/agents/${agent.id}/license/verify`, { token: broker, body: {} });
    expect(twice.status).toBe(409);
  });
});

describe("listing to transaction (demo steps 3-7)", () => {
  it("publishing waits for a verified license", async () => {
    const agent = await onboard();
    const office = await tokenFor("office");
    const draft = await gateway<Listing>("/listings", { token: office, body: newListing(agent.email) });
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ status: "draft", agent: { agentId: agent.id, office: "Uptown" } });

    const refused = await gateway(`/listings/${draft.body.id}/publish`, { token: office, body: {} });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(`${agent.name}'s license is not verified.`);

    await gateway(`/agents/${agent.id}/license/verify`, { token: await tokenFor("broker"), body: {} });
    const published = await gateway<Listing>(`/listings/${draft.body.id}/publish`, { token: office, body: {} });
    expect(published.status).toBe(200);
    expect(published.body.status).toBe("active");
  });

  it("an agent sees only their own listings", async () => {
    await ensureRileyVerified();
    const other = await onboard();
    const theirs = await gateway<Listing>("/listings", { token: await tokenFor("office"), body: newListing(other.email) });
    const riley = await tokenFor("agent");
    expect((await gateway(`/listings/${theirs.body.id}`, { token: riley })).status).toBe(404);
    const refused = await gateway("/listings", { token: riley, body: newListing(other.email) });
    expect(refused.status).toBe(400);
    expect(refused.body.error.fields).toEqual([{ field: "agentEmail", message: "You can only list your own properties." }]);
  });

  it("an agent lists, accepts an offer, and the coordinator opens the transaction once", async () => {
    await ensureRileyVerified();
    const riley = await tokenFor("agent");
    const body = newListing(RILEY.email);
    const draft = (await gateway<Listing>("/listings", { token: riley, body })).body;
    expect((await gateway(`/listings/${draft.id}/publish`, { token: riley, body: {} })).status).toBe(200);

    const offer = (buyerName: string, amount: number) => gateway<Listing>(`/listings/${draft.id}/offers`, { token: riley, body: { buyerName, buyerEmail: "alex@example.com", amount } });
    await offer("Blake Buyer", 505000);
    const withOffers = (await offer("Alex Buyer", 500000)).body;
    expect(withOffers.offers.map((o) => o.buyer.name)).toEqual(["Alex Buyer", "Blake Buyer"]);
    const alex = withOffers.offers[0]!;

    const accepted = await gateway<Listing>(`/offers/${alex.id}/accept`, { token: riley, body: {} });
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe("under_contract");
    expect(accepted.body.offers.find((o) => o.buyer.name === "Blake Buyer")).toMatchObject({ status: "rejected", decisionReason: "Another offer was accepted" });

    const coordinator = await tokenFor("coordinator");
    const ready = await gateway<ReadyToOpen>("/offers/ready-to-open", { token: coordinator });
    expect(ready.body.items.map((i) => i.offer.id)).toContain(alex.id);

    const tooSoon = await gateway("/transactions/from-offer", { token: coordinator, body: { offerId: alex.id, closingDate: days(7) } });
    expect(tooSoon.status).toBe(400);
    expect(tooSoon.body.error.fields.map((f: { field: string }) => f.field)).toEqual(["closingDate"]);

    const opened = await gateway<Transaction>("/transactions/from-offer", { token: coordinator, body: { offerId: alex.id, closingDate: days(30) } });
    expect(opened.status).toBe(201);
    expect(opened.body).toMatchObject({
      propertyAddress: `${body.address}, Austin, TX 78701`,
      office: "Downtown",
      acceptedDate: days(0),
      closingDate: days(30),
      offerId: alex.id,
    });
    expect(opened.body.parties.map((p) => p.role).sort()).toEqual(["buyer", "listing_agent", "seller"]);
    expect(opened.body.milestones).toHaveLength(6);

    const again = await gateway<Transaction>("/transactions/from-offer", { token: coordinator, body: { offerId: alex.id, closingDate: days(40) } });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(opened.body.id);
    const after = await gateway<ReadyToOpen>("/offers/ready-to-open", { token: coordinator });
    expect(after.body.items.map((i) => i.offer.id)).not.toContain(alex.id);

    // Riley is the listing agent, so the transaction is theirs to see.
    expect((await gateway(`/transactions/${opened.body.id}`, { token: riley })).status).toBe(200);

    const activity = await eventually(async () => {
      const res = await gateway<{ items: AuditEntry[] }>(`/transactions/${opened.body.id}/activity`, { token: coordinator });
      return res.body.items?.length ? res.body.items : undefined;
    });
    expect(activity[0]).toMatchObject({ action: "transaction.create", actorId: "u-coordinator", details: { offerId: alex.id } });
  });

  it("only an accepted offer becomes a transaction", async () => {
    await ensureRileyVerified();
    const riley = await tokenFor("agent");
    const draft = (await gateway<Listing>("/listings", { token: riley, body: newListing(RILEY.email) })).body;
    await gateway(`/listings/${draft.id}/publish`, { token: riley, body: {} });
    const received = (await gateway<Listing>(`/listings/${draft.id}/offers`, { token: riley, body: { buyerName: "Alex Buyer", amount: 480000 } })).body.offers[0]!;
    const res = await gateway("/transactions/from-offer", { token: await tokenFor("coordinator"), body: { offerId: received.id, closingDate: days(30) } });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("Only an accepted offer can become a transaction.");
  });
});
