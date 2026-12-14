// The app shell: a left sidebar on every signed-in page, collapsible on a desktop, a menu on a phone.
const sidebar = () => cy.get("#app-sidebar");
const nav = () => cy.get('nav[aria-label="Main"]');

/** The sidebar is shown at the left edge, beside (not above) the page content. */
function expectLeftSidebar() {
  sidebar()
    .should("be.visible")
    .then(($side) => {
      const side = $side[0].getBoundingClientRect();
      expect(side.left, "sidebar left edge").to.eq(0);
      expect(side.height, "sidebar height").to.be.gte(Cypress.config("viewportHeight") - 1);
      cy.get("main").then(($main) => {
        expect($main[0].getBoundingClientRect().left, "content starts after the sidebar").to.be.gte(side.right);
      });
    });
}

describe("navigation", () => {
  it("shows the left sidebar on every page a coordinator can open", () => {
    cy.login("coordinator");
    expectLeftSidebar();
    for (const page of ["Dashboard", "New transaction", "Transactions"]) {
      nav().contains("a", page).click();
      cy.contains("h1", page).should("be.visible");
      expectLeftSidebar();
    }
    cy.get("tbody tr a").first().click();
    cy.location("pathname").should("match", /^\/transactions\/[0-9a-f-]{36}$/);
    cy.contains("Milestones").should("be.visible");
    expectLeftSidebar();
    cy.visit("/nowhere");
    cy.contains("h1", "Page not found").should("be.visible");
    expectLeftSidebar();
  });

  it("shows the left sidebar on the admin's System page", () => {
    cy.login("admin");
    nav().contains("a", "System").click();
    cy.contains("h1", "System status").should("be.visible");
    expectLeftSidebar();
  });

  it("collapses to an icon rail and remembers it after a reload", () => {
    cy.login("coordinator");
    sidebar().invoke("outerWidth").should("be.gt", 200);
    cy.contains("button", "Collapse navigation").click();
    sidebar().should("have.attr", "data-collapsed", "true");
    sidebar().invoke("outerWidth").should("be.lt", 80);
    nav().contains("a", "Dashboard").should("have.attr", "title", "Dashboard").click();
    cy.contains("h1", "Dashboard").should("be.visible");
    expectLeftSidebar();

    cy.reload();
    cy.contains("h1", "Dashboard").should("be.visible");
    sidebar().should("have.attr", "data-collapsed", "true");
    cy.contains("button", "Expand navigation").should("have.attr", "aria-expanded", "false").click();
    sidebar().invoke("outerWidth").should("be.gt", 200);
    cy.contains("button", "Collapse navigation").should("have.attr", "aria-expanded", "true");
  });

  it("opens as a menu on a phone", () => {
    cy.viewport(375, 812);
    cy.login("coordinator");
    sidebar().should("not.be.visible");
    cy.get('button[aria-label="Open navigation menu"]').should("be.visible").click();
    sidebar().should("be.visible");
    nav().contains("a", "Dashboard").click();
    cy.contains("h1", "Dashboard").should("be.visible");
    sidebar().should("not.be.visible");

    cy.get('button[aria-label="Open navigation menu"]').click();
    sidebar().should("be.visible");
    cy.get("body").type("{esc}");
    sidebar().should("not.be.visible");
    cy.focused().should("have.attr", "aria-label", "Open navigation menu");
  });
});
