import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AUDIT_ACTIONS } from "@brokerflow/api-contracts";
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../api";
import { actionLabel } from "../audit-format";
import { auditEntry, mockFetch, renderAt } from "../test-utils";
import { ActivitySection } from "./ActivitySection";

const ACTIVITY = "GET /bff/api/transactions/d-1/activity";
const page = (items: AuditEntry[], total = items.length, pageNo = 1) => ({ body: { items, page: { page: pageNo, pageSize: 20, total } } });

describe("ActivitySection", () => {
  it("reads each event as a sentence, newest first", async () => {
    mockFetch({
      [ACTIVITY]: page([
        auditEntry({ eventId: "e-2", details: { milestone: "Home inspection", evidence: "Report received" } }),
        auditEntry({ eventId: "e-1", action: "transaction.create", details: { address: "12 Harbour St", office: "Downtown" } }),
      ]),
    });
    renderAt(<ActivitySection transactionId="d-1" />);
    const rows = within(await screen.findByRole("list", { name: "Activity" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Casey Coordinator completed Home inspection · Evidence: Report received");
    expect(rows[1]).toHaveTextContent("Casey Coordinator opened this transaction");
    const time = within(rows[0]!).getByText(/Dec 13/);
    expect(time).toHaveAttribute("dateTime", "2026-12-13T12:00:00.000Z");
    expect(time).toHaveAttribute("title");
  });

  it("reads the document events as sentences", async () => {
    const item = { item: "Purchase agreement", version: "2" };
    const events: [Partial<AuditEntry>, string][] = [
      [{ action: "document.upload", details: { ...item, sha256: "abc" } }, "uploaded Purchase agreement (version 2)"],
      [{ action: "checklist.generate", details: {} }, "generated the checklist"],
      [{ action: "signature.request", details: { ...item, signers: "3" } }, "requested signatures on Purchase agreement (version 2)"],
      [{ action: "signature.record", details: { ...item, signer: "Alex Buyer" } }, "recorded a signature on Purchase agreement (version 2) · Signer: Alex Buyer"],
      [{ action: "document.accept", details: item }, "accepted Purchase agreement (version 2)"],
      [{ action: "document.reject", details: { ...item, reason: "Blurred" } }, "rejected Purchase agreement (version 2) · Reason: Blurred"],
      [{ action: "checklist.approve", details: {} }, "approved the compliance file"],
      // Recorded by the gateway, which knows only the ids.
      [{ action: "document.accept", outcome: "failure", details: { documentId: "doc-1", status: "409" } }, "tried to accept a document"],
      [{ action: "compliance.review", outcome: "denied", details: {} }, "tried to review the documents"],
    ];
    mockFetch({ [ACTIVITY]: page(events.map(([over], i) => auditEntry({ eventId: `e-${i}`, ...over }))) });
    renderAt(<ActivitySection transactionId="d-1" />);
    const rows = within(await screen.findByRole("list", { name: "Activity" })).getAllByRole("listitem");
    events.forEach(([, sentence], i) => expect(rows[i]).toHaveTextContent(`Casey Coordinator ${sentence}`));
  });

  it("reads the partner task events as sentences", async () => {
    const task = { partner: "Mortgage", task: "Loan approval" };
    const events: [Partial<AuditEntry>, string][] = [
      [{ action: "partner.assign", details: { ...task, company: "First Bank", due: "2027-01-27T09:00:00Z" } }, "assigned Loan approval · Company: First Bank"],
      [{ action: "partner.update", details: { ...task, status: "In progress" } }, "updated Loan approval · Status: In progress"],
      [{ action: "partner.update", details: { ...task, status: "Blocked", note: "No tax return" } }, "updated Loan approval · Status: Blocked · Note: No tax return"],
      // Recorded by the gateway, which knows no title; its status is the HTTP status, which says nothing to the reader.
      [{ action: "partner.assign", outcome: "failure", details: { status: "409" } }, "tried to assign a partner task"],
      [{ action: "partner.update", outcome: "failure", details: { taskId: "t-1", status: "409" } }, "tried to update a partner task"],
      [{ action: "partner.manage", outcome: "denied", details: {} }, "tried to change partner tasks"],
      [{ action: "partner.read", outcome: "denied", details: {} }, "tried to view partner tasks"],
    ];
    mockFetch({ [ACTIVITY]: page(events.map(([over], i) => auditEntry({ eventId: `e-${i}`, ...over }))) });
    renderAt(<ActivitySection transactionId="d-1" />);
    const rows = within(await screen.findByRole("list", { name: "Activity" })).getAllByRole("listitem");
    events.forEach(([, sentence], i) => expect(rows[i]!.firstElementChild).toHaveTextContent(new RegExp(`^Casey Coordinator ${sentence}$`)));
  });

  it("has a label for every action the Audit log can filter by", () => {
    expect(AUDIT_ACTIONS.filter((action) => actionLabel(action) === action)).toEqual([]);
  });

  it("shows refused and failed events with their outcome in words", async () => {
    mockFetch({ [ACTIVITY]: page([auditEntry({ actorName: "Riley Agent", outcome: "denied", details: { milestone: "Appraisal" } })]) });
    renderAt(<ActivitySection transactionId="d-1" />);
    const row = (await screen.findAllByRole("listitem"))[0]!;
    expect(row).toHaveTextContent("Riley Agent tried to complete Appraisal");
    expect(within(row).getByText("Denied")).toBeInTheDocument();
  });

  it("loads 20 at a time with Show more", async () => {
    const first = Array.from({ length: 20 }, (_, i) => auditEntry({ eventId: `e-${i}` }));
    const fetch = mockFetch({
      [ACTIVITY]: ({ url }) => (url.includes("page=2") ? page([auditEntry({ eventId: "e-20" })], 21, 2) : page(first, 21)),
    });
    renderAt(<ActivitySection transactionId="d-1" />);
    await screen.findByRole("list", { name: "Activity" });
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(21));
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(String(fetch.mock.calls.at(-1)![0])).toContain("page=2&pageSize=20");
  });

  it("offers Retry while compliance-node is unavailable", async () => {
    let down = true;
    mockFetch({
      [ACTIVITY]: () =>
        down ? { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } : page([auditEntry()]),
    });
    renderAt(<ActivitySection transactionId="d-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Activity isn't available right now.");
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("list", { name: "Activity" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when there is no activity yet, and refreshes on request", async () => {
    const fetch = mockFetch({ [ACTIVITY]: page([]) });
    renderAt(<ActivitySection transactionId="d-1" />);
    expect(await screen.findByText("No activity yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });
});
