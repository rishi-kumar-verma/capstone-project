import { approveFileByApi, completeMilestonesByApi, ensureRileyVerified, openSaleByApi } from "../support/demo";

const TASK = "Appraisal report";
const COMPANY = "Hill Appraisals";
const taskButton = (action: string) => cy.get(`button[aria-label="${action}: ${TASK} (${COMPANY})"]`);
/** The task's row. The documents have a row of the same name. */
const taskRow = () => cy.contains("#partner-tasks li", TASK);
const tasksNotice = () => cy.get("#partner-tasks [aria-live]");
const readyToClose = () => cy.get('section[aria-labelledby="closing-heading"]');

/** Completes a milestone on the page, without evidence. */
function markDone(title: string) {
  cy.contains('ol[aria-label="Milestones"] > li', title).within(() => {
    cy.contains("button", "Mark done").click();
    cy.contains("button", "Confirm").click();
  });
}

/** The address's row in the list of open tasks, on this page or a later one. */
function openTaskRow(address: string, page = 1): Cypress.Chainable<JQuery<HTMLElement>> {
  cy.contains("main", `Page ${page} of`);
  return cy.get("tbody").then(($rows) => {
    if ($rows.text().includes(address)) return cy.contains("tbody tr", address);
    cy.get('button[aria-label="Next page"]').click();
    return openTaskRow(address, page + 1);
  });
}

// Demo steps 9 and 14: a partner's task from assigned to done, then the sale closes and its listing is sold.
describe("partner tasks and closing", () => {
  const street = `${Date.now() % 100000} Closing Court`;
  let listingId: string;
  let transactionId: string;

  // Everything but the final walkthrough and the partner task is done before the test starts.
  before(() => {
    ensureRileyVerified();
    openSaleByApi(street).then((sale) => {
      listingId = sale.listingId;
      transactionId = sale.transaction.id;
      completeMilestonesByApi(sale.transaction, ["Earnest money deposit", "Home inspection", "Appraisal", "Financing approval"]);
      approveFileByApi(sale.transaction.id);
    });
  });

  it("closes a sale once its partner task is done", () => {
    cy.login("coordinator");
    cy.visit(`/transactions/${transactionId}`);
    cy.contains("h1", street);
    readyToClose()
      .should("contain", "1 milestone still open: Final walkthrough")
      .and("contain", "The compliance file is approved")
      .and("contain", "No partner tasks");

    // Assign: choosing the type fills in what to do.
    cy.contains("#partner-tasks button", "Assign task").click();
    cy.get("#f-partnerType").select("Appraisal");
    cy.get("#f-title").should("have.value", TASK);
    cy.get("#f-company").type(COMPANY);
    cy.get("#f-slaHours").clear().type("20");
    cy.contains("#partner-tasks button", /^Assign$/).click();
    tasksNotice().should("contain", `${TASK} assigned to ${COMPANY}`);
    taskRow().should("contain", "Assigned").and("contain", "Due soon");
    readyToClose().should("contain", `1 partner task still open: ${TASK} (${COMPANY})`);

    // Blocked, with the reason.
    taskButton("Blocked").click();
    taskRow().contains("label", "What is blocking it?").parent().find("input").type("No access to the house");
    taskRow().contains("button", "Mark blocked").click();
    tasksNotice().should("contain", `${TASK} marked blocked`);
    taskRow().should("contain", "Blocked: No access to the house").and("contain", "Casey Coordinator");

    // The list of every open task leads back to this one.
    cy.get('nav[aria-label="Main"]').contains("a", "Partner tasks").click();
    cy.contains("h1", "Partner tasks");
    cy.get("#tasks-partnerType").select("Appraisal");
    cy.get("#tasks-health").select("Due soon");
    cy.contains("button", "Apply").click();
    cy.location("search").should("eq", "?partnerType=appraisal&health=due_soon");
    // The rows are the filtered ones: until they arrive, the table still shows the ones before.
    cy.get("tbody tr").should(($rows) => {
      for (const row of $rows) expect(row.textContent).to.contain("Due soon").and.to.contain("Appraisal");
    });
    openTaskRow(street).should("contain", COMPANY).and("contain", "Blocked").contains("a", street).click();
    cy.location("hash").should("eq", "#partner-tasks");

    // Closing is refused while the task is open.
    markDone("Final walkthrough");
    cy.get('[role="status"]').should("contain", "Final walkthrough marked done");
    readyToClose().should("contain", "All other milestones are done");
    markDone("Closing");
    cy.get('[role="alert"]').should("contain", `Closing needs 1 partner task done: ${TASK} (${COMPANY}).`);

    // Done: nothing is missing any more.
    taskButton("Mark done").click();
    tasksNotice().should("contain", `${TASK} marked done`);
    taskRow().should("contain", "Complete").find("button").should("not.exist");
    readyToClose()
      .should("contain", "All partner tasks are done")
      .and("contain", "Everything is done. Mark the Closing milestone done to close the sale.");

    markDone("Closing");
    cy.get('[role="status"]').should("contain", "Closing marked done");
    cy.contains("h1", street).parent().should("contain", "Closed");
    readyToClose().should("not.exist");
    cy.contains("#partner-tasks button", "Assign task").should("not.exist");
    // The relay delivers within about a second; Activity reloads 2 s after the change.
    cy.get('ol[aria-label="Activity"]', { timeout: 10_000 })
      .should("contain", "Casey Coordinator completed Closing")
      .and("contain", `Casey Coordinator assigned ${TASK} · Company: ${COMPANY}`)
      .and("contain", `Casey Coordinator updated ${TASK} · Status: Blocked · Note: No access to the house`);

    cy.visit(`/listings/${listingId}`);
    cy.contains("h1", street).parent().parent().should("contain", "Sold");
  });
});
