import Router from "@koa/router";
import { CreateFromOfferRequest, RejectOfferRequest } from "@brokerflow/api-contracts";
import { common, transaction } from "@brokerflow/contracts";
import { audited, type Audit } from "../audit.js";
import type { ServiceClients } from "../clients.js";
import { parseOr400 } from "../errors.js";
import { toListingDto, toOfferWithListingDto } from "../mappers/listings.js";
import { toTransactionDto } from "../mappers/transaction.js";
import { requirePermission, transactionResource, type ResourceOf } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

/** The Ready to open list reads at most this many accepted offers; it is not paged. */
const READY_TO_OPEN_LIMIT = 100;

const offerResource: ResourceOf = (ctx) => ({
  resourceType: "offer",
  resourceId: (ctx.params as Record<string, string | undefined> | undefined)?.id,
});

/** Demo steps 6-7: decide offers, then open the transaction from the accepted one. */
export function offerRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router();
  const canDecide = requirePermission("listing:write", audit, offerResource);
  const canOpen = requirePermission("transaction:create", audit, offerResource);

  router.post("/offers/:id/accept", canDecide, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "offer.accept", resourceType: "offer", resourceId: id }, async () => {
      ctx.body = toListingDto(await clients.property.acceptOffer(requestContext(ctx), id));
    });
  });

  router.post("/offers/:id/reject", canDecide, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "offer.reject", resourceType: "offer", resourceId: id }, async () => {
      const { reason } = parseOr400(RejectOfferRequest, ctx.request.body ?? {});
      ctx.body = toListingDto(await clients.property.rejectOffer(requestContext(ctx), id, reason ?? "Rejected"));
    });
  });

  // Before "/offers/:id", so "ready-to-open" is not taken for an id.
  router.get("/offers/ready-to-open", canOpen, async (ctx) => {
    const rc = requestContext(ctx);
    const accepted = await clients.property.listAcceptedOffers(rc, new common.PageRequest({ page: 1, pageSize: READY_TO_OPEN_LIMIT }));
    const ids = accepted.items.map((item) => item.offer.id);
    const open = ids.length > 0 ? await clients.transaction.transactionsForOffers(rc, ids) : {};
    ctx.body = { items: accepted.items.filter((item) => !Object.hasOwn(open, item.offer.id)).map(toOfferWithListingDto) };
  });

  router.get("/offers/:id", canOpen, async (ctx) => {
    ctx.body = toOfferWithListingDto(await clients.property.getOffer(requestContext(ctx), ctx.params.id!));
  });

  router.post("/transactions/from-offer", requirePermission("transaction:create", audit, transactionResource), async (ctx) => {
    // Named in a failure record even when the body is invalid.
    const named = (ctx.request.body as { offerId?: unknown } | undefined)?.offerId;
    const offerId = typeof named === "string" ? named : "";
    await audited(ctx, audit, { action: "transaction.create", resourceType: "transaction", details: { offerId } }, async () => {
      const body = parseOr400(CreateFromOfferRequest, ctx.request.body);
      const req = new transaction.CreateFromOfferRequest({ offerId: body.offerId, closingDate: body.closingDate });
      const opened = await clients.transaction.createTransactionFromOffer(requestContext(ctx, true), req);
      ctx.status = opened.created ? 201 : 200;
      ctx.body = toTransactionDto(opened.transaction);
    });
  });

  return router;
}
