import { common, transaction } from "@brokerflow/contracts";
import { ApiError, type FieldErrorDto } from "../errors.js";

type ThriftEnum = Record<string | number, string | number>;

/** Thrift enum value -> lowercase name, e.g. MilestoneHealth.AT_RISK -> "at_risk". */
function enumName(e: ThriftEnum, value: number): string {
  return String(e[value] ?? "unknown").toLowerCase();
}

/** Lowercase name -> Thrift enum value, or undefined when unknown. */
function enumValue(e: ThriftEnum, name: unknown): number | undefined {
  if (typeof name !== "string") return undefined;
  const v = e[name.toUpperCase()];
  return typeof v === "number" ? v : undefined;
}

function enumNames(e: ThriftEnum): string {
  return Object.keys(e)
    .filter((k) => Number.isNaN(Number(k)))
    .map((k) => k.toLowerCase())
    .join(", ");
}

export interface PartyDto {
  role: string;
  name: string;
  email?: string;
  organization?: string;
}

export interface MilestoneDto {
  id: string;
  type: string;
  title: string;
  dueDate: string;
  ownerRole: string;
  status: string;
  health: string;
  dependsOn: string[];
  evidence?: string;
  completedAt?: string;
  completedBy?: string;
}

export interface TransactionDto {
  id: string;
  propertyAddress: string;
  office: string;
  coordinatorId: string;
  acceptedDate: string;
  closingDate: string;
  status: string;
  parties: PartyDto[];
  milestones: MilestoneDto[];
  summary: { total: number; done: number; atRisk: number; overdue: number };
  createdAt: string;
}

function optional<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null && v !== undefined)) as T;
}

export function toTransactionDto(d: InstanceType<typeof transaction.Transaction>): TransactionDto {
  return {
    id: d.id,
    propertyAddress: d.propertyAddress,
    office: d.office,
    coordinatorId: d.coordinatorId,
    acceptedDate: d.acceptedDate,
    closingDate: d.closingDate,
    status: enumName(transaction.TransactionStatus as never, d.status),
    parties: (d.parties ?? []).map((p) =>
      optional({
        role: enumName(transaction.PartyRole as never, p.role),
        name: p.name,
        email: p.email,
        organization: p.organization,
      }),
    ),
    milestones: (d.milestones ?? []).map((m) =>
      optional({
        id: m.id,
        type: enumName(transaction.MilestoneType as never, m.type),
        title: m.title,
        dueDate: m.dueDate,
        ownerRole: m.ownerRole,
        status: enumName(transaction.MilestoneStatus as never, m.status),
        health: enumName(transaction.MilestoneHealth as never, m.health),
        dependsOn: (m.dependsOn ?? []).map((t) => enumName(transaction.MilestoneType as never, t)),
        evidence: m.evidence,
        completedAt: m.completedAt,
        completedBy: m.completedBy,
      }),
    ),
    summary: {
      total: d.summary?.total ?? 0,
      done: d.summary?.done ?? 0,
      atRisk: d.summary?.atRisk ?? 0,
      overdue: d.summary?.overdue ?? 0,
    },
    createdAt: d.createdAt,
  };
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Checks the JSON shape (types, enum names). Business rules are the service's job. */
export function parseCreateTransaction(body: unknown): InstanceType<typeof transaction.CreateTransactionRequest> {
  const fields: FieldErrorDto[] = [];
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const rawParties = Array.isArray(b.parties) ? b.parties : [];
  if (!Array.isArray(b.parties)) fields.push({ field: "parties", message: "must be a list" });

  const parties = rawParties.map((raw, i) => {
    const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const role = enumValue(transaction.PartyRole as never, p.role);
    if (role === undefined) {
      fields.push({ field: `parties[${i}].role`, message: `must be one of ${enumNames(transaction.PartyRole as never)}` });
    }
    return new transaction.Party(
      optional({
        role: role ?? 0,
        name: str(p.name),
        email: typeof p.email === "string" && p.email ? p.email : undefined,
        organization: typeof p.organization === "string" && p.organization ? p.organization : undefined,
      }) as never,
    );
  });

  if (fields.length > 0) throw new ApiError(400, "validation_failed", "Request body is invalid", fields);
  return new transaction.CreateTransactionRequest({
    propertyAddress: str(b.propertyAddress),
    office: str(b.office),
    acceptedDate: str(b.acceptedDate),
    closingDate: str(b.closingDate),
    parties,
  });
}

export function parseTransactionFilter(query: Record<string, unknown>): InstanceType<typeof transaction.TransactionFilter> {
  const filter = new transaction.TransactionFilter();
  if (query.status) {
    const status = enumValue(transaction.TransactionStatus as never, query.status);
    if (status === undefined) {
      throw new ApiError(400, "validation_failed", "Query is invalid", [
        { field: "status", message: `must be one of ${enumNames(transaction.TransactionStatus as never)}` },
      ]);
    }
    filter.status = status;
  }
  if (typeof query.q === "string" && query.q.trim()) filter.query = query.q.trim();
  return filter;
}

export function parsePage(query: Record<string, unknown>): InstanceType<typeof common.PageRequest> {
  const num = (v: unknown, fallback: number) => {
    const n = Number.parseInt(String(v ?? ""), 10);
    return Number.isNaN(n) ? fallback : n;
  };
  return new common.PageRequest({ page: num(query.page, 1), pageSize: num(query.pageSize, 20) });
}
