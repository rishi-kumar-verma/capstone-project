declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      /** Signs in through the login form as one of the demo users. */
      login(username: string): Chainable<void>;
      /** Signs out with the Sign out button and waits for the login form. */
      logout(): Chainable<void>;
    }
  }
}

Cypress.Commands.add("login", (username: string) => {
  // cy.env keeps the secret out of the browser bundle (Cypress 16).
  cy.env(["DEMO_USER_PASSWORD"], { log: false }).then(({ DEMO_USER_PASSWORD: password }) => {
    if (!password) throw new Error("Set CYPRESS_DEMO_USER_PASSWORD or create .env (cp .env.example .env)");
    cy.visit("/login");
    cy.get("#username").type(username);
    cy.get("#password").type(String(password), { log: false });
    cy.contains("button", "Sign in").click();
    cy.contains("h1", "Transactions").should("be.visible");
  });
});

// Signing out through the app (not cy.clearCookies): a request still in flight could set the
// rolling session cookie again after the cookies were cleared.
Cypress.Commands.add("logout", () => {
  cy.contains("button", "Sign out").click();
  cy.get("#username").should("be.visible");
});

export {};
