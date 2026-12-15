import { isoDate } from "../support/dates";
import { ensureRileyVerified, onboardByApi, switchUser } from "../support/demo";

// Demo steps 3-7: an agent lists a property, publishes it, accepts an offer, and the coordinator opens the transaction.
describe("listing to transaction", () => {
  before(() => ensureRileyVerified());

  it("takes a listing from draft to an open transaction", () => {
    const street = `${Date.now() % 100000} Demo Street`;
    const line = `${street}, Austin, TX 78701`;

    cy.login("agent");
    cy.get('nav[aria-label="Main"]').contains("a", "Listings").click();
    cy.contains("a", "Register property").click();
    cy.contains("Riley Agent (agent@brokerflow.example)");
    cy.get("#f-address").type(street);
    cy.get("#f-city").type("Austin");
    cy.get("#f-state").type("TX");
    cy.get("#f-postalCode").type("78701");
    cy.get("#f-type").select("Single family");
    cy.get("#f-bedrooms").type("3");
    cy.get("#f-bathrooms").type("2");
    cy.get("#f-sellerName").type("Sam Seller");
    cy.get("#f-listPrice").type("512000");
    cy.contains("button", "Save draft").click();
    cy.contains("h1", line);
    cy.contains("Draft");

    cy.contains("button", "Publish").click();
    cy.contains("Active");

    cy.get("#f-buyerName").type("Blake Buyer");
    cy.get("#f-amount").type("505000");
    cy.contains("button", "Record offer").click();
    cy.get('section[aria-labelledby="offers-heading"] li').should("have.length", 1);
    cy.get("#f-buyerName").type("Alex Buyer");
    cy.get("#f-amount").type("500000");
    cy.contains("button", "Record offer").click();
    cy.get('section[aria-labelledby="offers-heading"] li').should("have.length", 2);

    cy.get(`button[aria-label="Accept Alex Buyer's offer"]`).click();
    cy.get('[role="status"]').should("contain", "Offer accepted. The listing is under contract; a coordinator can now open the transaction.");
    cy.contains("Under contract");
    cy.contains('section[aria-labelledby="offers-heading"] li', "Blake Buyer").should("contain", "Reason: Another offer was accepted");

    switchUser("coordinator");
    cy.contains("h2", "Ready to open");
    cy.get(`a[aria-label="Open transaction for ${line}"]`).click();
    cy.contains("h1", "Open transaction");
    cy.contains(line);
    cy.get("#f-closingDate").type(isoDate(30));
    cy.contains("button", "Open transaction").click();
    cy.contains("h1", line);
    cy.get('ol[aria-label="Milestones"] > li').should("have.length", 6);

    cy.get('nav[aria-label="Main"]').contains("a", "Transactions").click();
    cy.contains("h1", "Transactions");
    cy.get(`a[aria-label="Open transaction for ${line}"]`).should("not.exist");
  });

  it("refuses to publish while the agent's license is not verified", () => {
    onboardByApi().then((agent) => {
      const street = `${Date.now() % 100000} Pending Way`;
      cy.login("office");
      cy.get('nav[aria-label="Main"]').contains("a", "Listings").click();
      cy.contains("a", "Register property").click();
      cy.get("#f-agentEmail").select(`${agent.name} (Uptown)`);
      cy.get("#f-address").type(street);
      cy.get("#f-city").type("Austin");
      cy.get("#f-state").type("TX");
      cy.get("#f-postalCode").type("78701");
      cy.get("#f-sellerName").type("Sam Seller");
      cy.get("#f-listPrice").type("400000");
      cy.contains("button", "Save draft").click();
      cy.contains("h1", street);
      cy.contains("button", "Publish").click();
      cy.get('[role="alert"]').should("have.text", `Can't publish: ${agent.name}'s license is not verified.`);
      cy.contains("Draft");
    });
  });
});
