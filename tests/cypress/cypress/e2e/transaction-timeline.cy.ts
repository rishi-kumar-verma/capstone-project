function isoDate(daysFromToday: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
}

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

    cy.contains('ol[aria-label="Milestones"] > li', "Earnest money deposit").within(() => {
      cy.contains("button", "Mark done").click();
      cy.contains("label", "Evidence").parent().find("input").type("Receipt 123");
      cy.contains("button", "Confirm").click();
      cy.contains(".badge", "Complete").should("be.visible");
      cy.contains("Evidence: Receipt 123");
    });
    cy.get('[role="status"]').should("contain", "Earnest money deposit marked done");

    // Closing waits on the other five milestones.
    cy.contains('ol[aria-label="Milestones"] > li', "Closing").within(() => {
      cy.contains("button", "Mark done").should("be.disabled");
      cy.contains("Waiting on");
    });

    cy.visit(`/transactions?q=${encodeURIComponent(address)}`);
    cy.contains("tr", address).should("contain", "1 of 6");
  });

  it("does not offer New transaction to finance users", () => {
    cy.login("finance");
    cy.get('nav[aria-label="Main"]').contains("a", "Transactions");
    cy.contains("a", "New transaction").should("not.exist");
    cy.visit("/transactions/new");
    cy.contains("Only transaction coordinators can open new transactions.");
  });
});
