import { describe, expect, test } from "@jest/globals";
import { toFieldErrors } from "./errors.js";
import { CreateFromOfferRequest, Listing, ListingFilter, RecordOfferRequest, RegisterPropertyRequest, RejectOfferRequest } from "./listings.js";

const valid = {
  address: " 12 Harbour St ",
  city: "Austin",
  state: "tx",
  postalCode: "78701",
  type: "single_family",
  bedrooms: 3,
  bathrooms: 2.5,
  sellerName: "Sam Seller",
  sellerEmail: "",
  listPrice: 512000,
  agentEmail: "agent@brokerflow.example",
};

const fieldsOf = (schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } }, input: unknown) => {
  const result = schema.safeParse(input);
  return result.success ? {} : Object.fromEntries(toFieldErrors(result.error as never).map((f) => [f.field, f.message]));
};

describe("RegisterPropertyRequest", () => {
  test("accepts a valid request; blank and NaN optional values become absent", () => {
    expect(RegisterPropertyRequest.parse({ ...valid, squareFeet: Number.NaN })).toEqual({
      address: "12 Harbour St",
      city: "Austin",
      state: "TX",
      postalCode: "78701",
      type: "single_family",
      bedrooms: 3,
      bathrooms: 2.5,
      sellerName: "Sam Seller",
      listPrice: 512000,
      agentEmail: "agent@brokerflow.example",
    });
  });

  test("reports each problem on its field", () => {
    expect(
      fieldsOf(RegisterPropertyRequest, {
        address: "",
        city: "",
        state: "Texas",
        postalCode: "7870",
        type: "castle",
        bedrooms: 51,
        bathrooms: 1.25,
        squareFeet: 0,
        sellerName: "",
        sellerEmail: "sam",
        listPrice: 0,
        agentEmail: "",
      }),
    ).toEqual({
      address: "Enter the street address.",
      city: "Enter the city.",
      state: "Use the two-letter state code, e.g. TX.",
      postalCode: "Use the five-digit ZIP code.",
      type: "Choose a property type.",
      bedrooms: "Use a number from 0 to 50.",
      bathrooms: "Use whole or half baths from 0 to 50.",
      squareFeet: "Use a number from 1 to 100,000.",
      sellerName: "Enter the seller's name.",
      sellerEmail: "Enter a valid email address.",
      listPrice: "Enter an amount from $1 to $100,000,000.",
      agentEmail: "Choose the listing agent.",
    });
    expect(fieldsOf(RegisterPropertyRequest, { ...valid, listPrice: 1.5 })).toEqual({ listPrice: "Use whole dollars." });
    expect(fieldsOf(RegisterPropertyRequest, { ...valid, listPrice: Number.NaN })).toEqual({ listPrice: "Enter an amount from $1 to $100,000,000." });
  });
});

describe("offers", () => {
  test("an offer needs a buyer and an amount in whole dollars", () => {
    expect(RecordOfferRequest.parse({ buyerName: " Alex Buyer ", buyerEmail: " ", amount: 500000 })).toEqual({ buyerName: "Alex Buyer", amount: 500000 });
    expect(fieldsOf(RecordOfferRequest, { buyerName: "", amount: 100_000_001 })).toEqual({
      buyerName: "Enter the buyer's name.",
      amount: "Enter an amount from $1 to $100,000,000.",
    });
  });

  test("a rejection reason is optional, up to 500 characters", () => {
    expect(RejectOfferRequest.parse({})).toEqual({});
    expect(RejectOfferRequest.parse({ reason: " Too low " })).toEqual({ reason: "Too low" });
    expect(fieldsOf(RejectOfferRequest, { reason: "x".repeat(501) })).toEqual({ reason: "Use at most 500 characters." });
  });

  test("opening a transaction names the offer and a closing date", () => {
    expect(CreateFromOfferRequest.parse({ offerId: "o-1", closingDate: "2027-02-15" })).toEqual({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(fieldsOf(CreateFromOfferRequest, { offerId: "", closingDate: "soon" })).toEqual({
      offerId: "Choose an offer.",
      closingDate: "Enter the closing date as a date (YYYY-MM-DD).",
    });
  });
});

describe("listing responses", () => {
  test("the filter reads the query string", () => {
    expect(ListingFilter.parse({ status: "under_contract", pageSize: "50" })).toEqual({ status: "under_contract", page: 1, pageSize: 50 });
    expect(ListingFilter.parse({ status: "sold" }).status).toBe("sold");
    expect(ListingFilter.safeParse({ status: "closed" }).success).toBe(false);
  });

  test("a listing carries its property, agent, seller and offers in dollars", () => {
    const listing = {
      id: "l-1",
      property: { id: "p-1", address: "12 Harbour St", city: "Austin", state: "TX", postalCode: "78701", type: "condo", bedrooms: 2 },
      agent: { agentId: "a-1", name: "Riley Agent", email: "agent@brokerflow.example", office: "Downtown" },
      seller: { name: "Sam Seller" },
      listPrice: 512000,
      status: "active",
      offerCount: 1,
      createdAt: "2027-01-05T09:00:00Z",
      publishedAt: "2027-01-05T10:00:00Z",
      offers: [{ id: "o-1", listingId: "l-1", buyer: { name: "Alex Buyer" }, amount: 500000, status: "received", receivedAt: "2027-01-05T11:00:00Z" }],
    };
    expect(Listing.parse(listing)).toEqual(listing);
  });
});
