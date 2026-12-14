-- +goose Up
-- Owned records of Property & Listings (requirements doc): Property, Listing, Showing, Offer.
-- Money is in minor units (cents) with an ISO 4217 currency.
CREATE TABLE properties (
    id            uuid PRIMARY KEY,
    address       text         NOT NULL,
    city          text         NOT NULL,
    state         text         NOT NULL,
    postal_code   text         NOT NULL,
    property_type text         NOT NULL,
    bedrooms      int,
    bathrooms     numeric(3, 1),
    square_feet   int,
    created_at    timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE listings (
    id               uuid PRIMARY KEY,
    property_id      uuid        NOT NULL REFERENCES properties (id),
    agent_id         text        NOT NULL,
    status           text        NOT NULL CHECK (status IN ('draft', 'active', 'pending', 'sold', 'withdrawn')),
    list_price_minor bigint      NOT NULL,
    currency         char(3)     NOT NULL DEFAULT 'USD',
    published_at     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE showings (
    id           uuid PRIMARY KEY,
    listing_id   uuid        NOT NULL REFERENCES listings (id),
    scheduled_at timestamptz NOT NULL,
    visitor_name text        NOT NULL,
    status       text        NOT NULL CHECK (status IN ('scheduled', 'completed', 'cancelled', 'no_show')),
    feedback     text
);

CREATE TABLE offers (
    id           uuid PRIMARY KEY,
    listing_id   uuid        NOT NULL REFERENCES listings (id),
    buyer_name   text        NOT NULL,
    amount_minor bigint      NOT NULL,
    currency     char(3)     NOT NULL DEFAULT 'USD',
    status       text        NOT NULL CHECK (status IN ('received', 'countered', 'accepted', 'rejected', 'withdrawn')),
    received_at  timestamptz NOT NULL DEFAULT now(),
    decided_at   timestamptz
);

-- +goose Down
DROP TABLE offers;
DROP TABLE showings;
DROP TABLE listings;
DROP TABLE properties;
