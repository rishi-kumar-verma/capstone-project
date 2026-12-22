import { describe, expect, test } from "@jest/globals";
import type { z } from "zod";
import { toFieldErrors } from "./errors.js";
import {
  AssignPartnerTaskRequest,
  PARTNER_TASK_DEFAULTS,
  PartnerTask,
  PartnerTaskPage,
  PartnerTasksQuery,
  PartnerType,
  UpdatePartnerTaskRequest,
} from "./partner-tasks.js";
import { ClosingReadiness } from "./transactions.js";

const assign = { partnerType: "title", title: "Title search", company: "Lone Star Title", slaHours: 240 };
const fieldsOf = (schema: z.ZodType, input: unknown) => {
  const result = schema.safeParse(input);
  return result.success ? [] : toFieldErrors(result.error);
};

describe("assigning", () => {
  test("a valid request is trimmed", () => {
    expect(AssignPartnerTaskRequest.parse({ ...assign, title: "  Title search ", company: " Lone Star Title  " })).toEqual(assign);
  });

  test("each wrong field is named, in the words partner-python uses", () => {
    expect(fieldsOf(AssignPartnerTaskRequest, { partnerType: "notary", title: "  ", company: "", slaHours: 0 })).toEqual([
      { field: "partnerType", message: "Choose a partner type." },
      { field: "title", message: "Enter what the partner should do." },
      { field: "company", message: "Enter the partner's company." },
      { field: "slaHours", message: "Use a whole number of hours from 1 to 2,160." },
    ]);
    expect(fieldsOf(AssignPartnerTaskRequest, {})).toHaveLength(4);
  });

  test("the limits are 120 and 100 characters, and 1 to 2,160 whole hours", () => {
    expect(AssignPartnerTaskRequest.safeParse({ ...assign, title: "x".repeat(120), company: "y".repeat(100), slaHours: 2160 }).success).toBe(true);
    expect(fieldsOf(AssignPartnerTaskRequest, { ...assign, title: "x".repeat(121), company: "y".repeat(101) })).toEqual([
      { field: "title", message: "Use at most 120 characters." },
      { field: "company", message: "Use at most 100 characters." },
    ]);
    for (const slaHours of [2161, 1.5, "48", Number.NaN, null]) {
      expect(fieldsOf(AssignPartnerTaskRequest, { ...assign, slaHours })).toEqual([
        { field: "slaHours", message: "Use a whole number of hours from 1 to 2,160." },
      ]);
    }
  });
});

describe("updating", () => {
  test("a note is optional except for blocked and escalated, and blank is absent", () => {
    expect(UpdatePartnerTaskRequest.parse({ status: "done" })).toEqual({ status: "done" });
    expect(UpdatePartnerTaskRequest.parse({ status: "in_progress", note: "   " })).toEqual({ status: "in_progress" });
    expect(UpdatePartnerTaskRequest.parse({ status: "blocked", note: " Waiting for the lender " })).toEqual({
      status: "blocked",
      note: "Waiting for the lender",
    });
    for (const status of ["blocked", "escalated"]) {
      for (const note of [undefined, "  "]) {
        expect(fieldsOf(UpdatePartnerTaskRequest, { status, note })).toEqual([{ field: "note", message: "Say why in a note." }]);
      }
    }
  });

  test("a note has at most 500 characters", () => {
    expect(UpdatePartnerTaskRequest.safeParse({ status: "done", note: "n".repeat(500) }).success).toBe(true);
    expect(fieldsOf(UpdatePartnerTaskRequest, { status: "done", note: "n".repeat(501) })).toEqual([
      { field: "note", message: "Use at most 500 characters." },
    ]);
  });

  test("assigned is not a status to choose", () => {
    for (const status of ["assigned", "paused", undefined]) {
      expect(fieldsOf(UpdatePartnerTaskRequest, { status })).toEqual([
        { field: "status", message: "Choose In progress, Blocked, Escalated or Done." },
      ]);
    }
  });
});

test("the open-tasks list defaults to its first page and filters on the three open healths", () => {
  expect(PartnerTasksQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
  expect(PartnerTasksQuery.parse({ partnerType: "escrow", health: "overdue", page: "2", pageSize: "50" })).toEqual({
    partnerType: "escrow",
    health: "overdue",
    page: 2,
    pageSize: 50,
  });
  expect(PartnerTasksQuery.safeParse({ health: "complete" }).success).toBe(false);
  expect(PartnerTasksQuery.safeParse({ partnerType: "notary" }).success).toBe(false);
  expect(PartnerTasksQuery.safeParse({ pageSize: "101" }).success).toBe(false);
});

test("every partner type has a default task that is itself a valid request", () => {
  expect(PARTNER_TASK_DEFAULTS).toEqual({
    escrow: { title: "Open escrow and confirm the deposit", slaHours: 48 },
    title: { title: "Title search and commitment", slaHours: 240 },
    mortgage: { title: "Loan approval", slaHours: 504 },
    inspection: { title: "Home inspection report", slaHours: 168 },
    appraisal: { title: "Appraisal report", slaHours: 336 },
  });
  for (const partnerType of PartnerType.options) {
    expect(AssignPartnerTaskRequest.safeParse({ partnerType, company: "Acme", ...PARTNER_TASK_DEFAULTS[partnerType] }).success).toBe(true);
  }
});

describe("responses", () => {
  const task = {
    id: "p-1",
    transactionId: "t-1",
    address: "12 Harbour St",
    partnerType: "title",
    title: "Title search",
    company: "Lone Star Title",
    slaHours: 240,
    dueAt: "2027-01-15T10:00:00Z",
    status: "blocked",
    health: "due_soon",
    createdAt: "2027-01-05T10:00:00Z",
    history: [
      { status: "blocked", note: "Waiting", recordedBy: "u-coordinator", recordedAt: "2027-01-06T10:00:00Z" },
      { status: "assigned", recordedBy: "u-coordinator", recordedAt: "2027-01-05T10:00:00Z" },
    ],
  };

  test("a task and a page of tasks", () => {
    expect(PartnerTask.parse(task)).toEqual(task);
    const page = { items: [task], page: { page: 1, pageSize: 20, total: 1 } };
    expect(PartnerTaskPage.parse(page)).toEqual(page);
  });

  test("closing readiness", () => {
    const readiness = { ready: false, openMilestones: ["Appraisal"], documentsApproved: true, openTasks: ["Title search (Lone Star Title)"], totalTasks: 2 };
    expect(ClosingReadiness.parse(readiness)).toEqual(readiness);
  });
});
