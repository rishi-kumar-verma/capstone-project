import { isoDate } from "../support/dates";
import { apiLogin, apiLogout, switchUser } from "../support/demo";
import { row, upload } from "../support/documents";

const ITEMS = ["Purchase agreement", "Seller's disclosure", "Inspection report", "Appraisal report", "Loan approval", "Closing disclosure"];

// Demo steps 10-13: upload the documents, generate the checklist, complete the signatures, review and approve.
describe("documents and review", () => {
  const address = `${Date.now() % 100000} Review Road`;

  before(() => {
    apiLogin("coordinator");
    cy.request("POST", "/bff/api/transactions", {
      propertyAddress: address,
      office: "Downtown",
      acceptedDate: isoDate(0),
      // Soon, so that it is near the top of the reviewer's list.
      closingDate: isoDate(15),
      parties: [
        { role: "buyer", name: "Alex Buyer", email: "alex@example.com" },
        { role: "seller", name: "Sam Seller" },
      ],
    });
    apiLogout();
  });

  it("takes a transaction's documents from upload to approval", () => {
    cy.login("coordinator");
    cy.contains("a", address).click();
    cy.contains("h1", address);

    // Steps 10 and 11: upload, with the checklist generated half-way.
    for (const title of ITEMS.slice(0, 3)) upload(title);
    cy.contains("The checklist hasn't been generated yet.");
    cy.contains("button", "Generate checklist").click();
    row("Inspection report").should("contain", "Ready for review");
    row("Purchase agreement").should("contain", "Awaiting signatures");
    row("Loan approval").should("contain", "Missing");
    for (const title of ITEMS.slice(3)) upload(title);

    // Step 12: send three items for signature and record every signature.
    const signers: Record<string, string[]> = {
      "Purchase agreement": ["Alex Buyer", "Sam Seller"],
      "Seller's disclosure": ["Sam Seller", "Alex Buyer"],
      "Closing disclosure": ["Alex Buyer"],
    };
    for (const [title, names] of Object.entries(signers)) {
      row(title).contains("button", "Send for signature").click();
      for (const name of names) {
        cy.get(`button[aria-label="Record signature of ${name} on ${title}"]`).click();
        cy.contains("#documents [aria-live]", `${name}'s signature recorded`);
      }
      row(title).should("contain", "Ready for review").and("not.contain", "Waiting");
    }
    cy.get('ol[aria-label="Activity"]').should("contain", "Casey Coordinator requested signatures on Purchase agreement (version 1)");

    // Step 13: the reviewer rejects one document...
    switchUser("compliance");
    cy.get('nav[aria-label="Main"]').contains("a", "Compliance reviews").click();
    cy.contains("h1", "Compliance reviews");
    cy.contains("tr", address).should("contain", "6 to review, 0 of 6 accepted").contains("a", address).click();
    cy.location("hash").should("eq", "#documents");
    row("Loan approval").contains("button", "Reject").click();
    row("Loan approval").contains("label", "Reason for rejecting").parent().find("input").type("Wrong lender");
    row("Loan approval").contains("button", "Reject Loan approval").click();
    row("Loan approval").should("contain", "Rejected by Morgan Compliance: Wrong lender");

    // ...the coordinator uploads a corrected one...
    switchUser("coordinator");
    cy.contains("a", address).click();
    upload("Loan approval", "Loan approval, corrected");
    row("Loan approval").should("contain", "Version 2").and("contain", "Earlier versions (1)");

    // ...and the reviewer accepts all six and approves the file.
    switchUser("compliance");
    cy.contains("a", address).click();
    for (const title of ITEMS) {
      cy.get(`button[aria-label="Accept ${title}"]`).click();
      row(title).should("contain", "Accepted");
    }
    cy.contains("button", "Approve file").click();
    cy.contains("Approval is final");
    cy.contains("button", "Yes, approve file").click();
    cy.contains("#documents", /Approved by Morgan Compliance on .*These documents can't change any more\./);
    cy.get("#documents button").should("not.exist");
    cy.get('ol[aria-label="Activity"]').should("contain", "Morgan Compliance approved the compliance file");

    // The documents still open, and the coordinator can no longer change them.
    cy.get('a[aria-label="Open Loan approval, version 2"]')
      .invoke("attr", "href")
      .then((href) => cy.request(href!))
      .then((res) => {
        expect(res.status).to.eq(200);
        expect(res.headers["content-type"]).to.eq("application/pdf");
        expect(res.headers["x-content-type-options"]).to.eq("nosniff");
      });
    switchUser("coordinator");
    cy.contains("a", address).click();
    cy.contains("#documents", "Approved by Morgan Compliance");
    cy.get("#documents button").should("not.exist");
  });

  it("refuses a file of another type before sending it", () => {
    cy.login("coordinator");
    cy.request("POST", "/bff/api/transactions", {
      propertyAddress: `${Date.now() % 100000} Wrong Type Way`,
      office: "Downtown",
      acceptedDate: isoDate(0),
      closingDate: isoDate(45),
      parties: [
        { role: "buyer", name: "Alex Buyer" },
        { role: "seller", name: "Sam Seller" },
      ],
    })
      .its("body.id")
      .then((id) => cy.visit(`/transactions/${String(id)}`));
    row("Loan approval")
      .find("input[type=file]")
      .selectFile({ contents: Cypress.Buffer.from("hello"), fileName: "notes.txt", mimeType: "text/plain" }, { force: true });
    row("Loan approval").find('[role="alert"]').should("have.text", "Upload a PDF, PNG or JPEG file.");
    row("Loan approval").should("contain", "Nothing uploaded yet.");
  });
});
