import { once } from "node:events";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { common, compliance } from "@brokerflow/contracts";
import { authFor, makeApp, PDF } from "./test-helpers.js";

const FILE = "/api/v3/transactions/t-1/documents";
const uploadHeaders = async () => ({
  ...(await authFor("coordinator")),
  // As browsers and the web server send it. Otherwise Node closes the connection with the answer, and a client
  // that is still sending sees a reset instead of the 413.
  Connection: "keep-alive",
  "Content-Type": "application/pdf",
  "X-File-Name": encodeURIComponent("Überweisung 🏠.pdf"),
});
const upload = async (app: ReturnType<typeof makeApp>["app"], body: Buffer | string = PDF, { item = "loan_approval", headers = {} } = {}) =>
  request(app)
    .post(`${FILE}?item=${item}`)
    .set({ ...(await uploadHeaders()), ...headers })
    .send(body);

describe("reading", () => {
  test("GET …/documents answers the file, without empty fields", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get(FILE).set(await authFor("agent"));
    expect(res.status).toBe(200);
    expect(clients.compliance.getComplianceFile.mock.calls[0]).toEqual([expect.objectContaining({ userId: "u-agent", scope: "own" }), "t-1"]);
    expect(res.body).toMatchObject({
      transactionId: "t-1",
      state: "waiting",
      generatedBy: "u-coordinator",
      generatedAt: "2027-01-06T08:00:00.000Z",
    });
    expect(res.body).not.toHaveProperty("approvedBy");
    expect(res.body.items).toHaveLength(6);
    expect(res.body.items[0]).toEqual({
      type: "purchase_agreement",
      signedBy: ["buyer", "seller"],
      status: "awaiting_signatures",
      versions: [
        {
          id: "d-1",
          version: 1,
          fileName: "d-1.pdf",
          contentType: "application/pdf",
          sizeBytes: PDF.length,
          sha256: "abc",
          uploadedBy: "u-agent",
          uploadedAt: "2027-01-06T09:00:00.000Z",
          sentForSignatureAt: "2027-01-06T10:00:00.000Z",
          signers: [
            { id: "s-1", role: "buyer", name: "Alex Buyer", signedAt: "2027-01-07T10:00:00.000Z", recordedBy: "u-coordinator" },
            { id: "s-2", role: "seller", name: "Sam Seller" },
          ],
        },
      ],
    });
    expect(res.body.items[4].versions[0].review).toEqual({
      decision: "rejected",
      reason: "Blurred",
      reviewerId: "u-compliance",
      decidedAt: "2027-01-07T11:00:00.000Z",
    });
  });

  test("a file before its checklist has no state", async () => {
    const { app, clients } = makeApp();
    clients.compliance.getComplianceFile.mockResolvedValueOnce(new compliance.ComplianceFile({ transactionId: "t-1", items: [] }));
    const res = await request(app).get(FILE).set(await authFor("agent"));
    expect(res.body).toEqual({ transactionId: "t-1", items: [] });
  });

  test("outside the caller's scope, the file and its documents are not found", async () => {
    const { app, clients } = makeApp();
    for (const path of [FILE, `${FILE}/d-1/content`]) {
      clients.transaction.getTransaction.mockRejectedValueOnce(new common.NotFound({ message: "transaction t-1 not found" }));
      expect((await request(app).get(path).set(await authFor("agent"))).status).toBe(404);
    }
    expect(clients.compliance.getComplianceFile).not.toHaveBeenCalled();
    expect(clients.compliance.getDocumentContent).not.toHaveBeenCalled();
  });

  test("GET …/content answers the bytes, to open in the browser and never to sniff or cache", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get(`${FILE}/d-1/content`).set(await authFor("admin")).responseType("blob");
    expect(res.status).toBe(200);
    expect(clients.compliance.getDocumentContent.mock.calls[0]!.slice(1)).toEqual(["t-1", "d-1"]);
    expect((res.body as Buffer).equals(PDF)).toBe(true);
    expect(res.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-length": String(PDF.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
    expect(res.headers["content-disposition"]).toMatch(/^inline; /);
    expect(res.headers["content-disposition"]).toContain("filename*=UTF-8''%C3%9Cberweisung%20%F0%9F%8F%A0.pdf");
  });

  test.each([
    ["deal.pdf", 'inline; filename="deal.pdf"'],
    ['the "final" deal.pdf', 'inline; filename="the \\"final\\" deal.pdf"'],
    // Browsers read an accent in a header's bytes differently, so it travels percent-encoded, beside a plain name.
    ["José Müller.pdf", "inline; filename=\"Jos? M?ller.pdf\"; filename*=UTF-8''Jos%C3%A9%20M%C3%BCller.pdf"],
    // The name never decides the type: as text/html, an upload would run as a page of the app.
    ["notes.html", 'inline; filename="notes.html"'],
  ])("GET …/content names the document %s, and keeps its stored type", async (fileName, disposition) => {
    const { app, clients } = makeApp();
    clients.compliance.getDocumentContent.mockResolvedValueOnce(new compliance.DocumentContent({ fileName, contentType: "application/pdf", content: PDF }));
    const res = await request(app).get(`${FILE}/d-1/content`).set(await authFor("agent")).responseType("blob");
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toBe(disposition);
    expect(res.headers["content-type"]).toBe("application/pdf");
  });
});

describe("uploading", () => {
  test("sends the bytes, the item and the decoded name", async () => {
    const { app, clients, audits } = makeApp();
    const res = await upload(app);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(6);
    const [rc, req] = clients.compliance.uploadDocument.mock.calls[0]!;
    expect(rc).toMatchObject({ userId: "u-coordinator", scope: "all" });
    expect(req).toMatchObject({ transactionId: "t-1", item: compliance.ChecklistItemType.LOAN_APPROVAL, fileName: "Überweisung 🏠.pdf" });
    expect(req.content.equals(PDF)).toBe(true);
    expect(audits()).toEqual([]); // compliance-node records what it did
  });

  test.each(["text/plain", "application/json", "multipart/form-data; boundary=x"])("refuses the type %s", async (type) => {
    const { app, clients } = makeApp();
    const res = await upload(app, "{}", { headers: { "Content-Type": type } });
    expect(res.status).toBe(415);
    expect(res.body.error).toEqual({ code: "unsupported_media_type", message: WRONG_FILE_TYPE });
    expect(clients.compliance.uploadDocument).not.toHaveBeenCalled();
  });

  test("refuses more than 10 MB, whether the length is declared or not", async () => {
    const { app, clients } = makeApp();
    const tooLarge = Buffer.alloc(MAX_DOCUMENT_BYTES + 1);
    const declared = await upload(app, tooLarge);
    expect(declared.status).toBe(413);
    expect(declared.body.error).toEqual({ code: "file_too_large", message: FILE_TOO_LARGE });

    const chunked = request(app).post(`${FILE}?item=loan_approval`).set(await uploadHeaders());
    for (let sent = 0; sent < tooLarge.length; sent += 1024 * 1024) chunked.write(tooLarge.subarray(sent, sent + 1024 * 1024));
    expect((await chunked).status).toBe(413);
    expect(clients.compliance.uploadDocument).not.toHaveBeenCalled();
  });

  test("an unknown item or a name that can't be decoded is a 400 that names the field", async () => {
    const { app, audits } = makeApp();
    const item = await upload(app, PDF, { item: "selfie" });
    expect(item.body.error.fields).toEqual([{ field: "item", message: "Choose an item on the checklist." }]);
    const name = await upload(app, PDF, { headers: { "X-File-Name": "%E0%A4%A" } });
    expect(name.status).toBe(400);
    expect(name.body.error.fields).toEqual([{ field: "fileName", message: "Use a file name of 1 to 200 characters." }]);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "document.upload", outcome: "failure", resourceId: "t-1", details: { status: "400" } }),
      expect.objectContaining({ action: "document.upload", outcome: "failure", details: { item: "Loan approval", status: "400" } }),
    ]);
  });

  test("the permission is checked before the body arrives", async () => {
    const server = createServer(makeApp().app).listen(0, "127.0.0.1");
    await once(server, "listening");
    const req = httpRequest({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      method: "POST",
      path: `${FILE}?item=loan_approval`,
      headers: { ...(await authFor("finance")), "Content-Type": "application/pdf", "Content-Length": 1000 },
    });
    req.flushHeaders(); // and never a body
    const [res] = (await once(req, "response")) as [IncomingMessage];
    expect(res.statusCode).toBe(403);
    req.destroy();
    server.close();
  });
});

describe("the other changes", () => {
  const cases = [
    { path: "checklist", operation: "generateChecklist", args: ["t-1"], action: "checklist.generate", details: {}, role: "coordinator" },
    { path: "documents/d-1/signatures", operation: "sendForSignature", args: ["t-1", "d-1"], action: "signature.request", details: { documentId: "d-1" }, role: "coordinator" },
    { path: "signers/s-2/sign", operation: "recordSignature", args: ["t-1", "s-2"], action: "signature.record", details: { signerId: "s-2" }, role: "coordinator" },
    { path: "checklist/approve", operation: "approveFile", args: ["t-1"], action: "checklist.approve", details: {}, role: "compliance" },
  ] as const;

  test.each(cases)("POST …/$path calls $operation, and records a failure", async ({ path, operation, args, action, details, role }) => {
    const { app, clients, audits } = makeApp();
    const post = async () => request(app).post(`/api/v3/transactions/t-1/${path}`).set(await authFor(role)).send({});
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(6);
    expect(clients.compliance[operation].mock.calls[0]!.slice(1)).toEqual(args);
    expect(audits()).toEqual([]);

    clients.compliance[operation].mockRejectedValueOnce(new common.Conflict({ message: "This file is approved, so its documents can't change." }));
    const refused = await post();
    expect(refused.status).toBe(409);
    expect(refused.body.error).toEqual({ code: "conflict", message: "This file is approved, so its documents can't change." });
    expect(audits()).toEqual([expect.objectContaining({ action, outcome: "failure", resourceType: "transaction", resourceId: "t-1", details: { ...details, status: "409" } })]);
  });

  test("POST …/review sends the decision; a rejection needs its reason", async () => {
    const { app, clients, audits } = makeApp();
    const review = async (body: object) => request(app).post(`${FILE}/d-1/review`).set(await authFor("compliance")).send(body);
    expect((await review({ decision: "accepted" })).status).toBe(200);
    expect(clients.compliance.reviewDocument.mock.calls[0]![1]).toMatchObject({ transactionId: "t-1", documentId: "d-1", decision: compliance.ReviewDecision.ACCEPTED });
    await review({ decision: "rejected", reason: "Blurred" });
    expect(clients.compliance.reviewDocument.mock.calls[1]![1]).toMatchObject({ decision: compliance.ReviewDecision.REJECTED, reason: "Blurred" });

    const without = await review({ decision: "rejected" });
    expect(without.status).toBe(400);
    expect(without.body.error.fields).toEqual([{ field: "reason", message: "Give a reason." }]);
    expect(audits()).toEqual([expect.objectContaining({ action: "document.reject", outcome: "failure", details: { documentId: "d-1", status: "400" } })]);
  });

  test("a dependency that is down is named", async () => {
    const { app, clients } = makeApp();
    clients.compliance.uploadDocument.mockRejectedValueOnce(new common.Unavailable({ message: "document storage did not answer", dependency: "document storage" }));
    const res = await upload(app);
    expect(res.status).toBe(503);
    expect(res.body.error.message).toBe("Can't reach document storage right now. Try again.");
  });
});

test("GET /compliance/files maps the state and the page", async () => {
  const { app, clients } = makeApp();
  const auth = await authFor("compliance");
  const res = await request(app).get("/api/v3/compliance/files?state=needs_review&page=2").set(auth);
  expect(res.body).toEqual({
    items: [{ transactionId: "t-1", address: "12 Harbour St", closingDate: "2027-02-15", state: "needs_review", readyItems: 2, acceptedItems: 3, totalItems: 6 }],
    page: { page: 1, pageSize: 20, total: 1 },
  });
  expect(clients.compliance.listFiles.mock.calls[0]!.slice(1)).toEqual([
    expect.objectContaining({ state: compliance.FileState.NEEDS_REVIEW }),
    expect.objectContaining({ page: 2, pageSize: 20 }),
  ]);
  await request(app).get("/api/v3/compliance/files").set(auth);
  expect(clients.compliance.listFiles.mock.calls[1]![1].state ?? undefined).toBeUndefined();
  expect((await request(app).get("/api/v3/compliance/files?state=lost").set(auth)).status).toBe(400);
});

describe("a body labelled as JSON", () => {
  const json = { "Content-Type": "application/json", Connection: "keep-alive", "X-File-Name": encodeURIComponent("a.pdf") };
  const big = Buffer.alloc(100 * 1024 + 1, "x");

  test("is refused as unauthenticated, before it is read, without a token", async () => {
    const { app, clients, audits } = makeApp();
    // Written as bytes: superagent would serialise a Buffer sent under a JSON type, and the body would be valid JSON.
    const req = request(app).post(`${FILE}?item=loan_approval`).set(json);
    req.write(PDF);
    const res = await req;
    expect(res.status).toBe(401);
    expect(clients.compliance.uploadDocument).not.toHaveBeenCalled();
    expect(audits()).toEqual([]);
  });

  test("is refused as unauthenticated on every spelling of the upload path the router takes", async () => {
    const { app, clients } = makeApp();
    for (const path of ["/api/v3/transactions/t-1/documents/", "/API/v3/Transactions/t-1/Documents"]) {
      const req = request(app).post(`${path}?item=loan_approval`).set(json);
      req.write(PDF);
      expect((await req).status).toBe(401);
    }
    expect(clients.compliance.uploadDocument).not.toHaveBeenCalled();
  });

  test("is refused as the wrong type with a token that may upload, small or above 100 KB", async () => {
    const { app, clients, audits } = makeApp();
    for (const body of [PDF, big]) {
      const req = request(app)
        .post(`${FILE}?item=loan_approval`)
        .set({ ...(await authFor("coordinator")), ...json });
      for (let sent = 0; sent < body.length; sent += 16 * 1024) req.write(body.subarray(sent, sent + 16 * 1024));
      const res = await req;
      expect(res.status).toBe(415);
      expect(res.body.error).toEqual({ code: "unsupported_media_type", message: WRONG_FILE_TYPE });
    }
    expect(clients.compliance.uploadDocument).not.toHaveBeenCalled();
    const refusal = expect.objectContaining({
      action: "document.upload",
      outcome: "failure",
      resourceType: "transaction",
      resourceId: "t-1",
      details: { item: "Loan approval", status: "415" },
    });
    expect(audits()).toEqual([refusal, refusal]);
  });

  test("an agent's upload carries the agent's own scope and email", async () => {
    const { app, clients } = makeApp();
    const res = await upload(app, PDF, { headers: {} });
    expect(res.status).toBe(200);
    expect(clients.compliance.uploadDocument.mock.calls[0]![0]).toMatchObject({ userId: "u-coordinator", scope: "all" });
    const agent = await request(app)
      .post(`${FILE}?item=loan_approval`)
      .set({ ...(await authFor("agent")), "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent("a.pdf") })
      .send(PDF);
    expect(agent.status).toBe(200);
    expect(clients.compliance.uploadDocument.mock.calls[1]![0]).toMatchObject({
      userId: "u-agent",
      role: "agent",
      scope: "own",
      email: "agent@brokerflow.example",
    });
  });
});
