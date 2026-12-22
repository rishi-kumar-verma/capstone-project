import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { describe, expect, it, vi } from "vitest";
import type { ComplianceFile, User } from "../api";
import {
  admin,
  agent,
  checklistItem,
  compliance,
  complianceFile,
  coordinator,
  documentVersion,
  finance,
  mockFetch,
  renderAt,
  signIn,
  type MockResponse,
} from "../test-utils";
import { DocumentsSection } from "./DocumentsSection";

const FILE = "GET /bff/api/transactions/d-1/documents";
const UPLOAD = "POST /bff/api/transactions/d-1/documents";
const REVIEW = "POST /bff/api/transactions/d-1/documents/doc-1/review";
const pdf = (name = "loan.pdf") => new File(["%PDF-"], name, { type: "application/pdf" });
const conflict = (message: string): MockResponse => ({ status: 409, body: { error: { code: "conflict", message } } });

function renderSection(user: User, { active = true, path = "/transactions/d-1", onChanged = () => undefined } = {}) {
  signIn(user);
  return renderAt(<DocumentsSection transactionId="d-1" active={active} onChanged={onChanged} />, path);
}

const row = (title: string) => screen.findByRole("listitem", { name: title });
const fileInput = (item: HTMLElement) => item.querySelector<HTMLInputElement>("input[type=file]")!;
const buttons = () => screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);

/** The purchase agreement, sent: Alex has signed and Sam has not. */
const halfSigned = checklistItem("purchase_agreement", {
  status: "awaiting_signatures",
  versions: [
    documentVersion({
      sentForSignatureAt: "2027-01-07T09:00:00.000Z",
      signers: [
        { id: "s-1", role: "buyer", name: "Alex Buyer", signedAt: "2027-01-08T10:00:00.000Z", recordedBy: "u-coordinator" },
        { id: "s-2", role: "seller", name: "Sam Seller" },
      ],
    }),
  ],
});
const ready = checklistItem("loan_approval", { status: "ready_for_review", versions: [documentVersion()] });

describe("before the checklist is generated", () => {
  const file = complianceFile({ state: undefined }, [ready]);

  it("shows what is uploaded, without statuses", async () => {
    mockFetch({ [FILE]: { body: file } });
    renderSection(finance);
    const loan = await row("Loan approval");
    expect(loan).toHaveTextContent("Version 1 · deal.pdf · Casey Coordinator, Jan 6, 2027");
    expect(within(loan).queryByText("Ready for review")).not.toBeInTheDocument();
    expect(await row("Appraisal report")).toHaveTextContent("Nothing uploaded yet.");
    expect(screen.getByText("The checklist hasn't been generated yet.")).toBeInTheDocument();
    expect(buttons()).toEqual([]);
  });

  it("the coordinator generates it", async () => {
    const onChanged = vi.fn();
    mockFetch({ [FILE]: { body: file }, "POST /bff/api/transactions/d-1/checklist": { body: complianceFile({ state: "needs_review" }, [ready]) } });
    renderSection(coordinator, { onChanged });
    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    expect(await screen.findByText("Needs review")).toBeInTheDocument();
    expect(within(await row("Loan approval")).getByText("Ready for review")).toBeInTheDocument();
    expect(screen.getByText("Checklist generated")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate checklist" })).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("says why generating failed", async () => {
    mockFetch({ [FILE]: { body: file }, "POST /bff/api/transactions/d-1/checklist": { status: 503, body: { error: { code: "service_unavailable", message: "Can't reach transaction-go right now. Try again." } } } });
    renderSection(coordinator);
    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach transaction-go right now. Try again.");
  });
});

describe("uploading", () => {
  it("sends the chosen file, and says so while it does", async () => {
    let answer!: (response: MockResponse) => void;
    const fetch = mockFetch({ [FILE]: { body: complianceFile() }, [UPLOAD]: () => new Promise((resolve) => (answer = resolve)) });
    const onChanged = vi.fn();
    renderSection(agent, { onChanged });
    const loan = await row("Loan approval");
    const file = pdf();
    await userEvent.upload(fileInput(loan), file);

    expect(await within(loan).findByText("Sending loan.pdf…")).toBeInTheDocument();
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
    const [url, init] = fetch.mock.calls.at(-1)!;
    expect(String(url)).toBe("/bff/api/transactions/d-1/documents?item=loan_approval");
    expect(init!.body).toBe(file);
    expect(onChanged).not.toHaveBeenCalled();

    answer({ body: complianceFile({}, [ready]) });
    expect(await within(loan).findByRole("button", { name: "Upload new version of Loan approval" })).toBeEnabled();
    expect(screen.getByText("Loan approval uploaded")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a file over 10 MB", new File([new Uint8Array(MAX_DOCUMENT_BYTES + 1)], "big.pdf", { type: "application/pdf" }), FILE_TOO_LARGE],
    ["another type of file", new File(["hello"], "notes.txt", { type: "text/plain" }), WRONG_FILE_TYPE],
  ])("refuses %s without sending it", async (_name, file, message) => {
    const fetch = mockFetch({ [FILE]: { body: complianceFile() } });
    renderSection(coordinator);
    const loan = await row("Loan approval");
    await userEvent.setup({ applyAccept: false }).upload(fileInput(loan), file);
    expect(await within(loan).findByRole("alert")).toHaveTextContent(message);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows earlier versions on request, each with its own link and its rejection", async () => {
    const versions = [
      documentVersion({ id: "doc-2", version: 2, fileName: "fixed.pdf" }),
      documentVersion({ review: { decision: "rejected", reason: "Blurred", reviewerId: "u-compliance", decidedAt: "2027-01-07T11:00:00.000Z" } }),
    ];
    mockFetch({ [FILE]: { body: complianceFile({}, [checklistItem("loan_approval", { status: "ready_for_review", versions })]) } });
    renderSection(finance);
    const loan = await row("Loan approval");
    const open = within(loan).getByRole("link", { name: "Open Loan approval, version 2" });
    expect(open).toHaveAttribute("href", "/bff/api/transactions/d-1/documents/doc-2/content");
    expect(open).toHaveAttribute("target", "_blank");
    const earlier = within(loan).getByText("Earlier versions (1)").closest("details")!;
    expect(earlier).not.toHaveAttribute("open");
    expect(earlier).toHaveTextContent("Version 1 · deal.pdf · Casey Coordinator, Jan 6, 2027 · Rejected: Blurred");
    expect(earlier.querySelector("a")).toHaveAttribute("href", "/bff/api/transactions/d-1/documents/doc-1/content");
  });
});

describe("signing", () => {
  it("sends a document to its signers, then records each signature", async () => {
    const unsent = checklistItem("purchase_agreement", { status: "awaiting_signatures", versions: [documentVersion()] });
    const signed = checklistItem("purchase_agreement", {
      status: "ready_for_review",
      versions: [{ ...halfSigned.versions[0]!, signers: halfSigned.versions[0]!.signers.map((s) => ({ ...s, signedAt: "2027-01-09T10:00:00.000Z" })) }],
    });
    mockFetch({
      [FILE]: { body: complianceFile({}, [unsent, ready]) },
      "POST /bff/api/transactions/d-1/documents/doc-1/signatures": { body: complianceFile({}, [halfSigned, ready]) },
      "POST /bff/api/transactions/d-1/signers/s-2/sign": { body: complianceFile({ state: "needs_review" }, [signed, ready]) },
    });
    renderSection(coordinator);
    const agreement = await row("Purchase agreement");
    expect(agreement).toHaveTextContent("Needs signatures from the buyers and sellers.");
    // Nobody signs a loan approval.
    expect(within(await row("Loan approval")).queryByRole("button", { name: /signature/ })).not.toBeInTheDocument();

    await userEvent.click(within(agreement).getByRole("button", { name: "Send for signature: Purchase agreement" }));
    const signers = await within(agreement).findByRole("list", { name: "Signers of Purchase agreement" });
    expect(signers).toHaveTextContent("Alex Buyer (Buyer)Signed Jan 8, 2027");
    expect(signers).toHaveTextContent("Sam Seller (Seller)Waiting");
    expect(within(agreement).queryByRole("button", { name: /Send for signature/ })).not.toBeInTheDocument();

    await userEvent.click(within(signers).getByRole("button", { name: "Record signature of Sam Seller on Purchase agreement" }));
    expect(await within(agreement).findByText("Ready for review")).toBeInTheDocument();
    expect(screen.getByText("Sam Seller's signature recorded")).toBeInTheDocument();
    expect(within(agreement).queryByRole("button", { name: /Record signature/ })).not.toBeInTheDocument();
  });
});

describe("reviewing", () => {
  it("accepting waits for every signature; rejecting doesn't", async () => {
    mockFetch({ [FILE]: { body: complianceFile({}, [halfSigned]) } });
    renderSection(compliance);
    const agreement = within(await row("Purchase agreement"));
    expect(agreement.getByRole("button", { name: "Accept Purchase agreement" })).toBeDisabled();
    expect(agreement.getByRole("button", { name: "Accept Purchase agreement" })).toHaveAccessibleDescription("It can be accepted once everyone has signed.");
    expect(agreement.getByRole("button", { name: "Reject Purchase agreement" })).toBeEnabled();
    // There is nothing to review on an item without a document.
    expect(within(await row("Appraisal report")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks why when rejecting, and then offers only the other decision", async () => {
    const review = { decision: "rejected" as const, reason: "Blurred", reviewerId: "u-compliance", decidedAt: "2027-01-07T11:00:00.000Z" };
    const rejected = checklistItem("loan_approval", { status: "rejected", versions: [documentVersion({ review })] });
    const accepted = checklistItem("loan_approval", { status: "accepted", versions: [documentVersion({ review: { ...review, decision: "accepted", reason: undefined } })] });
    const fetch = mockFetch({
      [FILE]: { body: complianceFile({ state: "needs_review" }, [ready]) },
      [REVIEW]: ({ body }) => ({ body: complianceFile({}, [String(body).includes("rejected") ? rejected : accepted]) }),
    });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Reject Loan approval" }));
    await userEvent.type(loan.getByLabelText("Reason for rejecting"), "Blurred");
    await userEvent.click(loan.getByRole("button", { name: "Reject Loan approval" }));
    expect(await loan.findByText("Rejected by Morgan Compliance: Blurred")).toBeInTheDocument();
    expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]!.body))).toEqual({ decision: "rejected", reason: "Blurred" });
    expect(loan.queryByLabelText("Reason for rejecting")).not.toBeInTheDocument();
    expect(loan.queryByRole("button", { name: /^Reject/ })).not.toBeInTheDocument();

    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    expect(await loan.findByText("Accepted")).toBeInTheDocument();
    expect(loan.queryByRole("button", { name: /^Accept/ })).not.toBeInTheDocument();
    expect(loan.getByRole("button", { name: "Reject Loan approval" })).toBeInTheDocument();
  });

  it("shows the new version when the old one was replaced meanwhile", async () => {
    const message = "A newer version was uploaded. Review that one.";
    const replaced = checklistItem("loan_approval", { status: "ready_for_review", versions: [documentVersion({ id: "doc-2", version: 2, fileName: "fixed.pdf" }), documentVersion()] });
    let loads = 0;
    mockFetch({ [FILE]: () => ({ body: complianceFile({ state: "needs_review" }, [loads++ === 0 ? ready : replaced]) }), [REVIEW]: conflict(message) });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    expect(await loan.findByRole("alert")).toHaveTextContent(message);
    expect(await loan.findByText(/fixed\.pdf/)).toBeInTheDocument();
  });

  it.each<[string, MockResponse]>([
    ["the file loads again", { body: complianceFile({ state: "needs_review" }, [ready]) }],
    ["the file can't load again", { status: 503, body: { error: { code: "service_unavailable", message: "Try again." } } }],
  ])("tells the page about a conflict when %s", async (_name, reloaded) => {
    const message = "A newer version was uploaded. Review that one.";
    const onChanged = vi.fn();
    let loads = 0;
    mockFetch({ [FILE]: () => (loads++ === 0 ? { body: complianceFile({ state: "needs_review" }, [ready]) } : reloaded), [REVIEW]: conflict(message) });
    renderSection(compliance, { onChanged });
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    expect(await loan.findByRole("alert")).toHaveTextContent(message);
    // Somebody else changed the file: the rest of the page is out of date too.
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(loads).toBe(2);
  });
});

describe("focus", () => {
  const heading = (name: string) => screen.getByRole("heading", { name });
  const withReviewer = checklistItem("loan_approval", { status: "ready_for_review", versions: [documentVersion()] });
  const unsigned = checklistItem("purchase_agreement", { status: "awaiting_signatures", versions: [documentVersion()] });

  it("returns to the button that opened the question when it is cancelled", async () => {
    mockFetch({ [FILE]: { body: complianceFile({ state: "ready_to_approve" }, [ready]) } });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Reject Loan approval" }));
    expect(loan.getByLabelText("Reason for rejecting")).toHaveFocus();
    await userEvent.click(loan.getByRole("button", { name: "Cancel" }));
    expect(loan.getByRole("button", { name: "Reject Loan approval" })).toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "Approve file" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Approve file" })).toHaveFocus();
  });

  it("goes to the row's heading when the button that was used is gone: Accept", async () => {
    const accepted = checklistItem("loan_approval", { status: "accepted", versions: [documentVersion({ review: { decision: "accepted", reviewerId: "u-compliance", decidedAt: "2027-01-07T11:00:00.000Z" } })] });
    mockFetch({ [FILE]: { body: complianceFile({}, [withReviewer]) }, [REVIEW]: { body: complianceFile({}, [accepted]) } });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    await loan.findByText("Accepted");
    expect(heading("Loan approval")).toHaveFocus();
  });

  it("goes to the row's heading after rejecting an item that waits for signatures", async () => {
    const review = { decision: "rejected" as const, reason: "Blurred", reviewerId: "u-compliance", decidedAt: "2027-01-07T11:00:00.000Z" };
    const rejected = checklistItem("purchase_agreement", { status: "rejected", versions: [documentVersion({ review })] });
    mockFetch({ [FILE]: { body: complianceFile({}, [unsigned]) }, [REVIEW]: { body: complianceFile({}, [rejected]) } });
    renderSection(compliance);
    const agreement = within(await row("Purchase agreement"));
    await userEvent.click(agreement.getByRole("button", { name: "Reject Purchase agreement" }));
    await userEvent.type(agreement.getByLabelText("Reason for rejecting"), "Blurred");
    await userEvent.click(agreement.getByRole("button", { name: "Reject Purchase agreement" }));
    await agreement.findByText("Rejected by Morgan Compliance: Blurred");
    expect(agreement.queryByLabelText("Reason for rejecting")).not.toBeInTheDocument();
    expect(heading("Purchase agreement")).toHaveFocus();
  });

  it("goes to the row's heading after sending for signature and after recording a signature", async () => {
    const signed = checklistItem("purchase_agreement", {
      status: "awaiting_signatures",
      versions: [{ ...halfSigned.versions[0]!, signers: halfSigned.versions[0]!.signers.map((s) => ({ ...s, signedAt: s.signedAt ?? "2027-01-09T10:00:00.000Z" })) }],
    });
    mockFetch({
      [FILE]: { body: complianceFile({}, [unsigned]) },
      "POST /bff/api/transactions/d-1/documents/doc-1/signatures": { body: complianceFile({}, [halfSigned]) },
      "POST /bff/api/transactions/d-1/signers/s-2/sign": { body: complianceFile({}, [signed]) },
    });
    renderSection(coordinator);
    const agreement = within(await row("Purchase agreement"));
    await userEvent.click(agreement.getByRole("button", { name: "Send for signature: Purchase agreement" }));
    await agreement.findByRole("list", { name: "Signers of Purchase agreement" });
    expect(heading("Purchase agreement")).toHaveFocus();
    await userEvent.click(agreement.getByRole("button", { name: "Record signature of Sam Seller on Purchase agreement" }));
    await screen.findByText("Sam Seller's signature recorded");
    expect(heading("Purchase agreement")).toHaveFocus();
  });

  it("goes to the section's heading after generating the checklist", async () => {
    mockFetch({
      [FILE]: { body: complianceFile({ state: undefined }, [ready]) },
      "POST /bff/api/transactions/d-1/checklist": { body: complianceFile({ state: "ready_to_approve" }, [ready]) },
    });
    renderSection(coordinator);
    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    await screen.findByText("Checklist generated");
    expect(heading("Documents & compliance")).toHaveFocus();
  });

  it("goes to the section's heading after approving the file", async () => {
    mockFetch({
      [FILE]: { body: complianceFile({ state: "ready_to_approve" }, [ready]) },
      "POST /bff/api/transactions/d-1/checklist/approve": { body: complianceFile({ state: "approved", approvedBy: "u-compliance", approvedAt: "2027-01-10T10:00:00.000Z" }, [ready]) },
    });
    renderSection(compliance);
    await userEvent.click(await screen.findByRole("button", { name: "Approve file" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, approve file" }));
    await screen.findByText(/^Approved by Morgan Compliance/);
    expect(heading("Documents & compliance")).toHaveFocus();
  });

  it("stays on the upload button after uploading, and after a refused file", async () => {
    mockFetch({ [FILE]: { body: complianceFile() }, [UPLOAD]: { body: complianceFile({}, [ready]) } });
    renderSection(agent);
    const loan = await row("Loan approval");
    await userEvent.upload(fileInput(loan), pdf());
    const button = await within(loan).findByRole("button", { name: "Upload new version of Loan approval" });
    await screen.findByText("Loan approval uploaded");
    expect(button).toHaveFocus();

    await userEvent.setup({ applyAccept: false }).upload(fileInput(loan), new File(["hi"], "notes.txt", { type: "text/plain" }));
    await within(loan).findByRole("alert");
    expect(within(loan).getByRole("button", { name: "Upload new version of Loan approval" })).toHaveFocus();
  });

  it("leaves the focus alone when the user moved it during the request", async () => {
    let answer!: (response: MockResponse) => void;
    mockFetch({ [FILE]: { body: complianceFile({}, [withReviewer]) }, [REVIEW]: () => new Promise((resolve) => (answer = resolve)) });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    const link = loan.getByRole("link", { name: "Open Loan approval, version 1" });
    link.focus();
    answer({ body: complianceFile({}, [checklistItem("loan_approval", { status: "accepted", versions: [documentVersion({ review: { decision: "accepted", reviewerId: "u-compliance", decidedAt: "2027-01-07T11:00:00.000Z" } })] })]) });
    await loan.findByText("Accepted");
    expect(link).toHaveFocus();
  });

  it("keeps the buttons off after a conflict until the newer file is shown, then follows the rule", async () => {
    const replaced = checklistItem("loan_approval", { status: "ready_for_review", versions: [documentVersion({ id: "doc-2", version: 2, fileName: "fixed.pdf" }), documentVersion()] });
    let loads = 0;
    let newer!: (response: MockResponse) => void;
    mockFetch({
      [FILE]: () => (loads++ === 0 ? { body: complianceFile({}, [withReviewer]) } : new Promise((resolve) => (newer = resolve))),
      [REVIEW]: conflict("A newer version was uploaded. Review that one."),
    });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    await waitFor(() => expect(loads).toBe(2));
    expect(loan.getByRole("button", { name: "Accept Loan approval" })).toBeDisabled();
    newer({ body: complianceFile({}, [replaced]) });
    await loan.findByText(/fixed\.pdf/);
    expect(loan.getByRole("button", { name: "Accept Loan approval" })).toBeEnabled();
    // The new version starts its review actions afresh, so the button that was used is gone.
    expect(screen.getByRole("heading", { name: "Loan approval" })).toHaveFocus();
  });
});

describe("approving the file", () => {
  const reviewed = complianceFile({ state: "ready_to_approve" }, [ready]);
  const approved: ComplianceFile = { ...reviewed, state: "approved", approvedBy: "u-compliance", approvedAt: "2027-01-10T10:00:00.000Z" };

  it("asks first, because it is final; then the actions are gone and the documents stay open to read", async () => {
    const fetch = mockFetch({ [FILE]: { body: reviewed }, "POST /bff/api/transactions/d-1/checklist/approve": { body: approved } });
    renderSection(compliance);
    await userEvent.click(await screen.findByRole("button", { name: "Approve file" }));
    expect(screen.getByText("Approval is final: nobody can change these documents afterwards.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetch).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Approve file" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, approve file" }));
    expect(await screen.findByText("Approved by Morgan Compliance on Jan 10, 2027. These documents can't change any more.")).toBeInTheDocument();
    expect(buttons()).toEqual([]);
    expect(screen.getByRole("link", { name: "Open Loan approval, version 1" })).toBeInTheDocument();
  });

  it("is the reviewer's alone", async () => {
    mockFetch({ [FILE]: { body: reviewed } });
    renderSection(coordinator);
    await row("Loan approval");
    expect(screen.queryByRole("button", { name: "Approve file" })).not.toBeInTheDocument();
  });
});

describe("who sees which actions", () => {
  const file = complianceFile({ state: "needs_review" }, [halfSigned, ready]);

  it.each([
    ["the agent uploads", agent, true, [/^Upload/]],
    ["the reviewer reviews", compliance, true, [/^Accept/, /^Reject/]],
    ["admin reads", admin, true, []],
    ["nobody changes a closed transaction", coordinator, false, []],
  ] as const)("%s", async (_name, user, active, allowed) => {
    mockFetch({ [FILE]: { body: file } });
    renderSection(user, { active });
    await row("Loan approval");
    const names = buttons();
    expect(names.length > 0).toBe(allowed.length > 0);
    expect(names.filter((name) => !allowed.some((pattern) => pattern.test(name ?? "")))).toEqual([]);
    for (const pattern of allowed) expect(names.some((name) => pattern.test(name ?? ""))).toBe(true);
  });
});

it("offers Retry while documents aren't available", async () => {
  let down = true;
  mockFetch({ [FILE]: () => (down ? { status: 503, body: { error: { code: "service_unavailable", message: "x" } } } : { body: complianceFile() }) });
  renderSection(finance);
  expect(await screen.findByRole("alert")).toHaveTextContent("Documents aren't available right now.");
  down = false;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await row("Loan approval")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("comes into view when the link asks for it", async () => {
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  mockFetch({ [FILE]: { body: complianceFile() } });
  const { unmount } = renderSection(compliance, { path: "/transactions/d-1#documents" });
  await row("Loan approval");
  await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
  expect((scroll.mock.contexts[0] as Element).id).toBe("documents");
  unmount();
  renderSection(compliance);
  await row("Loan approval");
  expect(scroll).toHaveBeenCalledTimes(1);
});
