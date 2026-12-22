// What commission-node reads from the services that own the sale, at the moment it calculates (ADR-010's pattern):
// the transaction from transaction-go, and its accepted offer with the listing (and so the listing agent) from
// property-go. A timeout or a failure answers Unavailable; NotFound passes through.
import { common, PropertyService, transaction, TransactionService } from "@brokerflow/contracts";
import { callThrift, dependencyError, type CallOptions } from "@brokerflow/observability";

export type RequestContext = InstanceType<typeof common.RequestContext>;
type TransactionClient = InstanceType<typeof TransactionService.Client>;
type PropertyClient = InstanceType<typeof PropertyService.Client>;

/** What calculating needs to know about the transaction. */
export interface Sale {
  /** transaction-go's own spelling of the id. */
  id: string;
  address: string;
  closed: boolean;
  /** The accepted offer it was opened from; absent for a transaction typed in on the blank form. */
  offerId?: string;
}

/** The accepted offer's price and the listing's agent. */
export interface Offer {
  amountMinor: number;
  currency: string;
  agent: { id: string; name: string; email: string };
}

/** Reads a transaction under the caller's scope. */
export type ReadTransaction = (rc: RequestContext, transactionId: string) => Promise<Sale>;
/** Reads an offer under the caller's scope. */
export type ReadOffer = (rc: RequestContext, offerId: string) => Promise<Offer>;

/** A Thrift i64 as a number: node-int64's Int64 off the wire, a number when built in code (as the gateway's int64). */
export function int64(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (value == null) return Number.NaN;
  return (value as { toNumber(allowImprecise: boolean): number }).toNumber(true);
}

/** The caller's request and correlation ids go along, so the other service's logs and traces join this call's. */
function callOptions(rc: RequestContext | undefined, timeoutMs: number): CallOptions {
  return { timeoutMs, requestId: rc?.requestId, headers: rc?.correlationId ? { "X-Correlation-Id": rc.correlationId } : undefined };
}

export function transactionReader(url: string, timeoutMs = 2000): ReadTransaction {
  return async (rc, transactionId) => {
    const found = await callThrift(TransactionService, url, (c: TransactionClient) => c.getTransaction(rc, transactionId), callOptions(rc, timeoutMs)).catch(
      (err: unknown) => {
        throw dependencyError("transaction-go", err);
      },
    );
    return {
      id: found.id,
      address: found.propertyAddress,
      closed: found.status === transaction.TransactionStatus.CLOSED,
      offerId: found.offerId || undefined,
    };
  };
}

export function offerReader(url: string, timeoutMs = 2000): ReadOffer {
  return async (rc, offerId) => {
    const { offer, listing } = await callThrift(PropertyService, url, (c: PropertyClient) => c.getOffer(rc, offerId), callOptions(rc, timeoutMs)).catch(
      (err: unknown) => {
        throw dependencyError("property-go", err);
      },
    );
    return {
      amountMinor: int64(offer.amount.amountMinor),
      currency: offer.amount.currency,
      agent: { id: listing.agent.agentId, name: listing.agent.name, email: listing.agent.email },
    };
  };
}
