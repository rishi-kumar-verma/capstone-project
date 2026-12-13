import { isoDate } from "../support/dates";

// What each role sees: the permission matrix (platform/security/permissions.json) in the UI.
const nav = () => cy.get('nav[aria-label="Main"]');

/** Creates a transaction through the web server with the signed-in user's session. */
function createTransaction(address: string, withAgent: boolean) {
  const parties = [
    { role: "buyer", name: "Alex Buyer", email: "alex@example.com" },
    { role: "seller", name: "Sam Seller" },
    ...(withAgent ? [{ role: "buyer_agent", name: "Riley Agent", email: "agent@brokerflow.example" }] : []),
  ];
  return cy
    .request("POST", "/bff/api/transactions", {
      propertyAddress: address,
      office: "Downtown",
      acceptedDate: isoDate(0),
      closingDate: isoDate(45),
      parties,
    })
    .its("status")
    .should("eq", 201);
}

describe("roles", () => {
  it("finance reads transactions but cannot open one", () => {
    cy.login("finance");
    nav().contains("a", "Transactions");
    nav().contains("a", "New transaction").should("not.exist");
    cy.contains("a", "New transaction").should("not.exist");
    cy.visit("/transactions/new");
    cy.contains("Your role can't open new transactions.");
  });

  it("an agent opens transactions as their own agent and sees only those", () => {
    const marker = `Agent ${Date.now() % 100000}`;
    cy.login("coordinator");
    createTransaction(`1 ${marker} Rd`, true);
    createTransaction(`2 ${marker} Rd`, false);
    cy.logout();

    cy.login("agent");
    nav().contains("a", "New transaction").click();
    // The form starts with the agent as buyer's agent: an agent may only open their own transactions.
    cy.get("#f-parties-2-role").should("have.value", "buyer_agent");
    cy.get("#f-parties-2-name").should("have.value", "Riley Agent");
    cy.get("#f-parties-2-email").should("have.value", "agent@brokerflow.example");

    cy.visit(`/transactions?q=${encodeURIComponent(marker)}`);
    cy.contains("tr", `1 ${marker} Rd`);
    cy.contains("tr", `2 ${marker} Rd`).should("not.exist");
    cy.get("tbody tr").should("have.length", 1);
  });

  it("only office managers, brokers and admins see System", () => {
    cy.login("admin");
    nav().contains("a", "System").click();
    cy.contains("h1", "System");
    cy.contains("transaction-go");
    cy.logout();
    cy.login("coordinator");
    nav().contains("a", "System").should("not.exist");
  });
});
