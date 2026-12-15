import type {
  ListingFilter,
  Listing as ListingDto,
  Offer as OfferDto,
  OfferWithListing as OfferWithListingDto,
  RecordOfferRequest,
  RegisterPropertyRequest,
} from "@brokerflow/api-contracts";
import { common, property } from "@brokerflow/contracts";
import { enumName, enumValue, optional } from "./common.js";

type Money = InstanceType<typeof common.Money>;

/** A Thrift i64 as a number. Read off the wire it is node-int64's Int64; built in code it is a number. */
export function int64(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  return (value as { toNumber(allowImprecise: boolean): number }).toNumber(true);
}

/** Cents (Thrift) -> dollars (REST). */
export function toDollars(m: Money): number {
  return int64(m.amountMinor) / 100;
}

/** Whole dollars (REST, validated) -> US cents (Thrift). writeI64 accepts a plain number. */
export function toMoney(dollars: number): Money {
  return new common.Money({ amountMinor: Math.round(dollars * 100) as never, currency: "USD" });
}

const toParty = (p: InstanceType<typeof property.Party>) => optional({ name: p.name, email: p.email }) as { name: string; email?: string };

export function toOfferDto(o: InstanceType<typeof property.Offer>): OfferDto {
  return optional({
    id: o.id,
    listingId: o.listingId,
    buyer: toParty(o.buyer),
    amount: toDollars(o.amount),
    status: enumName(property.OfferStatus, o.status),
    receivedAt: o.receivedAt,
    decidedAt: o.decidedAt,
    decisionReason: o.decisionReason,
  }) as OfferDto;
}

export function toListingDto(l: InstanceType<typeof property.Listing>): ListingDto {
  const p = l.property;
  return optional({
    id: l.id,
    property: optional({
      id: p.id,
      address: p.address,
      city: p.city,
      state: p.state,
      postalCode: p.postalCode,
      type: enumName(property.PropertyType, p.type),
      bedrooms: p.bedrooms,
      bathrooms: p.bathrooms,
      squareFeet: p.squareFeet,
    }),
    agent: { agentId: l.agent.agentId, name: l.agent.name, email: l.agent.email, office: l.agent.office },
    seller: toParty(l.seller),
    listPrice: toDollars(l.listPrice),
    status: enumName(property.ListingStatus, l.status),
    offerCount: l.offerCount,
    createdAt: l.createdAt,
    publishedAt: l.publishedAt,
    offers: (l.offers ?? []).map(toOfferDto),
  }) as ListingDto;
}

export function toOfferWithListingDto(ow: InstanceType<typeof property.OfferWithListing>): OfferWithListingDto {
  return { offer: toOfferDto(ow.offer), listing: toListingDto(ow.listing) };
}

export function toThriftRegister(body: RegisterPropertyRequest): InstanceType<typeof property.RegisterPropertyRequest> {
  return new property.RegisterPropertyRequest(
    optional({
      address: body.address,
      city: body.city,
      state: body.state,
      postalCode: body.postalCode,
      type: enumValue(property.PropertyType, body.type),
      bedrooms: body.bedrooms,
      bathrooms: body.bathrooms,
      squareFeet: body.squareFeet,
      seller: new property.Party(optional({ name: body.sellerName, email: body.sellerEmail }) as never),
      listPrice: toMoney(body.listPrice),
      agentEmail: body.agentEmail,
    }) as never,
  );
}

export function toThriftRecordOffer(listingId: string, body: RecordOfferRequest): InstanceType<typeof property.RecordOfferRequest> {
  return new property.RecordOfferRequest({
    listingId,
    buyer: new property.Party(optional({ name: body.buyerName, email: body.buyerEmail }) as never),
    amount: toMoney(body.amount),
  });
}

export function toThriftListingFilter(f: ListingFilter): InstanceType<typeof property.ListingFilter> {
  const filter = new property.ListingFilter();
  if (f.status) filter.status = enumValue(property.ListingStatus, f.status);
  if (f.q) filter.query = f.q;
  return filter;
}
