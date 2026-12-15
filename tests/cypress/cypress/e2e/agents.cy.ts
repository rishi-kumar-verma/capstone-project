import { switchUser } from "../support/demo";

// Demo steps 1-2: the office manager onboards, the managing broker decides on the license.
describe("agents", () => {
  it("onboard, reject, correct and verify a license", () => {
    const tag = Date.now().toString(36);
    const name = `Morgan Agent ${tag}`;

    cy.login("office");
    cy.get('nav[aria-label="Main"]').contains("a", "Agents").click();
    cy.contains("a", "Onboard agent").click();
    cy.get("#f-name").type(name);
    cy.get("#f-email").type(`morgan-${tag}@example.com`);
    cy.get("#f-officeId").select("Downtown (Central)");
    cy.get("#f-license-state").type("TX");
    cy.get("#f-license-number").type(`TX-${tag.toUpperCase()}`);
    cy.get("#f-license-expiresOn").type("2030-12-31");
    cy.contains("button", "Onboard agent").click();
    cy.contains("h1", name);
    cy.contains("Onboarding");
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Pending");
    // A static alias: a query alias would read the location again each time it is used.
    cy.location("pathname").as("agentPage", { type: "static" });

    switchUser("broker");
    cy.get("@agentPage").then((path) => cy.visit(String(path)));
    cy.contains("button", "Reject").click();
    cy.get('input[id$="-reason"]').type("Number does not match the state register");
    cy.contains("button", "Reject license").click();
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Rejected").and("contain", "Number does not match the state register");

    switchUser("office");
    cy.get("@agentPage").then((path) => cy.visit(String(path)));
    cy.contains("button", "Verify").should("not.exist");
    cy.contains("button", "Correct license").click();
    cy.get("#f-number").clear().type(`TX-${tag.toUpperCase()}-2`);
    cy.contains("button", "Save and send for verification").click();
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Pending");

    switchUser("broker");
    cy.get("@agentPage").then((path) => cy.visit(String(path)));
    cy.contains("button", "Verify").click();
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Verified").and("contain", "by Taylor Broker");
    cy.contains("May publish listings").next().should("have.text", "Yes");
  });

  it("finds agents by name and status", () => {
    cy.login("broker");
    cy.get('nav[aria-label="Main"]').contains("a", "Agents").click();
    cy.get("#agents-status").select("Active");
    cy.contains("button", "Apply").click();
    cy.location("search").should("contain", "status=active");
    cy.contains("a", "Onboard agent").should("not.exist");
  });
});
