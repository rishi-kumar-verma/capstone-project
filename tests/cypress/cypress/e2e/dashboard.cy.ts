// Both dashboard charts render, and every bar's label matches its row in the chart's data table.
describe("dashboard", () => {
  it("charts transactions by status and milestones by health", () => {
    cy.login("coordinator");
    cy.get('nav[aria-label="Main"]').contains("a", "Dashboard").click();
    cy.contains("h1", "Dashboard");

    for (const title of ["Transactions by status", "Milestones by health"]) {
      cy.contains("figcaption", title)
        .closest("figure")
        .within(() => {
          cy.get(".recharts-bar-rectangle").should("have.length.at.least", 3);
          cy.contains("button", "Show data table").click();
          cy.get("table tbody tr").then((rows) => {
            const tableCounts = [...rows].map((row) => row.querySelector("td")!.textContent!.trim());
            cy.get(".recharts-label-list text").then((labels) => {
              expect([...labels].map((l) => l.textContent!.trim())).to.deep.equal(tableCounts);
            });
          });
        });
    }

    // The headline number for active transactions matches the status table.
    cy.contains("figcaption", "Transactions by status")
      .closest("figure")
      .contains("tbody tr", "Active")
      .find("td")
      .invoke("text")
      .then((active) => {
        cy.get('[aria-label="Headline numbers"]').contains("Active transactions").parent().should("contain", active.trim());
      });
  });
});

export {};
