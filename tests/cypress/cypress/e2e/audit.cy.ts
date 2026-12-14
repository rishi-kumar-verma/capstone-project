import { isoDate } from "../support/dates";

describe("audit trail", () => {
  it("shows a completed milestone in the transaction's Activity and in the Audit log", () => {
    const address = `${Date.now() % 100000} Audit Lane`;

    cy.login("coordinator");
    cy.get('nav[aria-label="Main"]').contains("a", "New transaction").click();
    cy.get("#f-propertyAddress").type(address);
    cy.get("#f-office").type("Downtown");
    cy.get("#f-acceptedDate").type(isoDate(0));
    cy.get("#f-closingDate").type(isoDate(45));
    cy.get("#f-parties-0-name").type("Alex Buyer");
    cy.get("#f-parties-0-email").type("alex@example.com");
    cy.get("#f-parties-1-name").type("Sam Seller");
    cy.contains("button", "Create transaction").click();
    cy.contains("h1", address);

    cy.contains('ol[aria-label="Milestones"] > li', "Earnest money deposit").within(() => {
      cy.contains("button", "Mark done").click();
      cy.get('input[id$="-evidence"]').type("Receipt 77");
      cy.contains("button", "Confirm").click();
    });
    // The relay delivers within about a second; Activity reloads 2 s after the change.
    cy.get('ol[aria-label="Activity"]', { timeout: 10_000 }).should(
      "contain",
      "Casey Coordinator completed Earnest money deposit · Evidence: Receipt 77",
    );
    cy.get('ol[aria-label="Activity"]').should("contain", "Casey Coordinator opened this transaction");
    // Sign out from the list: the next sign-in returns to the page the last user was on.
    cy.get('nav[aria-label="Main"]').contains("a", "Transactions").click();
    cy.contains("h1", "Transactions");
    cy.logout();

    cy.login("compliance");
    cy.get('nav[aria-label="Main"]').contains("a", "Audit log").click();
    cy.contains("h1", "Audit log");
    cy.get("#audit-action").select("Milestone completed");
    cy.contains("button", "Apply").click();
    cy.location("search").should("contain", "action=milestone.complete");
    cy.contains("tr", "Receipt 77").should("contain", "Casey Coordinator").and("contain", "Success");
  });

  it("gives finance no Audit log", () => {
    cy.login("finance");
    cy.get('nav[aria-label="Main"]').should("not.contain", "Audit log");
    cy.visit("/audit");
    cy.contains("Your role can't open the audit log.");
  });
});
