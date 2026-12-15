import Router from "@koa/router";
import { ListingFilter, RecordOfferRequest, RegisterPropertyRequest } from "@brokerflow/api-contracts";
import { audited, type Audit } from "../audit.js";
import type { User } from "../auth/users.js";
import type { ServiceClients } from "../clients.js";
import { ApiError, parseOr400 } from "../errors.js";
import { toPageInfo, toThriftPage } from "../mappers/common.js";
import { toListingDto, toThriftListingFilter, toThriftRecordOffer, toThriftRegister } from "../mappers/listings.js";
import { requirePermission, type ResourceOf } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

const listingResource: ResourceOf = (ctx) => ({
  resourceType: "listing",
  resourceId: (ctx.params as Record<string, string | undefined> | undefined)?.id,
});

/** Demo steps 3-5: register a property, publish its listing, record offers. Agents act on their own listings only. */
export function listingRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router({ prefix: "/listings" });
  const canRead = requirePermission("listing:read", audit, listingResource);
  const canWrite = requirePermission("listing:write", audit, listingResource);

  router.get("/", canRead, async (ctx) => {
    const filter = parseOr400(ListingFilter, ctx.query, "Query is invalid");
    const page = await clients.property.listListings(requestContext(ctx), toThriftListingFilter(filter), toThriftPage(filter));
    ctx.body = { items: page.items.map(toListingDto), page: toPageInfo(page.page) };
  });

  router.post("/", canWrite, async (ctx) => {
    await audited(ctx, audit, { action: "listing.register", resourceType: "listing" }, async () => {
      const body = parseOr400(RegisterPropertyRequest, ctx.request.body);
      const self = (ctx.state.user as User).email.toLowerCase();
      if (ctx.state.scope === "own" && body.agentEmail.toLowerCase() !== self) {
        throw new ApiError(400, "validation_failed", "Request body is invalid", [
          { field: "agentEmail", message: "You can only list your own properties." },
        ]);
      }
      ctx.status = 201;
      ctx.body = toListingDto(await clients.property.registerProperty(requestContext(ctx), toThriftRegister(body)));
    });
  });

  router.get("/:id", canRead, async (ctx) => {
    ctx.body = toListingDto(await clients.property.getListing(requestContext(ctx), ctx.params.id!));
  });

  router.post("/:id/publish", canWrite, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "listing.publish", resourceType: "listing", resourceId: id }, async () => {
      ctx.body = toListingDto(await clients.property.publishListing(requestContext(ctx), id));
    });
  });

  router.post("/:id/offers", canWrite, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "offer.record", resourceType: "listing", resourceId: id }, async () => {
      const body = parseOr400(RecordOfferRequest, ctx.request.body);
      ctx.body = toListingDto(await clients.property.recordOffer(requestContext(ctx), toThriftRecordOffer(id, body)));
    });
  });

  return router;
}
