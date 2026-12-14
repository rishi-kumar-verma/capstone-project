// Demo steps done over the web server's API, for tests that start further along the flow.
interface AgentRecord {
  id: string;
  name: string;
  email: string;
  license: { state: string; number: string; expiresOn: string; status: string };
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
