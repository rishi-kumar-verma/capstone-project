import { z } from "zod";
import { blankNumberToUndefined, blankToUndefined, isoDate, optionalEmail, requiredEmail, stateCode, text } from "./input.js";
import { PageInfo } from "./transactions.js";

// Properties, listings and offers, as the gateway serves them from property-go (demo steps 3-7).
// Amounts are whole US dollars here; the gateway converts to and from cents.

export const MAX_DOLLARS = 100_000_000;

export const PropertyType = z.enum(["single_family", "condo", "townhouse", "multi_family", "land"]);
export type PropertyType = z.infer<typeof PropertyType>;
export const ListingStatus = z.enum(["draft", "active", "under_contract", "sold"]);
export type ListingStatus = z.infer<typeof ListingStatus>;
export const OfferStatus = z.enum(["received", "accepted", "rejected"]);
export type OfferStatus = z.infer<typeof OfferStatus>;

const AMOUNT = "Enter an amount from $1 to $100,000,000.";

/** Whole dollars from $1 to $100,000,000. */
const dollars = () =>
  z
    .number({ error: AMOUNT })
    .min(1, { error: AMOUNT })
    .max(MAX_DOLLARS, { error: AMOUNT })
    .refine(Number.isInteger, { error: "Use whole dollars." });

const optionalNumber = (schema: z.ZodNumber) => z.preprocess(blankNumberToUndefined, schema.optional());

// ---- requests ----

export const RegisterPropertyRequest = z.object({
  address: text("Enter the street address.", 120),
  city: text("Enter the city.", 60),
  state: stateCode(),
  postalCode: z
    .string({ error: "Use the five-digit ZIP code." })
    .trim()
    .regex(/^\d{5}$/, { error: "Use the five-digit ZIP code." }),
  type: z.enum(PropertyType.options, { error: "Choose a property type." }),
  bedrooms: optionalNumber(
    z.number({ error: "Use a number from 0 to 50." }).int({ error: "Use a number from 0 to 50." }).min(0, { error: "Use a number from 0 to 50." }).max(50, { error: "Use a number from 0 to 50." }),
  ),
  bathrooms: optionalNumber(
    z
      .number({ error: "Use whole or half baths from 0 to 50." })
      .min(0, { error: "Use whole or half baths from 0 to 50." })
      .max(50, { error: "Use whole or half baths from 0 to 50." })
      .multipleOf(0.5, { error: "Use whole or half baths from 0 to 50." }),
  ),
  squareFeet: optionalNumber(
    z
      .number({ error: "Use a number from 1 to 100,000." })
      .int({ error: "Use a number from 1 to 100,000." })
      .min(1, { error: "Use a number from 1 to 100,000." })
      .max(100_000, { error: "Use a number from 1 to 100,000." }),
  ),
  sellerName: text("Enter the seller's name.", 100),
  sellerEmail: optionalEmail(),
  listPrice: dollars(),
  /** The listing agent's email. An agent must name their own. */
  agentEmail: requiredEmail("Choose the listing agent."),
});
export type RegisterPropertyRequest = z.infer<typeof RegisterPropertyRequest>;
export type RegisterPropertyInput = z.input<typeof RegisterPropertyRequest>;

export const RecordOfferRequest = z.object({
  buyerName: text("Enter the buyer's name.", 100),
  buyerEmail: optionalEmail(),
  amount: dollars(),
});
export type RecordOfferRequest = z.infer<typeof RecordOfferRequest>;
export type RecordOfferInput = z.input<typeof RecordOfferRequest>;

/** The gateway sends "Rejected" when no reason is given. */
export const RejectOfferRequest = z.object({
  reason: z.preprocess(blankToUndefined, z.string().max(500, { error: "Use at most 500 characters." }).optional()),
});
export type RejectOfferRequest = z.infer<typeof RejectOfferRequest>;

/** GET /listings query string. */
export const ListingFilter = z.object({
  status: ListingStatus.optional(),
  q: z.preprocess(blankToUndefined, z.string().max(200).optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListingFilter = z.infer<typeof ListingFilter>;

/** POST /transactions/from-offer (demo step 7). */
export const CreateFromOfferRequest = z.object({
  offerId: z.string({ error: "Choose an offer." }).min(1, { error: "Choose an offer." }).max(100),
  /** At least 14 days after the offer was accepted; transaction-go checks it. */
  closingDate: isoDate("closing date"),
});
export type CreateFromOfferRequest = z.infer<typeof CreateFromOfferRequest>;
export type CreateFromOfferInput = z.input<typeof CreateFromOfferRequest>;

// ---- responses ----

export const Property = z.object({
  id: z.string(),
  address: z.string(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
  type: PropertyType,
  bedrooms: z.number().int().optional(),
  bathrooms: z.number().optional(),
  squareFeet: z.number().int().optional(),
});
export type Property = z.infer<typeof Property>;

/** A buyer or a seller. */
export const ListingParty = z.object({ name: z.string(), email: z.string().optional() });
export type ListingParty = z.infer<typeof ListingParty>;

export const ListingAgent = z.object({ agentId: z.string(), name: z.string(), email: z.string(), office: z.string() });
export type ListingAgent = z.infer<typeof ListingAgent>;

export const Offer = z.object({
  id: z.string(),
  listingId: z.string(),
  buyer: ListingParty,
  amount: z.number(),
  status: OfferStatus,
  receivedAt: z.string(),
  decidedAt: z.string().optional(),
  decisionReason: z.string().optional(),
});
export type Offer = z.infer<typeof Offer>;

export const Listing = z.object({
  id: z.string(),
  property: Property,
  agent: ListingAgent,
  seller: ListingParty,
  listPrice: z.number(),
  status: ListingStatus,
  offerCount: z.number().int(),
  createdAt: z.string(),
  publishedAt: z.string().optional(),
  /** Newest first; empty in lists. */
  offers: z.array(Offer),
});
export type Listing = z.infer<typeof Listing>;

export const ListingPage = z.object({ items: z.array(Listing), page: PageInfo });
export type ListingPage = z.infer<typeof ListingPage>;

/** An offer with its listing; the listing's offers are empty. */
export const OfferWithListing = z.object({ offer: Offer, listing: Listing });
export type OfferWithListing = z.infer<typeof OfferWithListing>;

/** GET /offers/ready-to-open: accepted offers without a transaction, most recently accepted first. */
export const ReadyToOpen = z.object({ items: z.array(OfferWithListing) });
export type ReadyToOpen = z.infer<typeof ReadyToOpen>;
