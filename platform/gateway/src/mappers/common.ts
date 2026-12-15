import { common } from "@brokerflow/contracts";

type ThriftEnum = Record<string | number, string | number>;

/** Thrift enum value -> lowercase name, e.g. MilestoneHealth.AT_RISK -> "at_risk". */
export function enumName<T extends string>(e: unknown, value: number): T {
  return String((e as ThriftEnum)[value] ?? "unknown").toLowerCase() as T;
}

/** Lowercase name (already validated by Zod) -> Thrift enum value. */
export function enumValue(e: unknown, name: string): number {
  return (e as ThriftEnum)[name.toUpperCase()] as number;
}

/** Drops null and undefined values: Thrift classes use null for an absent optional field. */
export function optional<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null && v !== undefined)) as T;
}

export function toThriftPage(p: { page: number; pageSize: number }): InstanceType<typeof common.PageRequest> {
  return new common.PageRequest({ page: p.page, pageSize: p.pageSize });
}

/** A Thrift page's numbers as the REST API's PageInfo. */
export function toPageInfo(p: InstanceType<typeof common.PageInfo>) {
  return { page: p.page, pageSize: p.pageSize, total: p.total };
}
