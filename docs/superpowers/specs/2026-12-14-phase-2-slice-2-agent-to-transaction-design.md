# BrokerFlow Nexus — Phase 2, Slice 2: Agent to Transaction

Date: 2026-12-14. Requirements: [`docs/requirements/brokerflow-nexus.md`](../../requirements/brokerflow-nexus.md).
Builds on: [slice 1, the audit trail](2026-12-14-phase-2-slice-1-audit-trail-design.md) (merged).

## 1. Purpose

Slice 2 builds steps 1–7 of the doc's demo flow: onboard an agent, verify their license, register a property, publish its listing, receive a buyer offer, accept it and create the transaction. After this slice the demo runs from a new agent to a transaction with its six milestones, and every step is in the audit trail.

| # | Slice | Demo steps | Services |
|---|---|---|---|
| 1 | Audit trail (merged) | 18 | compliance-node, gateway, transaction-go, web-hydra |
| **2** | **Agent to transaction** (this spec) | 1–7 | backoffice-go, property-go, transaction-go, gateway, web-hydra |
| 3 | Transaction execution | 9–14 | partner-python, compliance-node, transaction-go |
| 4 | Commission and payout, plus the full-flow checks | 15–17 | commission-node |

## 2. Decisions

| Question | Decision |
|---|---|
| Does onboarding create a sign-in? | No. Onboarding creates an agent **record** in backoffice-go. A login is linked to the agent record with the same email: the demo agent login (Riley, `agent@brokerflow.example`) acts through Riley's agent record. The seven demo logins stay as they are. |
| Who does steps 1–6? | The office manager onboards (step 1). The managing broker verifies or rejects licenses (step 2), so nobody approves an agent they added. The agent registers properties, publishes listings, records offers and accepts them, on their own listings only (steps 3–6). The office manager and managing broker can act on any listing. |
| How does an accepted offer become a transaction? | The coordinator opens it (step 7). Accepted offers without a transaction wait in a **Ready to open** list; opening one copies the offer's facts and asks only for the closing date. One transaction per offer. |
| What does a verified license unlock? | Publishing. An agent becomes Active when the broker verifies their license. Publishing a listing checks that its listing agent is Active with a verified, unexpired license; otherwise it is refused with the reason. Drafts can be saved before that. |
| How do services share data? | **Thrift reads at the moment of the action.** The service that enforces a rule reads the other service's data: property-go reads the agent from backoffice-go; transaction-go reads the accepted offer from property-go. Each write stays in the service that owns the record. Recorded in ADR-010. |

## 3. The demo, steps 1–7

| Step | Who | What happens |
|---|---|---|
| 1 Onboard agent | Office manager | On **Agents**, adds an agent: name, email, office, license state, number and expiry. The agent starts *Onboarding*, the license *Pending*. |
| 2 Verify license | Managing broker | Verifies the pending license, or rejects it with a reason. Verifying makes the agent *Active*. The office manager can correct a rejected license; it goes back to *Pending*. |
| 3 Register property | Agent | On **Listings**, registers the property: address, type, bedrooms, bathrooms, square feet, seller and asking price. It is saved as a *Draft* listing with the agent as listing agent. |
| 4 Publish listing | Agent | *Publish* makes the listing *Active*, after property-go checks with backoffice-go that the listing agent is Active with a verified, unexpired license. |
| 5 Receive buyer offer | Agent | Records an offer on the Active listing: buyer name, buyer email, amount. |
| 6 Accept offer | Agent | Accepts one offer. The listing becomes *Under contract*; its other received offers are rejected with the reason "Another offer was accepted". |
| 7 Create transaction | Coordinator | **Ready to open** on the Transactions page lists the accepted offer. *Open transaction* shows its facts read-only and asks for the closing date. The transaction is created with the usual six milestones and its three parties: buyer, seller and listing agent. |

The demo starts from a reset stack (`npm run stack:reset`): the office manager onboards Riley in step 1. The three offices (Downtown, Uptown, Waterfront) are seeded; no other demo data is.

The coordinator's existing blank new-transaction form stays, for deals that do not start from a listing here.

## 4. Data model

All changes are new migrations; existing tables gain columns.

### backoffice-go (schema `backoffice`)

`00003_agents_and_licenses.sql`:

- Seeds `offices` with fixed ids: Downtown (region Central), Uptown (North), Waterfront (South).
- `licenses` gains `decided_at timestamptz`, `decided_by text` (the deciding user's id) and `rejection_reason text`.
- Adds `audit_outbox` (the same table as `audit.OutboxSchema`).

The existing tables already hold the rest: `agents` (email unique, `status` onboarding/active/suspended/departed) and `licenses` (one per agent here, `(state, number)` unique, `verification` pending/verified/rejected). `teams` stays unused.

Rules (in `internal/domain`):

- Onboarding needs a name (1–100 characters), an email not yet onboarded, a seeded office, a two-letter license state, a license number (1–30 characters, letters, digits and dashes) and an expiry date after today. An email already onboarded, or a license number already registered in its state, is refused on that field (`ValidationError`), not as a conflict.
- Only a Pending license can be verified or rejected. Verifying sets the agent Active. Rejecting needs a reason (1–500 characters) and leaves the agent Onboarding.
- Correcting a license is allowed only while it is Rejected. It replaces state, number and expiry under the same rules as onboarding, and sets it back to Pending.
- An agent **may list** when they are Active and their license is Verified and expires on or after today.

### property-go (schema `property`)

`00002_listings_and_offers.sql`:

- `listings` gains `seller_name text NOT NULL`, `seller_email text`, `agent_name text NOT NULL`, `agent_email text NOT NULL` and `office text NOT NULL`. `agent_id` (existing, text) holds the backoffice agent id. The agent's name, email and office are copied from backoffice-go at registration.
- `offers` gains `buyer_email text` and `decision_reason text`.
- Indexes: `listings (agent_email)`, `listings (status, created_at DESC)`, `offers (listing_id)`, `offers (status, decided_at DESC)`.
- Adds `audit_outbox`.

Listing statuses use the existing check: `draft`, `active`, `pending` (shown as *Under contract*). Offer statuses: `received`, `accepted`, `rejected`. Money stays in minor units with currency `USD`.

Rules (in `internal/domain`):

- Registering needs an address, city, two-letter state, five-digit ZIP code, a property type (single family, condo, townhouse, multi-family, land), optional bedrooms (0–50), bathrooms (0–50, halves allowed) and square feet (1–100,000), a seller name, an optional seller email and an asking price from $1 to $100,000,000.
- An agent registers only as themselves: their agent record is found by their login email. Staff name any onboarded agent by email; an email with no onboarded agent is refused on the `agentEmail` field. The agent may be Onboarding: drafts do not need a license.
- Only a Draft listing can be published, and only if its listing agent may list (above). backoffice-go is asked at that moment.
- Offers can be recorded only on Active listings: buyer name (1–100), optional buyer email, an amount from $1 to $100,000,000.
- Only a Received offer can be accepted or rejected, and only while its listing is Active. A rejection reason is 1–500 characters. Accepting sets the offer Accepted, the listing to `pending`, and every other Received offer on the listing to Rejected with the reason "Another offer was accepted", in one database transaction.

### transaction-go (schema `transactions`)

`00003_offer_link.sql`: `transactions` gains `offer_id uuid UNIQUE` (null for transactions from the blank form).

Rules:

- Opening a transaction from an offer reads the offer from property-go. The offer must be Accepted. The transaction copies the property's one-line address ("12 Harbour St, Austin, TX 78701"), the listing's office, the offer's acceptance date (UTC) as accepted date, and three parties: buyer (name, email), seller (name, email) and listing agent (name, email).
- The closing date must be at least 14 days after the accepted date, as for any transaction.
- If the offer already has a transaction, opening returns that transaction instead of creating another.

## 5. Thrift contracts

All additions; no field or method changes meaning.

**`common.thrift`**

```thrift
/** A service this call depends on did not answer in time, or failed. Thrift reserves "service", hence "dependency". */
exception Unavailable {
  1: string message
  2: string dependency
}
```

**`backoffice.thrift`**

```thrift
enum AgentStatus { ONBOARDING = 1, ACTIVE = 2 }
enum LicenseStatus { PENDING = 1, VERIFIED = 2, REJECTED = 3 }

struct Office { 1: required string id; 2: required string name; 3: required string region }
struct LicenseInput { 1: required string state; 2: required string number; 3: required common.ISODate expiresOn }
struct License {
  1: required string state
  2: required string number
  3: required common.ISODate expiresOn
  4: required LicenseStatus status
  5: optional string decidedBy
  6: optional string decidedAt        // RFC 3339
  7: optional string rejectionReason
}
struct Agent {
  1: required string id
  2: required string name
  3: required string email
  4: required Office office
  5: required AgentStatus status
  6: required License license
  7: required string createdAt
  /** Active, verified and unexpired today: the agent's listings can be published. */
  8: required bool mayList
}
struct OnboardAgentRequest { 1: required string name; 2: required string email; 3: required string officeId; 4: required LicenseInput license }
struct AgentFilter { 1: optional AgentStatus status; 2: optional string query }
struct AgentPage { 1: required list<Agent> items; 2: required common.PageInfo page }

service BackofficeService extends common.HealthService {
  list<Office> listOffices(1: common.RequestContext rc)
  Agent onboardAgent(1: common.RequestContext rc, 2: OnboardAgentRequest req)
    throws (1: common.ValidationError invalid, 2: common.Conflict conflict)
  AgentPage listAgents(1: common.RequestContext rc, 2: AgentFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
  Agent getAgent(1: common.RequestContext rc, 2: string agentId) throws (1: common.NotFound notFound)
  Agent findAgentByEmail(1: common.RequestContext rc, 2: string email) throws (1: common.NotFound notFound)
  Agent verifyLicense(1: common.RequestContext rc, 2: string agentId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)
  Agent rejectLicense(1: common.RequestContext rc, 2: string agentId, 3: string reason)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)
  Agent updateLicense(1: common.RequestContext rc, 2: string agentId, 3: LicenseInput license)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)
}
```

**`property.thrift`**

```thrift
enum PropertyType { SINGLE_FAMILY = 1, CONDO = 2, TOWNHOUSE = 3, MULTI_FAMILY = 4, LAND = 5 }
enum ListingStatus { DRAFT = 1, ACTIVE = 2, UNDER_CONTRACT = 3 }
enum OfferStatus { RECEIVED = 1, ACCEPTED = 2, REJECTED = 3 }

struct Property {
  1: required string id
  2: required string address
  3: required string city
  4: required string state
  5: required string postalCode
  6: required PropertyType type
  7: optional i32 bedrooms
  8: optional double bathrooms
  9: optional i32 squareFeet
}
struct Party { 1: required string name; 2: optional string email }
struct ListingAgent { 1: required string agentId; 2: required string name; 3: required string email; 4: required string office }
struct Offer {
  1: required string id
  2: required string listingId
  3: required Party buyer
  4: required common.Money amount
  5: required OfferStatus status
  6: required string receivedAt
  7: optional string decidedAt
  8: optional string decisionReason
}
struct Listing {
  1: required string id
  2: required Property property
  3: required ListingAgent agent
  4: required Party seller
  5: required common.Money listPrice
  6: required ListingStatus status
  7: required i32 offerCount
  8: required string createdAt
  9: optional string publishedAt
  /** Filled by getListing and the offer operations; empty in lists. */
  10: required list<Offer> offers
}
struct RegisterPropertyRequest {
  1: required string address
  2: required string city
  3: required string state
  4: required string postalCode
  5: required PropertyType type
  6: optional i32 bedrooms
  7: optional double bathrooms
  8: optional i32 squareFeet
  9: required Party seller
  10: required common.Money listPrice
  /** The listing agent; an agent must name their own email. */
  11: required string agentEmail
}
struct RecordOfferRequest { 1: required string listingId; 2: required Party buyer; 3: required common.Money amount }
struct ListingFilter { 1: optional ListingStatus status; 2: optional string query }
struct ListingPage { 1: required list<Listing> items; 2: required common.PageInfo page }
/** An offer with its listing (the listing's offers list is empty). */
struct OfferWithListing { 1: required Offer offer; 2: required Listing listing }
struct OfferPage { 1: required list<OfferWithListing> items; 2: required common.PageInfo page }

service PropertyService extends common.HealthService {
  Listing registerProperty(1: common.RequestContext rc, 2: RegisterPropertyRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Unavailable unavailable)
  ListingPage listListings(1: common.RequestContext rc, 2: ListingFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
  Listing getListing(1: common.RequestContext rc, 2: string listingId) throws (1: common.NotFound notFound)
  Listing publishListing(1: common.RequestContext rc, 2: string listingId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)
  Listing recordOffer(1: common.RequestContext rc, 2: RecordOfferRequest req)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)
  Listing acceptOffer(1: common.RequestContext rc, 2: string offerId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)
  Listing rejectOffer(1: common.RequestContext rc, 2: string offerId, 3: string reason)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)
  /** Accepted offers, newest first. */
  OfferPage listAcceptedOffers(1: common.RequestContext rc, 2: common.PageRequest page)
  OfferWithListing getOffer(1: common.RequestContext rc, 2: string offerId) throws (1: common.NotFound notFound)
}
```

**`transaction.thrift`**

```thrift
struct CreateFromOfferRequest { 1: required string offerId; 2: required common.ISODate closingDate }
struct OpenedTransaction { 1: required Transaction transaction; 2: required bool created }
// Transaction gains: 12: optional string offerId

service TransactionService {
  // … existing operations …
  OpenedTransaction createTransactionFromOffer(1: common.RequestContext rc, 2: CreateFromOfferRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)
  /** offerId → transactionId for the offers that already have a transaction. */
  map<string, string> transactionsForOffers(1: common.RequestContext rc, 2: list<string> offerIds)
}
```

**Scope.** A RequestContext with scope `own` limits property-go to listings whose `agent_email` is the caller's email; anything else answers NotFound. backoffice-go operations are not scoped: the gateway allows them only to staff, and property-go calls `findAgentByEmail` on the caller's behalf. `transactionsForOffers` is not scoped either: it returns only ids, for offers the caller has already read from property-go under their own scope.

**Calls between services.** property-go calls backoffice-go (`findAgentByEmail` at registration and publish); transaction-go calls property-go (`getOffer`). They use the Go kit's `ThriftCaller` with a 2-second timeout, forward the caller's RequestContext (so the user, scope, request id and correlation id carry through) and propagate the trace. A transport failure or timeout becomes `common.Unavailable` with the dependency's name. The dependency URLs come from `BACKOFFICE_GO_URL` and `PROPERTY_GO_URL`.

## 6. Actions and details

Written with `audit.Record` in the same database transaction as the change (slice 1's outbox and relay).

| Service | Action | Resource | Details |
|---|---|---|---|
| backoffice-go | `agent.onboard` | agent | `name`, `email`, `office`, `licenseState` |
| backoffice-go | `license.verify` | agent | `licenseState`, `licenseNumber` |
| backoffice-go | `license.reject` | agent | `reason` |
| backoffice-go | `license.update` | agent | `licenseState`, `licenseNumber`, `expiresOn` |
| property-go | `listing.register` | listing | `address`, `agent` (email), `listPrice` (e.g. `$512,000`) |
| property-go | `listing.publish` | listing | `address` |
| property-go | `offer.record` | listing | `offerId`, `buyer`, `amount` |
| property-go | `offer.accept` | listing | `offerId`, `buyer`, `amount`, `rejectedOffers` (count) |
| property-go | `offer.reject` | listing | `offerId`, `reason` |
| transaction-go | `transaction.create` | transaction | `address`, `office`, `offerId` (when opened from an offer) |

The gateway keeps recording refusals and failed changes. A publish refused because of the license is a `listing.publish` failure with `status: 409`. Refusals by permission use the permission's name, e.g. `license.verify` denied.

`AUDIT_ACTIONS` in the API contracts gains the new actions and the new permission names; the Audit log's action filter and labels follow.

## 7. REST API and permissions

All under `/api/v3`, through the BFF pass-through.

| Method and path | Permission | Notes |
|---|---|---|
| `GET /offices` | `agent:read` | For the onboarding form |
| `GET /agents?status=&q=&page=&pageSize=` | `agent:read` | |
| `POST /agents` | `agent:onboard` | 201 with the agent |
| `GET /agents/me` | `listing:write` | The caller's own agent record by email, or 404 |
| `GET /agents/:id` | `agent:read` | |
| `POST /agents/:id/license/verify` | `license:verify` | |
| `POST /agents/:id/license/reject` | `license:verify` | Body `{ reason }` |
| `PUT /agents/:id/license` | `agent:onboard` | Body `{ state, number, expiresOn }` |
| `GET /listings?status=&q=&page=&pageSize=` | `listing:read` | Agents: own listings only |
| `POST /listings` | `listing:write` | 201 with the Draft listing. An agent's `agentEmail` must be their own (else 400). |
| `GET /listings/:id` | `listing:read` | With its offers |
| `POST /listings/:id/publish` | `listing:write` | |
| `POST /listings/:id/offers` | `listing:write` | Body `{ buyerName, buyerEmail?, amount }` (dollars) |
| `POST /offers/:id/accept` | `listing:write` | |
| `POST /offers/:id/reject` | `listing:write` | Body `{ reason? }` (default "Rejected") |
| `GET /offers/ready-to-open` | `transaction:create` | The 100 newest accepted offers from property-go, minus those transaction-go reports as open. Not paged. |
| `GET /offers/:id` | `transaction:create` | The offer with its listing, for the Open transaction page |
| `POST /transactions/from-offer` | `transaction:create` | Body `{ offerId, closingDate }`. 201 when created, 200 when the offer was already open. |

New permissions (in `platform/security/src/permissions.json`, `PERMISSIONS` in the API contracts and the web test helpers):

| Permission | Coordinator | Compliance | Finance | Office manager | Managing broker | Agent | Admin |
|---|---|---|---|---|---|---|---|
| `agent:read` | | | | all | all | | all |
| `agent:onboard` | | | | all | | | |
| `license:verify` | | | | | all | | |
| `listing:read` | all | | | all | all | own | all |
| `listing:write` | | | | all | all | own | |

Step 7 uses the existing `transaction:create` (coordinator all, agent own). An agent therefore sees Ready to open for offers on their own listings and may open them; in the demo the coordinator does.

Admin stays read-only here, as it is for transactions: an account that could both onboard and verify would undo the separation of duties. Compliance and finance gain nothing in this slice.

Amounts cross the REST API in dollars (whole numbers up to 100,000,000) and the Thrift API in cents. The gateway converts.

Errors: business refusals answer 409 with the reason ("Riley Agent's license is not verified", "This listing is not active", "Only a pending license can be verified or rejected"); `common.Unavailable` answers 503 with `service_unavailable` and the service's name in the message; a record outside an agent's scope answers 404.

## 8. Screens (web-hydra)

The sidebar gains **Agents** (`agent:read`) and **Listings** (`listing:read`) after Dashboard.

### Agents (`/agents`)

- A table: name, email, office, license (state and number, with the expiry date), agent status (Onboarding / Active) and license status (Pending / Verified / Rejected) as chips with an icon and a word. A status filter and a search box; the filters live in the URL, as on the Audit log.
- **Onboard agent** (`agent:onboard`) opens `/agents/new`: name, email, office (select), license state, number and expiry. Errors show by their fields; an email already onboarded is reported on the email field.
- The agent page (`/agents/:id`) shows the details and a **License** card:
  - with `license:verify`, a Pending license has **Verify** and **Reject**; Reject asks for the reason inline, as milestone evidence does;
  - with `agent:onboard`, a Rejected license shows its reason and **Correct license**, a form for state, number and expiry.

### Listings (`/listings`)

- A table: address, asking price, status (Draft / Active / Under contract), listing agent and the number of offers, with a status filter and search.
- **Register property** (`listing:write`) opens `/listings/new`. An agent sees themselves as listing agent, fixed; staff choose from onboarded agents. An agent without an agent record sees "You haven't been onboarded yet. Ask your office manager." instead of the form.
- The listing page (`/listings/:id`):
  - the property facts, asking price, seller, listing agent and office;
  - **Publish** while Draft; a refusal shows inline with its reason;
  - an **Offers** section: while Active, a **Record offer** form (buyer name, buyer email, amount) and each Received offer with **Accept** and **Reject** (reject asks for an optional reason inline); offers show their status as chips;
  - after accepting, a notice: "Offer accepted. The listing is under contract; a coordinator can now open the transaction."

### Opening a transaction

- A **Ready to open** card on the Transactions page, for `transaction:create` holders, shown when it has entries: address, buyer, amount and acceptance date, with **Open transaction**.
- `/offers/:id/open` shows the offer's facts read-only (address, office, accepted date, buyer, seller, listing agent), a closing date field and **Open transaction**. It then goes to the transaction's page.

Amounts display as `$512,000`. On phones, tables scroll inside their card and forms stack in one column. Loading, empty and error states follow the Audit log page.

## 9. Failure handling

| Failure | What happens |
|---|---|
| backoffice-go down during registration or publish | property-go answers `Unavailable`; the gateway answers 503 naming backoffice-go; nothing is saved. The UI shows "Can't reach backoffice-go right now. Try again." |
| property-go down when opening from an offer | transaction-go answers `Unavailable`; 503; nothing is saved. |
| property-go or transaction-go down for Ready to open | The card shows "Ready to open isn't available right now" with Retry; the rest of the Transactions page works. |
| The same offer opened twice (double click, two coordinators) | The unique `offer_id` keeps one transaction; the second call returns it (`created: false`). A race between two inserts ends in the unique-key error, which transaction-go turns into returning the winner. |
| Two people accept different offers on one listing at once | property-go locks the listing row (`SELECT … FOR UPDATE`) while accepting; the second sees a listing that is no longer Active and answers 409. |
| License expires after publishing | The listing stays Active; the rule applies at publish. |

## 10. Observability

- The calls between services carry the trace (otelhttp on the Thrift client, already in the Go kit). In Jaeger a publish shows gateway → property-go → backoffice-go, and an open shows gateway → transaction-go → property-go.
- The new services run the audit relay with the outbox metrics from slice 1, so Grafana's Audit trail row shows them by `service_name`.
- No new dashboards.

## 11. Testing

| Layer | What |
|---|---|
| Unit, Go | `internal/domain` in backoffice-go and property-go: the rules in §4, gated at 90% as critical logic. Store contracts run against memory and Postgres 16 (Testcontainers), including the outbox events and the accept transaction. Handler tests use fakes of the other service: Unavailable, NotFound, the license refusal, the repeat open. |
| Unit, gateway | Route tests for every endpoint, the permission matrix for all seven roles on every new route, the Ready to open composition, the dollars ↔ cents conversion, Unavailable → 503. |
| Unit, web | Vitest for each new page and form, including refusals and empty and error states. |
| Integration | Steps 1–7 through the gateway against the stack, and the refusals: publish before verification (409), another agent's listing (404), a second open of an offer (200, same transaction). |
| Contract | Conformance calls the new operations from the IDL. |
| Cypress | `agents.cy.ts`: the office manager onboards an agent, the broker rejects the license, the office manager corrects it, the broker verifies it. `listing-to-transaction.cy.ts`: Riley registers a property, publishes it, records two offers and accepts one; the coordinator opens the transaction from Ready to open and sees its milestones. A setup step onboards and verifies Riley through the API when Riley has no agent record, so the spec runs on any stack. |

## 12. Docs

- **ADR-010: agents, listings and reads between services.** Thrift reads at the moment of the action; each write stays with its owner; 2-second timeouts; `common.Unavailable`.
- **Runbook:** "Demo: steps 1–7", from `npm run stack:reset`, with each sign-in.
- **README:** the demo-users table gains the new abilities; the services table describes backoffice-go and property-go's operations.

## 13. Out of scope

- Showings, counter-offers, withdrawing listings, teams, office administration.
- Marking a listing sold (with closing, slice 3) and partner tasks (slice 3).
- An Activity section on agent and listing pages; a resource filter on the Audit log.
- Sign-in accounts for onboarded agents.

## 14. Acceptance

1. From a reset stack, the office manager onboards Riley; the broker verifies Riley's license; Riley registers a property, publishes it, records an offer and accepts it; the coordinator opens the transaction from Ready to open and sees six milestones and the three parties. Riley sees the new transaction under their own scope.
2. Publishing a listing whose agent's license is pending, rejected or expired is refused with the reason, and nothing changes.
3. The office manager cannot verify licenses; the broker cannot onboard agents; an agent cannot see another agent's listings; admin can read agents and listings but change nothing.
4. Opening the same offer twice gives one transaction.
5. With backoffice-go stopped, publishing answers 503 naming backoffice-go and the listing stays Draft; after it starts again, publishing works.
6. Every action in §6 appears in the Audit log, and Jaeger shows the cross-service spans for publish and open.
7. All gates pass: lint, unit tests with coverage (critical ≥ 90% for the two new domain packages), integration, contract, Cypress.
