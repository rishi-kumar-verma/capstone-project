// Demo steps done over the web server's API, for tests that start further along the flow.
import { isoDate } from "./dates";
import { pdfFile } from "./documents";

interface AgentRecord {
  id: string;
  name: string;
  email: string;
  license: { state: string; number: string; expiresOn: string; status: string };
}

interface ListingRecord {
  id: string;
  offers: { id: string }[];
}

interface TransactionRecord {
  id: string;
  propertyAddress: string;
  milestones: { id: string; title: string }[];
}

interface FileRecord {
  items: { type: string; signedBy: string[]; versions: { id: string; signers: { id: string }[] }[] }[];
}

const RILEY = { name: "Riley Agent", email: "agent@brokerflow.example" };

/** Signs in for cy.request (the session cookie) without the login page. */
export function apiLogin(username: string) {
  return cy.env(["DEMO_USER_PASSWORD"], { log: false }).then(({ DEMO_USER_PASSWORD: password }) => {
    cy.request({ method: "POST", url: "/bff/login", body: { username, password: String(password) }, log: false });
  });
}

export function apiLogout() {
  // The web server takes only JSON on POST, as the app sends it.
  return cy.request("POST", "/bff/logout", {});
}

/**
 * Signs out from the Transactions list and signs in as someone else: the next sign-in returns to the page
 * the last user was on, and every role can open the list.
 */
export function switchUser(username: string) {
  cy.get('nav[aria-label="Main"]').contains("a", "Transactions").click();
  cy.contains("h1", "Transactions");
  cy.logout();
  cy.login(username);
}

/** An onboarded agent with a pending license, unique to this run, as the office manager. */
export function onboardByApi(): Cypress.Chainable<AgentRecord> {
  const tag = Date.now().toString(36);
  apiLogin("office");
  return cy
    .request<{ items: { id: string; name: string }[] }>("/bff/api/offices")
    .then(({ body }) =>
      cy.request<AgentRecord>("POST", "/bff/api/agents", {
        name: `Ira Agent ${tag}`,
        email: `ira-${tag}@example.com`,
        officeId: body.items.find((o) => o.name === "Uptown")!.id,
        license: { state: "TX", number: `TX-${tag.toUpperCase()}`, expiresOn: "2030-12-31" },
      }),
    )
    .then(({ body }) => apiLogout().then(() => body));
}

/** Riley onboarded at Downtown with a verified license (demo steps 1-2), unless already so. */
export function ensureRileyVerified() {
  apiLogin("office");
  cy.request<{ items: AgentRecord[] }>(`/bff/api/agents?q=${encodeURIComponent(RILEY.email)}`)
    .then(({ body }) => {
      const found = body.items.find((a) => a.email === RILEY.email);
      if (found) return cy.wrap(found);
      return cy
        .request<{ items: { id: string; name: string }[] }>("/bff/api/offices")
        .then(({ body: offices }) =>
          cy.request<AgentRecord>("POST", "/bff/api/agents", {
            ...RILEY,
            officeId: offices.items.find((o) => o.name === "Downtown")!.id,
            license: { state: "TX", number: "TX-0600001", expiresOn: "2030-12-31" },
          }),
        )
        .its("body");
    })
    .then((agent: AgentRecord) => {
      if (agent.license.status !== "rejected") return cy.wrap(agent);
      const { state, number } = agent.license;
      return cy.request<AgentRecord>("PUT", `/bff/api/agents/${agent.id}/license`, { state, number, expiresOn: "2030-12-31" }).its("body");
    })
    .then((agent: AgentRecord) => {
      apiLogout();
      if (agent.license.status !== "pending") return;
      apiLogin("broker");
      cy.request("POST", `/bff/api/agents/${agent.id}/license/verify`, {});
      apiLogout();
    });
}

/**
 * Riley's listing at this street under contract, and the transaction opened from its accepted offer (demo steps 3-7).
 * Riley must be verified.
 */
export function openSaleByApi(street: string): Cypress.Chainable<{ listingId: string; transaction: TransactionRecord }> {
  apiLogin("agent");
  return cy
    .request<ListingRecord>("POST", "/bff/api/listings", {
      address: street,
      city: "Austin",
      state: "TX",
      postalCode: "78701",
      type: "single_family",
      sellerName: "Sam Seller",
      listPrice: 512000,
      agentEmail: RILEY.email,
    })
    .then(({ body }) => {
      cy.request("POST", `/bff/api/listings/${body.id}/publish`, {});
      return cy.request<ListingRecord>("POST", `/bff/api/listings/${body.id}/offers`, { buyerName: "Alex Buyer", amount: 500000 });
    })
    .then(({ body }) => {
      const offerId = body.offers[0].id;
      cy.request("POST", `/bff/api/offers/${offerId}/accept`, {});
      apiLogout();
      apiLogin("coordinator");
      return cy
        .request<TransactionRecord>("POST", "/bff/api/transactions/from-offer", { offerId, closingDate: isoDate(30) })
        .then((opened) => apiLogout().then(() => ({ listingId: body.id, transaction: opened.body })));
    });
}

/** Completes the milestones with these titles, in this order. */
export function completeMilestonesByApi({ id, milestones }: TransactionRecord, titles: string[]) {
  apiLogin("coordinator");
  for (const title of titles) {
    const milestone = milestones.find((m) => m.title === title)!;
    cy.request("POST", `/bff/api/transactions/${id}/milestones/${milestone.id}/complete`, {});
  }
  apiLogout();
}

/** Every document uploaded, signed and accepted, and the file approved (demo steps 10-13). */
export function approveFileByApi(transactionId: string) {
  const transaction = `/bff/api/transactions/${transactionId}`;
  apiLogin("coordinator");
  cy.request<FileRecord>("POST", `${transaction}/checklist`, {}).then(({ body }) => {
    for (const { type } of body.items) {
      cy.request({
        method: "POST",
        url: `${transaction}/documents?item=${type}`,
        headers: { "Content-Type": "application/pdf", "X-File-Name": `${type}.pdf` },
        body: pdfFile(type).contents.toString(),
      });
    }
  });
  cy.request<FileRecord>(`${transaction}/documents`).then(({ body }) => {
    for (const { type, versions } of body.items.filter((item) => item.signedBy.length > 0)) {
      cy.request<FileRecord>("POST", `${transaction}/documents/${versions[0].id}/signatures`, {}).then((sent) => {
        const { signers } = sent.body.items.find((item) => item.type === type)!.versions[0];
        for (const signer of signers) cy.request("POST", `${transaction}/signers/${signer.id}/sign`, {});
      });
    }
  });
  apiLogout();
  apiLogin("compliance");
  cy.request<FileRecord>(`${transaction}/documents`).then(({ body }) => {
    for (const { versions } of body.items) {
      cy.request("POST", `${transaction}/documents/${versions[0].id}/review`, { decision: "accepted" });
    }
  });
  cy.request("POST", `${transaction}/checklist/approve`, {});
  apiLogout();
}
