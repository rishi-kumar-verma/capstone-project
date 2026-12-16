import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));

(containersDisabled ? describe.skip : describe)("compliance migrations on Postgres 16", () => {
  let postgres: StartedService;
  let client: pg.Client;

  beforeAll(async () => {
    postgres = await startPostgres();
    client = new pg.Client({ connectionString: postgres.url });
    await client.connect();
    await client.query("CREATE SCHEMA compliance");
    await migrate(postgres.url, MIGRATIONS, "compliance");
  });
  afterAll(async () => {
    await client?.end();
    await postgres?.stop();
  });

  it("creates the owned records", async () => {
    const { rows } = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'compliance' ORDER BY table_name",
    );
    expect(rows.map((r) => r.table_name)).toEqual([
      "audit_events",
      "checklists",
      "documents",
      "envelopes",
      "pgmigrations",
      "reviews",
      "signers",
    ]);
  });

  const transaction = randomUUID();
  const insertDocument = (id: string, version: number, over: { item?: string; type?: string; bytes?: number } = {}) =>
    client.query(
      `INSERT INTO compliance.documents
         (id, transaction_id, item, version, file_name, content_type, size_bytes, sha256, object_key, uploaded_by, uploaded_at)
       VALUES ($1, $2, $3, $4, 'a.pdf', $5, $6, 'abc', $7, 'u-casey', now())`,
      [id, transaction, over.item ?? "loan_approval", version, over.type ?? "application/pdf", over.bytes ?? 10, `transactions/${transaction}/${id}`],
    );

  it("keeps one row per version of an item", async () => {
    await insertDocument(randomUUID(), 1);
    await insertDocument(randomUUID(), 2);
    await insertDocument(randomUUID(), 1, { item: "appraisal_report" });
    await expect(insertDocument(randomUUID(), 2)).rejects.toThrow(/unique/i);
  });

  it.each([
    ["an unknown item", { item: "selfie" }],
    ["another type of file", { type: "text/html" }],
    ["an empty file", { bytes: 0 }],
    ["a file over 10 MB", { bytes: 10 * 1024 * 1024 + 1 }],
  ])("refuses %s", async (_name, over) => {
    await expect(insertDocument(randomUUID(), 9, over)).rejects.toThrow(/check constraint/i);
  });

  it("allows only known decisions, and a rejection only with a reason", async () => {
    const id = randomUUID();
    await insertDocument(id, 3);
    const review = (decision: string, reason: string | null) =>
      client.query(
        `INSERT INTO compliance.reviews (id, document_id, decision, reason, reviewer_id, decided_at)
         VALUES (gen_random_uuid(), $1, $2, $3, 'u-compliance', now())`,
        [id, decision, reason],
      );
    await review("accepted", null);
    await review("rejected", "Blurred");
    await expect(review("maybe", "x")).rejects.toThrow(/check constraint/i);
    await expect(review("rejected", null)).rejects.toThrow(/check constraint/i);
  });

  it("is approved exactly when somebody approved it", async () => {
    const checklist = (state: string, approvedBy: string | null) =>
      client.query(
        `INSERT INTO compliance.checklists
           (transaction_id, address, closing_date, generated_by, generated_at, approved_by, approved_at, state, ready_items, accepted_items)
         VALUES (gen_random_uuid(), '12 Harbour St', '2027-02-15', 'u-casey', now(), $2, CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, $1, 0, 0)`,
        [state, approvedBy],
      );
    await checklist("waiting", null);
    await checklist("approved", "u-compliance");
    await expect(checklist("approved", null)).rejects.toThrow(/check constraint/i);
    await expect(checklist("waiting", "u-compliance")).rejects.toThrow(/check constraint/i);
  });

  const insertEvent = (eventId: string, outcome = "success") =>
    client.query(
      `INSERT INTO compliance.audit_events (event_id, occurred_at, source, actor_id, action, resource_type, resource_id, outcome)
       VALUES ($1, now(), 'transaction-go', 'u-coordinator', 'milestone.complete', 'transaction', 't-1', $2)`,
      [eventId, outcome],
    );

  it("stores each audit event id once", async () => {
    const id = randomUUID();
    await insertEvent(id);
    await expect(insertEvent(id)).rejects.toThrow(/unique/i);
  });

  it("allows only known audit outcomes", async () => {
    await expect(insertEvent(randomUUID(), "maybe")).rejects.toThrow(/check constraint/i);
  });

  it.each([
    ["UPDATE", "UPDATE compliance.audit_events SET action = 'edited.action'"],
    ["DELETE", "DELETE FROM compliance.audit_events"],
    ["TRUNCATE", "TRUNCATE compliance.audit_events"],
  ])("refuses %s on audit_events, even for the table's owner", async (_name, sql) => {
    await insertEvent(randomUUID());
    await expect(client.query(sql)).rejects.toThrow("audit_events is append-only");
  });

  it("takes UPDATE, DELETE and TRUNCATE away from the role that ran the migration", async () => {
    const { rows } = await client.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.table_privileges
       WHERE table_schema = 'compliance' AND table_name = 'audit_events' AND grantee = current_user`,
    );
    const granted = rows.map((r) => r.privilege_type);
    expect(granted).toEqual(expect.arrayContaining(["INSERT", "SELECT"]));
    for (const privilege of ["UPDATE", "DELETE", "TRUNCATE"]) expect(granted).not.toContain(privilege);
  });

  it("is idempotent", async () => {
    await expect(migrate(postgres.url, MIGRATIONS, "compliance")).resolves.toBeUndefined();
  });
});
