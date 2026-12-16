// What compliance-node reads from transaction-go just before each change (ADR-010's pattern, ADR-011).
import { common, transaction, TransactionService } from "@brokerflow/contracts";
import { callThrift } from "@brokerflow/observability";
import type { TransactionFacts } from "./domain/changes.js";
import type { SignerRole } from "./domain/checklist.js";

export type RequestContext = InstanceType<typeof common.RequestContext>;
type Client = InstanceType<typeof TransactionService.Client>;

/** Reads a transaction under the caller's scope: outside it, transaction-go answers NotFound. */
export type ReadTransaction = (rc: RequestContext, transactionId: string) => Promise<TransactionFacts>;

/** The parties who sign. Agents and lenders don't. */
const SIGNERS = new Map<number, SignerRole>([
  [transaction.PartyRole.BUYER, "buyer"],
  [transaction.PartyRole.SELLER, "seller"],
]);

export function transactionReader(url: string, timeoutMs = 2000): ReadTransaction {
  return async (rc, transactionId) => {
    const found = await callThrift(TransactionService, url, (c: Client) => c.getTransaction(rc, transactionId), {
      timeoutMs,
      requestId: rc.requestId,
      headers: rc.correlationId ? { "X-Correlation-Id": rc.correlationId } : undefined,
    });
    return {
      active: found.status === transaction.TransactionStatus.ACTIVE,
      address: found.propertyAddress,
      closingDate: found.closingDate,
      parties: found.parties.flatMap(({ role, name }) => {
        const signer = SIGNERS.get(role);
        return signer ? [{ role: signer, name }] : [];
      }),
    };
  };
}
