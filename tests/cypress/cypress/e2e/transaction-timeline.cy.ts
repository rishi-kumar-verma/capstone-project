import { isoDate } from "../support/dates";

const milestone = (title: string) => cy.contains('ol[aria-label="Milestones"] > li', title);

describe("transaction timeline", () => {
  it("lets a coordinator open a transaction and complete its first milestone", () => {
    const address = `${Date.now() % 100000} Cypress Lane`;

    cy.login("coordinator");
    cy.get('nav[aria-label="Main"]').contains("a", "New transaction").click();
    cy.contains("h1", "New transaction");

    cy.get("#f-propertyAddress").type(address);
    cy.get("#f-office").type("Downtown");
    cy.get("#f-acceptedDate").type(isoDate(0));
    cy.get("#f-closingDate").type(isoDate(45));
    cy.get("#f-parties-0-name").type("Alex Buyer");
    cy.get("#f-parties-0-email").type("alex@example.com");
    cy.get("#f-parties-1-name").type("Sam Seller");
    cy.contains("button", "Create transaction").click();

    cy.location("pathname").should("match", /^\/transactions\/[0-9a-f-]{36}$/);
    cy.contains("h1", address);
    cy.get('ol[aria-label="Milestones"] > li').should("have.length", 6);

    milestone("Earnest money deposit").within(() => {
      cy.contains("button", "Mark done").click();
      cy.get('input[id$="-evidence"]').type("Receipt 123");
      cy.contains("button", "Confirm").click();
      cy.get('[data-health="complete"]').should("contain", "Complete");
      cy.contains("Evidence: Receipt 123");
    });
    cy.get('[role="status"]').should("contain", "Earnest money deposit marked done");

    // Closing waits on the other five milestones.
    milestone("Closing").within(() => {
      cy.contains("button", "Mark done").should("be.disabled");
      cy.contains("Waiting on");
    });

    cy.visit(`/transactions?q=${encodeURIComponent(address)}`);
    cy.contains("tr", address).should("contain", "1 of 6");
  });
});
