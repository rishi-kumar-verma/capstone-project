import type {
  CreateTransactionRequest,
  Transaction as TransactionDto,
  TransactionFilter,
  TransactionStats as TransactionStatsDto,
} from "@brokerflow/api-contracts";
import { MilestoneHealth, TransactionStatus } from "@brokerflow/api-contracts";
import { common, transaction } from "@brokerflow/contracts";

type ThriftEnum = Record<string | number, string | number>;

/** Thrift enum value -> lowercase name, e.g. MilestoneHealth.AT_RISK -> "at_risk". */
function enumName<T extends string>(e: unknown, value: number): T {
  return String((e as ThriftEnum)[value] ?? "unknown").toLowerCase() as T;
}

/** Lowercase name (already validated by Zod) -> Thrift enum value. */
function enumValue(e: unknown, name: string): number {
  return (e as ThriftEnum)[name.toUpperCase()] as number;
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
    status: enumName(transaction.TransactionStatus, d.status),
    parties: (d.parties ?? []).map((p) =>
      optional({
        role: enumName(transaction.PartyRole, p.role),
        name: p.name,
        email: p.email,
        organization: p.organization,
      }),
    ),
    milestones: (d.milestones ?? []).map((m) =>
      optional({
        id: m.id,
        type: enumName(transaction.MilestoneType, m.type),
        title: m.title,
        dueDate: m.dueDate,
        ownerRole: m.ownerRole,
        status: enumName(transaction.MilestoneStatus, m.status),
        health: enumName(transaction.MilestoneHealth, m.health),
        dependsOn: (m.dependsOn ?? []).map((t) => enumName(transaction.MilestoneType, t)),
        evidence: m.evidence,
        completedAt: m.completedAt,
        completedBy: m.completedBy,
      }),
    ) as TransactionDto["milestones"],
    summary: {
      total: d.summary?.total ?? 0,
      done: d.summary?.done ?? 0,
      atRisk: d.summary?.atRisk ?? 0,
      overdue: d.summary?.overdue ?? 0,
    },
    createdAt: d.createdAt,
  };
}

export function toThriftCreate(body: CreateTransactionRequest): InstanceType<typeof transaction.CreateTransactionRequest> {
  return new transaction.CreateTransactionRequest({
    propertyAddress: body.propertyAddress,
    office: body.office,
    acceptedDate: body.acceptedDate,
    closingDate: body.closingDate,
    parties: body.parties.map(
      (p) =>
        new transaction.Party(
          optional({ role: enumValue(transaction.PartyRole, p.role), name: p.name, email: p.email, organization: p.organization }) as never,
        ),
    ),
  });
}

export function toThriftFilter(f: TransactionFilter): InstanceType<typeof transaction.TransactionFilter> {
  const filter = new transaction.TransactionFilter();
  if (f.status) filter.status = enumValue(transaction.TransactionStatus, f.status);
  if (f.q) filter.query = f.q;
  return filter;
}

export function toThriftPage(f: TransactionFilter): InstanceType<typeof common.PageRequest> {
  return new common.PageRequest({ page: f.page, pageSize: f.pageSize });
}

/** Thrift's numeric enum keys -> lowercase names, with every key present (zero when missing). */
export function toStatsDto(s: InstanceType<typeof transaction.TransactionStats>): TransactionStatsDto {
  const counts = <N extends string>(names: readonly N[], e: unknown, map: Record<number, number> | undefined) =>
    Object.fromEntries(names.map((name) => [name, map?.[enumValue(e, name)] ?? 0])) as Record<N, number>;
  return {
    byStatus: counts(TransactionStatus.options, transaction.TransactionStatus, s.byStatus),
    milestonesByHealth: counts(MilestoneHealth.options, transaction.MilestoneHealth, s.milestonesByHealth),
  };
}
