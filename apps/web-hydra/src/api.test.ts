import { describe, expect, it } from "vitest";
import { api, ApiError, documentUrl } from "./api";
import { complianceFile, mockFetch, partnerTask } from "./test-utils";

describe("api", () => {
  it("sends JSON with the idempotency key and returns the body", async () => {
    const fetch = mockFetch({ "POST /bff/api/transactions": { status: 201, body: { id: "d-9" } } });
    const created = await api.createTransaction(
      { propertyAddress: "1 A St", office: "X", acceptedDate: "2027-01-01", closingDate: "2027-02-01", parties: [] },
      "key-1",
    );
    expect(created).toEqual({ id: "d-9" });
    const init = fetch.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("key-1");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(init.credentials).toBe("same-origin");
  });

  it("turns error envelopes into ApiError with fields", async () => {
    mockFetch({
      "GET /bff/views/transaction/d-1": {
        status: 400,
        body: { error: { code: "validation_failed", message: "bad", fields: [{ field: "office", message: "is required" }] }, requestId: "r1" },
      },
    });
    const err = await api.transactionView("d-1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: "validation_failed", requestId: "r1", fields: [{ field: "office" }] });
  });

  it("copes with non-JSON failures", async () => {
    vi_stubText(502, "Bad Gateway");
    const err = await api.session().catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502, code: "http_502" });
  });

  it("builds list queries", async () => {
    const fetch = mockFetch({ "GET /bff/api/transactions": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } } });
    await api.listTransactions({ q: "oak", status: "active", page: 2 });
    expect(String(fetch.mock.calls[0]![0])).toBe("/bff/api/transactions?q=oak&status=active&page=2&pageSize=20");
  });
});

describe("documents", () => {
  it("uploads the file itself, with its name percent-encoded in a header", async () => {
    const fetch = mockFetch({ "POST /bff/api/transactions/d-1/documents": { body: complianceFile() } });
    const file = new File(["%PDF-"], "Überweisung 🏠.pdf", { type: "application/pdf" });
    expect((await api.uploadDocument("d-1", "loan_approval", file)).items).toHaveLength(6);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe("/bff/api/transactions/d-1/documents?item=loan_approval"); // never the name: URLs end up in logs
    expect(init!.body).toBe(file);
    const headers = new Headers(init!.headers);
    expect(headers.get("Content-Type")).toBe("application/pdf");
    expect(headers.get("X-File-Name")).toBe("%C3%9Cberweisung%20%F0%9F%8F%A0.pdf");
  });

  it("links to a version's content", () => {
    expect(documentUrl("d-1", "doc-1")).toBe("/bff/api/transactions/d-1/documents/doc-1/content");
  });

  it("lists the reviewer's files by state, or all of them", async () => {
    const fetch = mockFetch({ "GET /bff/api/compliance/files": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } } });
    await api.complianceFiles({ state: "needs_review", page: 2 });
    await api.complianceFiles({});
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "/bff/api/compliance/files?state=needs_review&page=2&pageSize=20",
      "/bff/api/compliance/files?page=1&pageSize=20",
    ]);
  });
});

describe("partner tasks", () => {
  it("assigns with the idempotency key and updates one task", async () => {
    const fetch = mockFetch({
      "POST /bff/api/transactions/d-1/partner-tasks": { status: 201, body: partnerTask() },
      "POST /bff/api/transactions/d-1/partner-tasks/t-1/status": { body: partnerTask({ status: "blocked" }) },
    });
    const body = { partnerType: "mortgage", title: "Loan approval", company: "First Bank", slaHours: 504 } as const;
    expect((await api.assignPartnerTask("d-1", body, "key-1")).id).toBe("t-1");
    const assign = fetch.mock.calls[0]![1]!;
    expect(new Headers(assign.headers).get("Idempotency-Key")).toBe("key-1");
    expect(JSON.parse(String(assign.body))).toEqual(body);

    expect((await api.updatePartnerTask("d-1", "t-1", { status: "blocked", note: "No tax return" })).status).toBe("blocked");
    expect(JSON.parse(String(fetch.mock.calls[1]![1]!.body))).toEqual({ status: "blocked", note: "No tax return" });
  });

  it("lists the open tasks by partner type and health", async () => {
    const fetch = mockFetch({ "GET /bff/api/partner-tasks": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } } });
    await api.openPartnerTasks({ partnerType: "escrow", health: "overdue", page: 2 });
    await api.openPartnerTasks({});
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "/bff/api/partner-tasks?partnerType=escrow&health=overdue&page=2&pageSize=20",
      "/bff/api/partner-tasks?page=1&pageSize=20",
    ]);
  });
});

function vi_stubText(status: number, text: string) {
  globalThis.fetch = (async () => new Response(text, { status })) as typeof fetch;
}
