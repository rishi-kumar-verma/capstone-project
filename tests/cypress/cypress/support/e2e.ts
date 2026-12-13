declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      /** Signs in through the login form as one of the demo users. */
      login(username: string): Chainable<void>;
    }
  }
}

Cypress.Commands.add("login", (username: string) => {
  // cy.env keeps the secret out of the browser bundle (Cypress 16).
  cy.env(["DEMO_USER_PASSWORD"], { log: false }).then(({ DEMO_USER_PASSWORD: password }) => {
    if (!password) throw new Error("Set CYPRESS_DEMO_USER_PASSWORD or create deploy/podman/.env (npm run stack:env)");
    cy.visit("/login");
    cy.get("#username").type(username);
    cy.get("#password").type(String(password), { log: false });
    cy.contains("button", "Sign in").click();
    cy.contains("h1", "Transactions").should("be.visible");
  });
});

export {};
