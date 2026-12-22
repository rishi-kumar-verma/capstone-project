import { approveFileByApi, completeMilestonesByApi, ensureRileyVerified, openSaleByApi, switchUser } from "../support/demo";

/** The control that belongs to a label, by the label's text. */
const field = (label: string) => cy.contains("label", label).invoke("attr", "for").then((id) => cy.get(`#${id}`));

// Demo steps 15-17: a closed sale ($500,000) gets its commission worked out, approved by someone else, and paid out.
describe("commission and payouts", () => {
  const street = `${Date.now() % 100000} Commission Court`;
  let transactionId: string;

  // The sale is closed over the API before the test starts.
  before(() => {
    ensureRileyVerified();
    openSaleByApi(street).then((sale) => {
      transactionId = sale.transaction.id;
      completeMilestonesByApi(sale.transaction, ["Earnest money deposit", "Home inspection", "Appraisal", "Financing approval", "Final walkthrough"]);
      approveFileByApi(sale.transaction.id);
      completeMilestonesByApi(sale.transaction, ["Closing"]);
    });
  });

  it("works a commission out, approves it, pays it out and lists it as paid", () => {
    // Finance works it out: $500,000 at 3% is $15,000, and Standard 70/30 leaves the agent $10,105.
    cy.login("finance");
    cy.visit(`/transactions/${transactionId}`);
    cy.contains("h1", street).parent().should("contain", "Closed");
    cy.contains("h2", "Commission");
    cy.contains("No commission yet.");
    field("Plan").select("Standard 70/30 - agent 70%, fee $395, referral 25%");
    field("Rate (%)").clear().type("3");
    cy.contains("button", /^Calculate$/).click();
    cy.contains("Draft");
    cy.contains("$15,000.00");
    cy.contains("$10,105.00");
    cy.contains("button", "Submit for approval").click();
    cy.contains("Waiting for approval");
    cy.contains("button", "Approve").should("not.exist");

    // The managing broker approves: a second pair of eyes.
    switchUser("broker");
    cy.visit(`/transactions/${transactionId}`);
    cy.contains("Waiting for approval");
    cy.contains("button", "Submit for approval").should("not.exist");
    cy.contains("button", /^Approve$/).click();
    cy.get("#commission").contains("Approved");

    // Finance generates the payout and marks it paid.
    switchUser("finance");
    cy.visit(`/transactions/${transactionId}`);
    cy.contains("button", "Generate payouts").click();
    cy.contains("Payouts generated");
    cy.contains("button", "Mark paid").click();
    cy.get("#commission").contains("Paid");
    cy.contains("button", "Mark paid").should("not.exist");

    // The Commissions page lists the deal as paid.
    cy.get('nav[aria-label="Main"]').contains("a", "Commissions").click();
    cy.contains("h1", "Commissions");
    cy.contains("tbody tr", street).should("contain", "Paid").and("contain", "$10,105.00");
  });
});
