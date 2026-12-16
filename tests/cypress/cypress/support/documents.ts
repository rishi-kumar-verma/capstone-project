/** A file for cy.selectFile. Different texts make different files. */
export function pdfFile(text: string, fileName = "document.pdf") {
  return { contents: Cypress.Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`), fileName, mimeType: "application/pdf" };
}

/** A checklist item's row on the transaction page, by its title. */
export const row = (title: string) => cy.contains("#documents h3", new RegExp(`^${title}$`)).closest("li");

/** Uploads through the row's hidden file input, as its Upload button does. */
export function upload(title: string, text = title) {
  row(title).find("input[type=file]").selectFile(pdfFile(text), { force: true });
  cy.contains("#documents [aria-live]", `${title} uploaded`);
}
