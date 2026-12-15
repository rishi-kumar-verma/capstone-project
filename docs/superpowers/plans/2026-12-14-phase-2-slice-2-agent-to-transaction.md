# Phase 2, Slice 2: Agent to Transaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Demo steps 1–7 work end to end. The office manager onboards an agent, the managing broker verifies the license, and the agent registers a property, publishes its listing, records a buyer offer and accepts it. The coordinator then opens the transaction from the accepted offer. Every step is in the audit trail.

**Architecture:** backoffice-go owns agents and licenses, and property-go owns properties, listings and offers. Each service writes its changes and their audit events in one database transaction (slice 1's outbox and relay).

Two rules cross service boundaries. The service that enforces each rule reads the other service over Thrift at the moment of the action, with a 2-second timeout (ADR-010):
- property-go reads the agent from backoffice-go when registering a property and when publishing.
- transaction-go reads the accepted offer from property-go when opening a transaction from it.

A failed read becomes `common.Unavailable`, which the gateway answers with 503. The gateway exposes the operations as REST under `/api/v3`, and web-hydra adds Agents, Listings, a listing page with offers, and a "Ready to open" card for step 7.

**Tech Stack:**
- Contracts: Thrift 0.25 (IDL plus `npm run codegen`).
- Go services: Go 1.27, pgx 5 and goose.
- Gateway: Node 22, Koa, Zod 4 and Jest.
- Web app: React 19, React Hook Form, TanStack Table 9 and Vitest.
- Tests: Testcontainers (Postgres 16) and Cypress 16.

**Spec:** [`docs/superpowers/specs/2026-12-14-phase-2-slice-2-agent-to-transaction-design.md`](../specs/2026-12-14-phase-2-slice-2-agent-to-transaction-design.md). Read it before starting; this plan argues from it.

## Global Constraints

**Workflow**
- Work on branch `feat/phase-2-agent-to-transaction`. Make one commit per task; commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Stage files by explicit path. A stray `NUL` file sits in the repo root and must never be committed.
- In this session, run `source "C:/Users/rishi/AppData/Local/Temp/claude/s/103847446650/scratchpad/env.sh"` before any `go`, `uv` or `podman` command. It changes to the repo root, so `cd` into a package after sourcing it. The steps below shorten the path to `"…/env.sh"`.
- The stack listens on 127.0.0.1, because another process owns `[::]:8080`. Grafana is on 3001.
- Secrets come from the environment only. Never print the values in `.env` or `deploy/podman/.env`.
- No new third-party dependencies. `github.com/google/uuid` is already in the module cache, and becomes a direct dependency of backoffice-go and property-go through `go mod tidy`. Ask before downloading anything.

**Tests and contracts**
- Coverage gates are 80% overall in every package, and 90% for critical logic. The critical paths gain `services/backoffice-go/internal/domain` and `services/property-go/internal/domain`.
- Thrift changes are additive. Generated code under `contracts/{go,node,python,json}` comes only from `npm run codegen`; never edit it by hand.
- Thrift handlers return only exceptions their IDL function declares. Anything else goes through `h.internal`, which logs the cause and returns a generic error.

**Data rules**
- Money crosses the REST API in whole dollars and Thrift in cents (`common.Money`, currency `USD`). Node reads Thrift `i64` as a node-int64 `Int64`, so convert it with `int64()` in `platform/gateway/src/mappers/listings.ts`.
- Status values stored as text:

  | Record | Values |
  |---|---|
  | `agents.status` | `onboarding`, `active` |
  | `licenses.verification` | `pending`, `verified`, `rejected` |
  | `listings.status` | `draft`, `active`, `pending` (shown as *Under contract*) |
  | `offers.status` | `received`, `accepted`, `rejected` |

- Thrift reads between services use `observability.NewThriftCaller(url, 2*time.Second)` and pass failures through `observability.DependencyError(dependency, err)`. They forward the caller's `RequestContext`.

**Audit and UI**
- Audit actions are those in spec §6. Each is recorded with `audit.Record` in the same database transaction as the change. The gateway records only refusals and failed changes, through `audited` and `requirePermission`.
- Every status is shown as an icon plus a word, never colour alone.

**Departures from the spec's text** (the spec is corrected in the commit that adds this plan)
- `common.Unavailable`'s second field is `dependency`, because Thrift reserves the word `service`.
- These answer `ValidationError` on the field concerned, so the form shows them where they belong:
  - an email or license number that is already onboarded, at onboarding;
  - an unknown listing agent, at registration.
- A transaction opened from an offer gets the one-line address "12 Harbour St, Austin, TX 78701".
- That transaction's closing date must be at least 14 days after acceptance: the rule every transaction already follows.

## File map

| Area | Create | Modify |
|---|---|---|
| Contracts | — | `contracts/thrift/{common,backoffice,property,transaction}.thrift`; regenerated `contracts/{go,node,python,json}` |
| Go kit | `platform/observability/go/dependency_test.go` | `platform/observability/go/thriftclient.go` |
| backoffice-go | `internal/domain/{types,rules,rules_test}.go`, `internal/store/{store,memory,postgres,contract_test,memory_test,postgres_test}.go`, `internal/handler/{mapping,convert}.go`, `migrations/00003_agents_and_licenses.sql` | `internal/handler/{handler,handler_test}.go`, `cmd/backoffice-go/main.go`, `migrations/migrations_test.go`, `package.json`, `go.mod`, `go.sum` |
| property-go | `internal/domain/{types,rules,rules_test}.go`, `internal/store/{store,memory,postgres,contract_test,memory_test,postgres_test}.go`, `internal/handler/{mapping,convert,agents,agents_test}.go`, `migrations/00002_listings_and_offers.sql` | `internal/handler/{handler,handler_test}.go`, `cmd/property-go/main.go`, `migrations/migrations_test.go`, `package.json`, `go.mod`, `go.sum` |
| transaction-go | `internal/handler/{offers,offers_test,from_offer,from_offer_test}.go`, `migrations/00003_offer_link.sql` | `internal/domain/types.go`, `internal/store/{store,memory,postgres,contract_test}.go`, `internal/handler/{handler,handler_test,mapping}.go`, `cmd/transaction-go/main.go` |
| API contracts and security | `contracts/api/src/{input,agents,agents.test,listings,listings.test}.ts` | `contracts/api/src/{transactions,audit,auth,index}.ts`, `platform/security/src/{permissions.json,permissions.test.ts}` |
| Gateway | `src/mappers/{common,agents,listings}.ts`, `src/routes/{agents,listings,offers}.ts`, `src/{errors,agents,listings,offers}.test.ts` | `src/{errors,clients,app,test-helpers,permissions.test}.ts`, `src/mappers/transaction.ts`, `src/routes/transactions.ts` |
| web-hydra | `src/useLoad.ts`; `src/components/{form,StatusChip,Pager,ListFilters,ReasonForm,ReadyToOpen,ReadyToOpen.test}.tsx`; `src/pages/{AgentsPage,OnboardAgentPage,AgentPage,ListingsPage,RegisterPropertyPage,ListingPage,OpenTransactionPage}.tsx`, each with a `.test.tsx` | `src/{api,format}.ts`, `src/{App,test-utils,audit-format}.tsx`, `src/components/{icons,Layout,Layout.test}.tsx`, `src/pages/{NewTransactionPage,TransactionsPage,TransactionsPage.test,AuditLogPage,AuditLogPage.test}.tsx` |
| Stack tests | `tests/integration/src/listings.test.ts`, `tests/cypress/cypress/e2e/{agents,listing-to-transaction}.cy.ts`, `tests/cypress/cypress/support/demo.ts` | `tests/integration/src/{client,permissions.test}.ts` |
| Ops and docs | `docs/adr/ADR-010-agents-listings-cross-service-reads.md` | `compose.yaml`, `docs/runbook.md`, `README.md` |

---

### Task 1: `common.Unavailable` and the dependency error

**Files:**
- Modify: `contracts/thrift/common.thrift`; regenerate `contracts/{go,node,python,json}`
- Modify: `platform/observability/go/thriftclient.go`
- Create: `platform/observability/go/dependency_test.go`
- Modify: `platform/gateway/src/errors.ts`
- Create: `platform/gateway/src/errors.test.ts`

**Interfaces:**
- Produces (Go): `common.Unavailable{Message string; Dependency string}`, a declared Thrift exception (`TExceptionTypeCompiled`).
- Produces (Go kit): `func DependencyError(dependency string, err error) error`. It returns nil for nil, and returns a declared Thrift exception unchanged. Any other error becomes `*common.Unavailable{Dependency: dependency}`.
- Produces (Node): `common.Unavailable` with `.message` and `.dependency`. The gateway's `toErrorResponse` answers it with 503 `service_unavailable` and the message `Can't reach <dependency> right now. Try again.`.

- [ ] **Step 1: Add the exception to the IDL**

In `contracts/thrift/common.thrift`, insert after `exception Conflict { ... }`:

```thrift
/**
 * A service this call depends on did not answer in time, or failed (ADR-010).
 * Thrift reserves the word "service", so the field naming it is "dependency".
 */
exception Unavailable {
  1: string message
  /** The service that did not answer, e.g. "backoffice-go". */
  2: string dependency
}
```

- [ ] **Step 2: Regenerate the contracts**

Run: `source "…/env.sh" && npm run codegen`
Expected: exit 0. `git status --short contracts` lists changed files under `contracts/go/gen/common`, `contracts/node/gen/common_types.*`, `contracts/python/src/brokerflow_contracts/common` and `contracts/json/common.json`.

- [ ] **Step 3: Write the failing Go kit test**

Create `platform/observability/go/dependency_test.go`:

```go
package observability

import (
	"context"
	"errors"
	"testing"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/common"
)

func TestDependencyError(t *testing.T) {
	if DependencyError("backoffice-go", nil) != nil {
		t.Fatal("a nil error must stay nil")
	}
	notFound := &common.NotFound{Message: "agent not found"}
	if got := DependencyError("backoffice-go", notFound); got != notFound {
		t.Errorf("a declared exception was changed: %v", got)
	}
	failures := map[string]error{
		"timeout":     thrift.NewTTransportExceptionFromError(context.DeadlineExceeded),
		"application": thrift.NewTApplicationException(thrift.INTERNAL_ERROR, "boom"),
		"plain":       errors.New("connection refused"),
	}
	for name, err := range failures {
		var unavailable *common.Unavailable
		got := DependencyError("backoffice-go", err)
		if !errors.As(got, &unavailable) || unavailable.Dependency != "backoffice-go" || unavailable.Message == "" {
			t.Errorf("%s: got %v, want Unavailable naming backoffice-go", name, got)
		}
	}
}
```

- [ ] **Step 4: Run it to make sure it fails**

Run: `source "…/env.sh" && cd platform/observability/go && go test -run TestDependencyError .`
Expected: FAIL, `undefined: DependencyError`.

- [ ] **Step 5: Implement `DependencyError`**

In `platform/observability/go/thriftclient.go`, add `"errors"` and `"brokerflow/contracts/gen/common"` to the imports and append:

```go
// DependencyError is what a service answers when its call to another service fails (ADR-010). A declared
// exception (NotFound, Conflict, ...) is passed on as it is; anything else (a timeout, a refused connection,
// the other service's internal error) becomes common.Unavailable naming the dependency.
func DependencyError(dependency string, err error) error {
	if err == nil {
		return nil
	}
	var declared thrift.TException
	if errors.As(err, &declared) && declared.TExceptionType() == thrift.TExceptionTypeCompiled {
		return err
	}
	return &common.Unavailable{Message: dependency + " did not answer", Dependency: dependency}
}
```

- [ ] **Step 6: Run the Go kit tests and lint**

Run: `source "…/env.sh" && npm test -w @brokerflow/observability-go && npm run lint -w @brokerflow/observability-go`
Expected: PASS. Coverage gates hold (audit ≥ 90%, overall ≥ 80%), and lint reports nothing.

- [ ] **Step 7: Write the failing gateway test**

Create `platform/gateway/src/errors.test.ts`:

```ts
import { describe, expect, test } from "@jest/globals";
import { common } from "@brokerflow/contracts";
import { toErrorResponse } from "./errors.js";

describe("toErrorResponse", () => {
  test("a service that could not reach another answers 503, naming it", () => {
    const err = new common.Unavailable({ message: "backoffice-go did not answer", dependency: "backoffice-go" });
    expect(toErrorResponse(err)).toEqual({
      status: 503,
      body: { code: "service_unavailable", message: "Can't reach backoffice-go right now. Try again." },
    });
  });

  test("a conflict answers 409 with the service's reason", () => {
    expect(toErrorResponse(new common.Conflict({ message: "This listing is not active." }))).toEqual({
      status: 409,
      body: { code: "conflict", message: "This listing is not active." },
    });
  });
});
```

- [ ] **Step 8: Run it to make sure it fails**

Run: `npm test -w @brokerflow/gateway -- src/errors.test.ts`
Expected: FAIL. The first test gets status 500.

- [ ] **Step 9: Map `Unavailable` in the gateway**

In `platform/gateway/src/errors.ts`, inside `toErrorResponse`, add before the `ThriftCallError` check:

```ts
  if (err instanceof common.Unavailable) {
    return { status: 503, body: { code: "service_unavailable", message: `Can't reach ${err.dependency} right now. Try again.` } };
  }
```

- [ ] **Step 10: Run the gateway tests, the static contract tests and every Go build**

Run: `npm test -w @brokerflow/gateway && npm run lint -w @brokerflow/gateway && npm run test:contract:static`
Expected: PASS. The IDL compatibility test accepts the new exception.

Run: `source "…/env.sh" && for s in transaction-go backoffice-go property-go; do (cd services/$s && go build ./...) || exit 1; done`
Expected: exit 0.

- [ ] **Step 11: Commit**

```bash
git add contracts/thrift/common.thrift contracts/go contracts/node contracts/python contracts/json \
  platform/observability/go/thriftclient.go platform/observability/go/dependency_test.go \
  platform/gateway/src/errors.ts platform/gateway/src/errors.test.ts
git commit -m "feat(contracts): common.Unavailable for a dependency that did not answer

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: backoffice-go — onboarding and license rules

**Files:**
- Create: `services/backoffice-go/internal/domain/types.go`, `rules.go`, `rules_test.go`
- Modify: `services/backoffice-go/package.json` (critical gate)

**Interfaces:**
- Produces, in package `brokerflow/backoffice-go/internal/domain`:
  - **Statuses:** `AgentStatus` (`Onboarding`, `Active`) and `LicenseStatus` (`Pending`, `Verified`, `Rejected`), string types holding the database values.
  - **Records:** `Office{ID, Name, Region}`, `License{State, Number string; ExpiresOn time.Time; Status LicenseStatus; DecidedBy string; DecidedAt *time.Time; RejectionReason string}`, `Agent{ID, Name, Email string; Office Office; Status AgentStatus; License License; CreatedAt time.Time}`, and `FieldError{Field, Message}`.
  - **Inputs:** `LicenseInput{State, Number, ExpiresOn string}` and `OnboardInput{Name, Email, OfficeID string; License LicenseInput}`.
  - **Validation:** `ValidateLicense(in LicenseInput, today time.Time, prefix string) (License, []FieldError)`, `ValidateOnboarding(in OnboardInput, offices []Office, today time.Time) (Agent, []FieldError)` and `ValidateReason(reason string) (string, []FieldError)`.
  - **Changes:** `Verify(a *Agent, by string, now time.Time) error`, `Reject(a *Agent, by, reason string, now time.Time) error`, `Correct(a *Agent, l License) error` and `MayList(a Agent, today time.Time) bool`.
  - **Errors:** `ErrNotPending` and `ErrNotRejected`.
  - **Dates:** `ParseDate(string) (time.Time, error)`, `FormatDate(time.Time) string` and `DateOnly(time.Time) time.Time`.

- [ ] **Step 1: Write the failing tests**

Create `services/backoffice-go/internal/domain/rules_test.go`:

```go
package domain

import (
	"errors"
	"strings"
	"testing"
	"time"
)

// A fixed "today": licenses must expire after it.
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

func offices() []Office {
	return []Office{{ID: "o-1", Name: "Downtown", Region: "Central"}, {ID: "o-2", Name: "Uptown", Region: "North"}}
}

func validInput() OnboardInput {
	return OnboardInput{
		Name: "  Riley Agent ", Email: " Agent@BrokerFlow.example ", OfficeID: "o-1",
		License: LicenseInput{State: "tx", Number: " TX-0612345 ", ExpiresOn: "2028-06-30"},
	}
}

func TestValidateOnboarding(t *testing.T) {
	a, errs := ValidateOnboarding(validInput(), offices(), today)
	if len(errs) > 0 {
		t.Fatalf("unexpected errors: %v", errs)
	}
	if a.Name != "Riley Agent" || a.Email != "agent@brokerflow.example" || a.Office.Name != "Downtown" || a.Status != Onboarding {
		t.Errorf("agent = %+v", a)
	}
	l := a.License
	if l.State != "TX" || l.Number != "TX-0612345" || FormatDate(l.ExpiresOn) != "2028-06-30" || l.Status != Pending {
		t.Errorf("license = %+v", l)
	}
}

func TestValidateOnboarding_Errors(t *testing.T) {
	cases := map[string]struct {
		change         func(*OnboardInput)
		field, message string
	}{
		"blank name":         {func(in *OnboardInput) { in.Name = " " }, "name", "Enter the agent's name."},
		"long name":          {func(in *OnboardInput) { in.Name = strings.Repeat("a", 101) }, "name", "Use at most 100 characters."},
		"email without @":    {func(in *OnboardInput) { in.Email = "riley" }, "email", "Enter a valid email address."},
		"email ending in @":  {func(in *OnboardInput) { in.Email = "riley@" }, "email", "Enter a valid email address."},
		"email with a space": {func(in *OnboardInput) { in.Email = "ri ley@x.example" }, "email", "Enter a valid email address."},
		"unknown office":     {func(in *OnboardInput) { in.OfficeID = "o-9" }, "officeId", "Choose one of the offices."},
		"long state":         {func(in *OnboardInput) { in.License.State = "Texas" }, "license.state", "Use the two-letter state code, e.g. TX."},
		"number with space":  {func(in *OnboardInput) { in.License.Number = "TX 06" }, "license.number", "Use up to 30 letters, digits and dashes."},
		"expiry not a date":  {func(in *OnboardInput) { in.License.ExpiresOn = "30/06/2028" }, "license.expiresOn", "Enter the expiry date as YYYY-MM-DD."},
		"expires today":      {func(in *OnboardInput) { in.License.ExpiresOn = "2027-01-06" }, "license.expiresOn", "The license must expire after today."},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			in := validInput()
			c.change(&in)
			_, errs := ValidateOnboarding(in, offices(), today)
			if len(errs) != 1 || errs[0] != (FieldError{Field: c.field, Message: c.message}) {
				t.Errorf("errors = %v, want %s: %s", errs, c.field, c.message)
			}
		})
	}
}

func TestValidateLicense_UsesThePrefix(t *testing.T) {
	_, errs := ValidateLicense(LicenseInput{State: "T", Number: "", ExpiresOn: ""}, today, "")
	fields := []string{}
	for _, e := range errs {
		fields = append(fields, e.Field)
	}
	if strings.Join(fields, ",") != "state,number,expiresOn" {
		t.Errorf("fields = %v", fields)
	}
}

func TestValidateReason(t *testing.T) {
	if r, errs := ValidateReason("  License number does not match  "); len(errs) > 0 || r != "License number does not match" {
		t.Errorf("reason = %q, errors = %v", r, errs)
	}
	if _, errs := ValidateReason(" "); len(errs) != 1 || errs[0].Field != "reason" || errs[0].Message != "Give a reason." {
		t.Errorf("blank reason: %v", errs)
	}
	if _, errs := ValidateReason(strings.Repeat("x", 501)); len(errs) != 1 || errs[0].Message != "Use at most 500 characters." {
		t.Errorf("long reason: %v", errs)
	}
}

func onboarded() Agent {
	a, _ := ValidateOnboarding(validInput(), offices(), today)
	return a
}

func TestVerify(t *testing.T) {
	a := onboarded()
	if MayList(a, today) {
		t.Fatal("an onboarding agent may not list")
	}
	if err := Verify(&a, "u-broker", today); err != nil {
		t.Fatal(err)
	}
	if a.Status != Active || a.License.Status != Verified || a.License.DecidedBy != "u-broker" || a.License.DecidedAt == nil {
		t.Errorf("after verify: %+v", a)
	}
	if !MayList(a, today) {
		t.Error("a verified, unexpired agent may list")
	}
	if err := Verify(&a, "u-broker", today); !errors.Is(err, ErrNotPending) {
		t.Errorf("verifying twice: err = %v", err)
	}
}

func TestMayList_ExpiredLicense(t *testing.T) {
	a := onboarded()
	_ = Verify(&a, "u-broker", today)
	if !MayList(a, time.Date(2028, 6, 30, 23, 0, 0, 0, time.UTC)) {
		t.Error("a license is valid on its expiry day")
	}
	if MayList(a, time.Date(2028, 7, 1, 0, 0, 0, 0, time.UTC)) {
		t.Error("an expired license may not list")
	}
}

func TestRejectAndCorrect(t *testing.T) {
	a := onboarded()
	if err := Correct(&a, a.License); !errors.Is(err, ErrNotRejected) {
		t.Errorf("correcting a pending license: err = %v", err)
	}
	if err := Reject(&a, "u-broker", "Number does not match the state register", today); err != nil {
		t.Fatal(err)
	}
	if a.Status != Onboarding || a.License.Status != Rejected || a.License.RejectionReason != "Number does not match the state register" {
		t.Errorf("after reject: %+v", a)
	}
	if err := Reject(&a, "u-broker", "again", today); !errors.Is(err, ErrNotPending) {
		t.Errorf("rejecting twice: err = %v", err)
	}
	corrected, _ := ValidateLicense(LicenseInput{State: "TX", Number: "TX-0612346", ExpiresOn: "2028-06-30"}, today, "")
	if err := Correct(&a, corrected); err != nil {
		t.Fatal(err)
	}
	if a.License.Status != Pending || a.License.Number != "TX-0612346" || a.License.DecidedAt != nil || a.License.RejectionReason != "" {
		t.Errorf("after correct: %+v", a.License)
	}
}

func TestDates(t *testing.T) {
	if _, err := ParseDate("2027-02-30"); err == nil {
		t.Error("February 30 parsed")
	}
	if got := DateOnly(time.Date(2027, 1, 6, 23, 59, 0, 0, time.FixedZone("x", -5*3600))); FormatDate(got) != "2027-01-07" {
		t.Errorf("DateOnly uses UTC: %s", FormatDate(got))
	}
}
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `source "…/env.sh" && cd services/backoffice-go && go test ./internal/domain/`
Expected: FAIL, `undefined: OnboardInput` (and more).

- [ ] **Step 3: Write the types**

Create `services/backoffice-go/internal/domain/types.go`:

```go
// Package domain holds backoffice-go's rules for onboarding agents and deciding their licenses. It has no I/O.
package domain

import (
	"strings"
	"time"
)

// AgentStatus and LicenseStatus hold the values stored in the agents and licenses tables.
type AgentStatus string

const (
	Onboarding AgentStatus = "onboarding"
	Active     AgentStatus = "active"
)

type LicenseStatus string

const (
	Pending  LicenseStatus = "pending"
	Verified LicenseStatus = "verified"
	Rejected LicenseStatus = "rejected"
)

type Office struct {
	ID     string
	Name   string
	Region string
}

// License is an agent's real-estate license. ExpiresOn is a calendar date at midnight UTC.
type License struct {
	State           string
	Number          string
	ExpiresOn       time.Time
	Status          LicenseStatus
	DecidedBy       string
	DecidedAt       *time.Time
	RejectionReason string
}

// Agent is an onboarded agent. Email is stored trimmed and lower-case: it links the agent to a sign-in.
type Agent struct {
	ID        string
	Name      string
	Email     string
	Office    Office
	Status    AgentStatus
	License   License
	CreatedAt time.Time
}

type FieldError struct {
	Field   string
	Message string
}

const dateLayout = "2006-01-02"

// ParseDate parses an ISO-8601 calendar date (YYYY-MM-DD) as midnight UTC.
func ParseDate(s string) (time.Time, error) {
	return time.Parse(dateLayout, strings.TrimSpace(s))
}

// FormatDate formats a date as YYYY-MM-DD.
func FormatDate(t time.Time) string {
	return t.UTC().Format(dateLayout)
}

// DateOnly truncates a timestamp to its UTC calendar date.
func DateOnly(t time.Time) time.Time {
	y, m, d := t.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}
```

- [ ] **Step 4: Write the rules**

Create `services/backoffice-go/internal/domain/rules.go`:

```go
package domain

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
)

var (
	// ErrNotPending: only a pending license can be verified or rejected.
	ErrNotPending = errors.New("license is not pending")
	// ErrNotRejected: only a rejected license can be corrected.
	ErrNotRejected = errors.New("license is not rejected")
)

const (
	maxNameLength   = 100
	maxEmailLength  = 200
	maxReasonLength = 500
)

var (
	statePattern  = regexp.MustCompile(`^[A-Z]{2}$`)
	numberPattern = regexp.MustCompile(`^[A-Za-z0-9-]{1,30}$`)
)

// LicenseInput is an unvalidated license.
type LicenseInput struct {
	State     string
	Number    string
	ExpiresOn string
}

// OnboardInput is an unvalidated onboarding request.
type OnboardInput struct {
	Name     string
	Email    string
	OfficeID string
	License  LicenseInput
}

// ValidateLicense checks a license as of today. Field names start with prefix ("" or "license.").
// The license it returns is Pending.
func ValidateLicense(in LicenseInput, today time.Time, prefix string) (License, []FieldError) {
	var errs []FieldError
	add := func(field, msg string) { errs = append(errs, FieldError{Field: prefix + field, Message: msg}) }

	l := License{State: strings.ToUpper(strings.TrimSpace(in.State)), Number: strings.TrimSpace(in.Number), Status: Pending}
	if !statePattern.MatchString(l.State) {
		add("state", "Use the two-letter state code, e.g. TX.")
	}
	if !numberPattern.MatchString(l.Number) {
		add("number", "Use up to 30 letters, digits and dashes.")
	}
	expires, err := ParseDate(in.ExpiresOn)
	switch {
	case err != nil:
		add("expiresOn", "Enter the expiry date as YYYY-MM-DD.")
	case !expires.After(DateOnly(today)):
		add("expiresOn", "The license must expire after today.")
	}
	l.ExpiresOn = expires
	return l, errs
}

// ValidateOnboarding checks an onboarding request. It returns the agent to create, Onboarding with a Pending
// license (the caller sets ID and CreatedAt), or the field errors.
func ValidateOnboarding(in OnboardInput, offices []Office, today time.Time) (Agent, []FieldError) {
	var errs []FieldError
	add := func(field, msg string) { errs = append(errs, FieldError{Field: field, Message: msg}) }

	a := Agent{Name: strings.TrimSpace(in.Name), Email: strings.ToLower(strings.TrimSpace(in.Email)), Status: Onboarding}
	switch {
	case a.Name == "":
		add("name", "Enter the agent's name.")
	case len(a.Name) > maxNameLength:
		add("name", fmt.Sprintf("Use at most %d characters.", maxNameLength))
	}
	if !validEmail(a.Email) {
		add("email", "Enter a valid email address.")
	}
	office, ok := findOffice(offices, in.OfficeID)
	if !ok {
		add("officeId", "Choose one of the offices.")
	}
	a.Office = office

	license, licenseErrs := ValidateLicense(in.License, today, "license.")
	a.License = license
	return a, append(errs, licenseErrs...)
}

// ValidateReason checks the reason for rejecting a license.
func ValidateReason(reason string) (string, []FieldError) {
	r := strings.TrimSpace(reason)
	switch {
	case r == "":
		return r, []FieldError{{Field: "reason", Message: "Give a reason."}}
	case len(r) > maxReasonLength:
		return r, []FieldError{{Field: "reason", Message: fmt.Sprintf("Use at most %d characters.", maxReasonLength)}}
	}
	return r, nil
}

// Verify accepts a pending license; the agent becomes Active.
func Verify(a *Agent, by string, now time.Time) error {
	if a.License.Status != Pending {
		return ErrNotPending
	}
	at := now.UTC()
	a.License.Status, a.License.DecidedBy, a.License.DecidedAt, a.License.RejectionReason = Verified, by, &at, ""
	a.Status = Active
	return nil
}

// Reject refuses a pending license with a validated reason; the agent stays Onboarding.
func Reject(a *Agent, by, reason string, now time.Time) error {
	if a.License.Status != Pending {
		return ErrNotPending
	}
	at := now.UTC()
	a.License.Status, a.License.DecidedBy, a.License.DecidedAt, a.License.RejectionReason = Rejected, by, &at, reason
	return nil
}

// Correct replaces a rejected license with a validated one, pending a new decision.
func Correct(a *Agent, l License) error {
	if a.License.Status != Rejected {
		return ErrNotRejected
	}
	a.License = License{State: l.State, Number: l.Number, ExpiresOn: l.ExpiresOn, Status: Pending}
	return nil
}

// MayList reports whether the agent's listings can be published today: Active, with a verified license
// that expires today or later.
func MayList(a Agent, today time.Time) bool {
	return a.Status == Active && a.License.Status == Verified && !a.License.ExpiresOn.Before(DateOnly(today))
}

func validEmail(s string) bool {
	at := strings.Index(s, "@")
	return len(s) <= maxEmailLength && at > 0 && at < len(s)-1 && !strings.ContainsAny(s, " \t\r\n")
}

func findOffice(offices []Office, id string) (Office, bool) {
	for _, o := range offices {
		if o.ID == id {
			return o, true
		}
	}
	return Office{}, false
}
```

- [ ] **Step 5: Run the tests to make sure they pass**

Run: `source "…/env.sh" && cd services/backoffice-go && go test -cover ./internal/domain/`
Expected: PASS with coverage of 95% or more.

- [ ] **Step 6: Gate the domain as critical logic**

In `services/backoffice-go/package.json`, change the `test` script to:

```json
"test": "go test -coverprofile=coverage.out ./... && node ../../tools/go-coverage-gate.mjs coverage.out 80 --critical internal/domain=90"
```

Run: `source "…/env.sh" && npm test -w @brokerflow/backoffice-go && npm run lint -w @brokerflow/backoffice-go`
Expected: PASS, and lint reports nothing.

- [ ] **Step 7: Commit**

```bash
git add services/backoffice-go/internal/domain services/backoffice-go/package.json
git commit -m "feat(backoffice-go): onboarding and license rules

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: backoffice-go — agents and licenses in Postgres

**Files:**
- Create: `services/backoffice-go/migrations/00003_agents_and_licenses.sql`
- Modify: `services/backoffice-go/migrations/migrations_test.go`
- Create: `services/backoffice-go/internal/store/store.go`, `memory.go`, `postgres.go`, `contract_test.go`, `memory_test.go`, `postgres_test.go`
- Modify: `services/backoffice-go/package.json`, `go.mod`, `go.sum`

**Interfaces:**
- Consumes: the `domain` package from Task 2. From the Go kit: `audit.Event`, `audit.New`, `audit.Record` and `audit.PostgresOutbox`, plus `testsupport.PostgresURL` and `testsupport.NewSchema`.
- Produces, in package `brokerflow/backoffice-go/internal/store`:
  - **Errors:** `ErrNotFound`, `ErrEmailTaken` and `ErrLicenseTaken`.
  - **Data:** `SeededOffices []domain.Office`, the three seeded offices in name order, and `Filter{Status domain.AgentStatus; Query string}`.
  - **`Store` interface:**
    - `Offices(ctx) ([]domain.Office, error)`
    - `CreateAgent(ctx, a domain.Agent, event audit.Event) error`
    - `GetAgent(ctx, id string) (domain.Agent, error)`
    - `FindAgentByEmail(ctx, email string) (domain.Agent, error)`
    - `ListAgents(ctx, f Filter, page, size int) ([]domain.Agent, int, error)`
    - `UpdateAgent(ctx, id string, fn func(*domain.Agent) (*audit.Event, error)) (domain.Agent, error)`
  - **Implementations:** `NewMemory() *Memory`, which also has `AuditEvents() []audit.Event`, and `NewPostgres(*pgxpool.Pool) *Postgres`.

- [ ] **Step 1: Write the migration**

Create `services/backoffice-go/migrations/00003_agents_and_licenses.sql`:

```sql
-- +goose Up
-- Phase 2, slice 2 (demo steps 1-2): the offices agents join, license decisions, and the audit outbox.
-- Office ids are fixed so tests and demos can name them (store.SeededOffices).
INSERT INTO offices (id, name, region) VALUES
    ('00000000-0000-4000-8000-000000000001', 'Downtown', 'Central'),
    ('00000000-0000-4000-8000-000000000002', 'Uptown', 'North'),
    ('00000000-0000-4000-8000-000000000003', 'Waterfront', 'South');

-- One license per agent in this slice. A decision records who made it, when, and why a license was rejected.
ALTER TABLE licenses
    ADD COLUMN decided_by       text,
    ADD COLUMN decided_at       timestamptz,
    ADD COLUMN rejection_reason text,
    ADD CONSTRAINT licenses_one_per_agent UNIQUE (agent_id);

CREATE INDEX agents_created_idx ON agents (created_at DESC);

-- Audit events wait here until audit.Relay hands them to compliance-node (ADR-009).
-- The same statements as audit.OutboxSchema in the Go kit; the store tests read this table through the kit.
CREATE TABLE audit_outbox (
    event_id       uuid PRIMARY KEY,
    occurred_at    timestamptz NOT NULL,
    source         text        NOT NULL,
    actor_id       text        NOT NULL,
    role           text,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    outcome        text        NOT NULL,
    details        jsonb       NOT NULL DEFAULT '{}',
    request_id     text,
    correlation_id text,
    trace_id       text,
    failed_at      timestamptz,
    error          text
);
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;

-- +goose Down
DROP TABLE audit_outbox;
DROP INDEX agents_created_idx;
ALTER TABLE licenses
    DROP CONSTRAINT licenses_one_per_agent,
    DROP COLUMN rejection_reason,
    DROP COLUMN decided_at,
    DROP COLUMN decided_by;
DELETE FROM offices WHERE id IN (
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-000000000003');
```

- [ ] **Step 2: Extend the migration test**

In `services/backoffice-go/migrations/migrations_test.go`, change `want` to:

```go
	want := []string{"agents", "audit_outbox", "licenses", "offices", "teams"}
```

At the end of `TestMigrationsCreateTheOwnedRecords`, append:

```go
	var offices []string
	rows, err := conn.Query(ctx, `SELECT name FROM offices WHERE id::text LIKE '00000000-0000-4000-8000-%' ORDER BY name`)
	if err != nil {
		t.Fatal(err)
	}
	if offices, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(offices, []string{"Downtown", "Uptown", "Waterfront"}) {
		t.Errorf("seeded offices = %v", offices)
	}
	if _, err := conn.Exec(ctx, `UPDATE licenses SET decided_by = 'u-broker', decided_at = now(), rejection_reason = 'x'`); err != nil {
		t.Errorf("license decision columns: %v", err)
	}
```

Run: `source "…/env.sh" && cd services/backoffice-go && go test ./migrations/`
Expected: PASS. This needs Podman; see `docs/runbook.md`, "Tests that start containers".

- [ ] **Step 3: Write the store contract test**

Create `services/backoffice-go/internal/store/contract_test.go`:

```go
package store

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability/audit"
)

// runStoreContract exercises any Store implementation with the same expectations.
// newStore also returns a reader for the audit events the store has recorded.
func runStoreContract(t *testing.T, newStore func(t *testing.T) (Store, func() []audit.Event)) {
	ctx := context.Background()
	caller := &common.RequestContext{RequestId: "req", UserId: "u-office", Role: "office_manager"}
	expires, _ := domain.ParseDate("2028-06-30")
	newAgent := func(email, number string, created time.Time) domain.Agent {
		return domain.Agent{
			ID: uuid.NewString(), Name: "Agent " + number, Email: email, Office: SeededOffices[0], Status: domain.Onboarding,
			License:   domain.License{State: "TX", Number: number, ExpiresOn: expires, Status: domain.Pending},
			CreatedAt: created.UTC().Truncate(time.Microsecond),
		}
	}
	eventFor := func(id, action string) audit.Event {
		return audit.New(ctx, caller, time.Now(), audit.Event{Source: "backoffice-go", Action: action, ResourceType: "agent", ResourceID: id})
	}
	create := func(t *testing.T, s Store, a domain.Agent) {
		t.Helper()
		if err := s.CreateAgent(ctx, a, eventFor(a.ID, "agent.onboard")); err != nil {
			t.Fatal(err)
		}
	}
	change := func(action string, apply func(*domain.Agent) error) func(*domain.Agent) (*audit.Event, error) {
		return func(a *domain.Agent) (*audit.Event, error) {
			if err := apply(a); err != nil {
				return nil, err
			}
			e := eventFor(a.ID, action)
			return &e, nil
		}
	}
	ids := func(agents []domain.Agent) []string {
		out := []string{}
		for _, a := range agents {
			out = append(out, a.ID)
		}
		return out
	}

	t.Run("offices are the seeded three, by name", func(t *testing.T) {
		s, _ := newStore(t)
		got, err := s.Offices(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, SeededOffices) {
			t.Errorf("offices = %+v", got)
		}
	})

	t.Run("create, get and find round-trip, with the event", func(t *testing.T) {
		s, events := newStore(t)
		a := newAgent("riley@brokerflow.example", "TX-1", time.Now())
		create(t, s, a)
		got, err := s.GetAgent(ctx, a.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.Name != a.Name || got.Email != a.Email || got.Office != SeededOffices[0] || got.Status != domain.Onboarding ||
			!got.CreatedAt.Equal(a.CreatedAt) {
			t.Errorf("agent = %+v", got)
		}
		l := got.License
		if l.State != "TX" || l.Number != "TX-1" || domain.FormatDate(l.ExpiresOn) != "2028-06-30" || l.Status != domain.Pending ||
			l.DecidedAt != nil || l.DecidedBy != "" || l.RejectionReason != "" {
			t.Errorf("license = %+v", l)
		}
		found, err := s.FindAgentByEmail(ctx, "  RILEY@brokerflow.example ")
		if err != nil || found.ID != a.ID {
			t.Errorf("find by email = %+v, %v", found, err)
		}
		if e := events(); len(e) != 1 || e[0].Action != "agent.onboard" || e[0].ResourceID != a.ID {
			t.Errorf("events = %+v", e)
		}
	})

	t.Run("an email and a license number are registered once", func(t *testing.T) {
		s, events := newStore(t)
		create(t, s, newAgent("riley@brokerflow.example", "TX-1", time.Now()))
		sameEmail := newAgent("riley@brokerflow.example", "TX-2", time.Now())
		if err := s.CreateAgent(ctx, sameEmail, eventFor(sameEmail.ID, "agent.onboard")); !errors.Is(err, ErrEmailTaken) {
			t.Errorf("same email: err = %v", err)
		}
		sameLicense := newAgent("casey@brokerflow.example", "TX-1", time.Now())
		if err := s.CreateAgent(ctx, sameLicense, eventFor(sameLicense.ID, "agent.onboard")); !errors.Is(err, ErrLicenseTaken) {
			t.Errorf("same license: err = %v", err)
		}
		if len(events()) != 1 {
			t.Errorf("a refused onboarding recorded an event: %+v", events())
		}
	})

	t.Run("unknown agents are not found", func(t *testing.T) {
		s, _ := newStore(t)
		if _, err := s.GetAgent(ctx, uuid.NewString()); !errors.Is(err, ErrNotFound) {
			t.Errorf("unknown id: %v", err)
		}
		if _, err := s.GetAgent(ctx, "not-a-uuid"); !errors.Is(err, ErrNotFound) {
			t.Errorf("malformed id: %v", err)
		}
		if _, err := s.FindAgentByEmail(ctx, "nobody@brokerflow.example"); !errors.Is(err, ErrNotFound) {
			t.Errorf("unknown email: %v", err)
		}
		_, err := s.UpdateAgent(ctx, uuid.NewString(), change("license.verify", func(*domain.Agent) error { return nil }))
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("update unknown: %v", err)
		}
	})

	t.Run("list filters by status and text, newest first, in pages", func(t *testing.T) {
		s, _ := newStore(t)
		base := time.Now().Add(-time.Hour)
		a1 := newAgent("a1@brokerflow.example", "TX-11", base)
		a2 := newAgent("a2@brokerflow.example", "TX-12", base.Add(time.Minute))
		a3 := newAgent("a3@brokerflow.example", "TX-13", base.Add(2*time.Minute))
		for _, a := range []domain.Agent{a1, a2, a3} {
			create(t, s, a)
		}
		if _, err := s.UpdateAgent(ctx, a2.ID, change("license.verify", func(a *domain.Agent) error {
			return domain.Verify(a, "u-broker", time.Now())
		})); err != nil {
			t.Fatal(err)
		}
		page1, total, err := s.ListAgents(ctx, Filter{}, 1, 2)
		if err != nil || total != 3 || !slices.Equal(ids(page1), []string{a3.ID, a2.ID}) {
			t.Errorf("page 1 = %v total %d err %v", ids(page1), total, err)
		}
		page2, _, _ := s.ListAgents(ctx, Filter{}, 2, 2)
		if !slices.Equal(ids(page2), []string{a1.ID}) {
			t.Errorf("page 2 = %v", ids(page2))
		}
		active, total, _ := s.ListAgents(ctx, Filter{Status: domain.Active}, 1, 10)
		if total != 1 || !slices.Equal(ids(active), []string{a2.ID}) {
			t.Errorf("active = %v", ids(active))
		}
		byText, _, _ := s.ListAgents(ctx, Filter{Query: "A1@BROKER"}, 1, 10)
		if !slices.Equal(ids(byText), []string{a1.ID}) {
			t.Errorf("by text = %v", ids(byText))
		}
	})

	t.Run("an update saves the change and its event together", func(t *testing.T) {
		s, events := newStore(t)
		a := newAgent("riley@brokerflow.example", "TX-1", time.Now())
		create(t, s, a)
		updated, err := s.UpdateAgent(ctx, a.ID, change("license.reject", func(a *domain.Agent) error {
			return domain.Reject(a, "u-broker", "Number does not match", time.Now())
		}))
		if err != nil || updated.License.Status != domain.Rejected {
			t.Fatalf("update = %+v, %v", updated, err)
		}
		got, _ := s.GetAgent(ctx, a.ID)
		if got.License.Status != domain.Rejected || got.License.DecidedBy != "u-broker" || got.License.DecidedAt == nil ||
			got.License.RejectionReason != "Number does not match" {
			t.Errorf("license = %+v", got.License)
		}
		if e := events(); len(e) != 2 || e[1].Action != "license.reject" {
			t.Errorf("events = %+v", e)
		}
	})

	t.Run("an update that fails or changes nothing saves nothing", func(t *testing.T) {
		s, events := newStore(t)
		a := newAgent("riley@brokerflow.example", "TX-1", time.Now())
		create(t, s, a)
		boom := errors.New("boom")
		if _, err := s.UpdateAgent(ctx, a.ID, func(a *domain.Agent) (*audit.Event, error) {
			a.Status = domain.Active
			return nil, boom
		}); !errors.Is(err, boom) {
			t.Errorf("err = %v", err)
		}
		if _, err := s.UpdateAgent(ctx, a.ID, func(a *domain.Agent) (*audit.Event, error) {
			a.Status = domain.Active
			return nil, nil
		}); err != nil {
			t.Fatal(err)
		}
		got, _ := s.GetAgent(ctx, a.ID)
		if got.Status != domain.Onboarding || len(events()) != 1 {
			t.Errorf("status = %s, events = %d", got.Status, len(events()))
		}
	})

	t.Run("correcting to a registered license is refused", func(t *testing.T) {
		s, _ := newStore(t)
		a := newAgent("a@brokerflow.example", "TX-21", time.Now())
		b := newAgent("b@brokerflow.example", "TX-22", time.Now())
		create(t, s, a)
		create(t, s, b)
		if _, err := s.UpdateAgent(ctx, b.ID, change("license.reject", func(b *domain.Agent) error {
			return domain.Reject(b, "u-broker", "wrong", time.Now())
		})); err != nil {
			t.Fatal(err)
		}
		_, err := s.UpdateAgent(ctx, b.ID, change("license.update", func(b *domain.Agent) error {
			return domain.Correct(b, domain.License{State: "TX", Number: "TX-21", ExpiresOn: expires})
		}))
		if !errors.Is(err, ErrLicenseTaken) {
			t.Errorf("err = %v", err)
		}
		got, _ := s.GetAgent(ctx, b.ID)
		if got.License.Number != "TX-22" || got.License.Status != domain.Rejected {
			t.Errorf("license = %+v", got.License)
		}
	})
}
```

Create `services/backoffice-go/internal/store/memory_test.go`:

```go
package store

import (
	"testing"

	"brokerflow/platform/observability/audit"
)

func TestMemoryStore(t *testing.T) {
	runStoreContract(t, func(*testing.T) (Store, func() []audit.Event) {
		m := NewMemory()
		return m, m.AuditEvents
	})
}
```

Create `services/backoffice-go/internal/store/postgres_test.go`:

```go
package store

import (
	"context"
	"fmt"
	"testing"
	"time"

	"brokerflow/backoffice-go/migrations"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/platform/observability/testsupport"
)

// TestPostgresStore runs the store contract against Postgres 16 in a Testcontainers container.
// Each subtest migrates a throwaway schema in the same container.
func TestPostgresStore(t *testing.T) {
	base := testsupport.PostgresURL(t)
	ctx := context.Background()
	runStoreContract(t, func(t *testing.T) (Store, func() []audit.Event) {
		url := testsupport.NewSchema(t, base, fmt.Sprintf("backoffice_test_%d", time.Now().UnixNano()))
		if err := observability.Migrate(ctx, url, migrations.FS); err != nil {
			t.Fatal(err)
		}
		pool, err := observability.OpenDB(ctx, url)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		// Reads the outbox through the kit without removing anything, which also proves the migration
		// matches audit.OutboxSchema.
		events := func() []audit.Event {
			var got []audit.Event
			if _, err := (audit.PostgresOutbox{Pool: pool}).Claim(ctx, 1000, func(e []audit.Event) (audit.Result, error) {
				got = e
				return audit.Result{}, nil
			}); err != nil {
				t.Fatal(err)
			}
			return got
		}
		return NewPostgres(pool), events
	})
}
```

- [ ] **Step 4: Run them to make sure they fail**

Run: `source "…/env.sh" && cd services/backoffice-go && go test ./internal/store/`
Expected: FAIL, `undefined: Store` (and more).

- [ ] **Step 5: Write the port**

Create `services/backoffice-go/internal/store/store.go`:

```go
// Package store persists agents, their licenses and the offices they join. Postgres is used in production;
// Memory backs fast tests. Both pass the same contract (contract_test.go).
package store

import (
	"context"
	"errors"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/platform/observability/audit"
)

var (
	ErrNotFound     = errors.New("agent not found")
	ErrEmailTaken   = errors.New("an agent with this email is already onboarded")
	ErrLicenseTaken = errors.New("this license is already registered")
)

// SeededOffices are the offices migration 00003 creates, in name order.
var SeededOffices = []domain.Office{
	{ID: "00000000-0000-4000-8000-000000000001", Name: "Downtown", Region: "Central"},
	{ID: "00000000-0000-4000-8000-000000000002", Name: "Uptown", Region: "North"},
	{ID: "00000000-0000-4000-8000-000000000003", Name: "Waterfront", Region: "South"},
}

// Filter narrows ListAgents. Zero values mean "any"; Query matches the name or email.
type Filter struct {
	Status domain.AgentStatus
	Query  string
}

// Store is the persistence port of backoffice-go.
type Store interface {
	// Offices lists the offices by name.
	Offices(ctx context.Context) ([]domain.Office, error)
	// CreateAgent inserts the agent, its license and event in one database transaction. When the email or the
	// license (state and number) is already registered it returns ErrEmailTaken or ErrLicenseTaken and saves nothing.
	CreateAgent(ctx context.Context, a domain.Agent, event audit.Event) error
	GetAgent(ctx context.Context, id string) (domain.Agent, error)
	// FindAgentByEmail matches the email trimmed and case-insensitively.
	FindAgentByEmail(ctx context.Context, email string) (domain.Agent, error)
	// ListAgents returns one page (1-based), newest first, and the total number of matches.
	ListAgents(ctx context.Context, f Filter, page, size int) ([]domain.Agent, int, error)
	// UpdateAgent loads the agent and lets fn change it. fn returns the change's audit event, or nil when nothing
	// changed; the change and its event are saved in one database transaction. A corrected license that another
	// agent holds returns ErrLicenseTaken and saves nothing.
	UpdateAgent(ctx context.Context, id string, fn func(*domain.Agent) (*audit.Event, error)) (domain.Agent, error)
}
```

- [ ] **Step 6: Write the memory store**

Create `services/backoffice-go/internal/store/memory.go`:

```go
package store

import (
	"context"
	"slices"
	"strings"
	"sync"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/platform/observability/audit"
)

// Memory is an in-process Store for tests.
type Memory struct {
	mu     sync.Mutex
	agents map[string]domain.Agent
	order  []string
	events []audit.Event
}

func NewMemory() *Memory {
	return &Memory{agents: map[string]domain.Agent{}}
}

func (m *Memory) Offices(context.Context) ([]domain.Office, error) {
	return slices.Clone(SeededOffices), nil
}

func (m *Memory) CreateAgent(_ context.Context, a domain.Agent, event audit.Event) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.taken(a, ""); err != nil {
		return err
	}
	m.agents[a.ID] = a
	m.order = append(m.order, a.ID)
	m.events = append(m.events, event)
	return nil
}

func (m *Memory) GetAgent(_ context.Context, id string) (domain.Agent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.agents[id]
	if !ok {
		return domain.Agent{}, ErrNotFound
	}
	return a, nil
}

func (m *Memory) FindAgentByEmail(_ context.Context, email string) (domain.Agent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	want := strings.ToLower(strings.TrimSpace(email))
	for _, a := range m.agents {
		if a.Email == want {
			return a, nil
		}
	}
	return domain.Agent{}, ErrNotFound
}

func (m *Memory) ListAgents(_ context.Context, f Filter, page, size int) ([]domain.Agent, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []domain.Agent
	for i := len(m.order) - 1; i >= 0; i-- {
		if a := m.agents[m.order[i]]; matches(a, f) {
			matched = append(matched, a)
		}
	}
	start := min((page-1)*size, len(matched))
	end := min(start+size, len(matched))
	return matched[start:end], len(matched), nil
}

func (m *Memory) UpdateAgent(_ context.Context, id string, fn func(*domain.Agent) (*audit.Event, error)) (domain.Agent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.agents[id]
	if !ok {
		return domain.Agent{}, ErrNotFound
	}
	event, err := fn(&a)
	if err != nil {
		return domain.Agent{}, err
	}
	if event == nil {
		return a, nil
	}
	if err := m.taken(a, id); err != nil {
		return domain.Agent{}, err
	}
	m.agents[id] = a
	m.events = append(m.events, *event)
	return a, nil
}

// AuditEvents returns the audit events recorded so far (tests).
func (m *Memory) AuditEvents() []audit.Event {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.events)
}

// taken reports which unique value of a another agent (any but except) already holds.
func (m *Memory) taken(a domain.Agent, except string) error {
	for id, other := range m.agents {
		switch {
		case id == except:
		case other.Email == a.Email:
			return ErrEmailTaken
		case other.License.State == a.License.State && other.License.Number == a.License.Number:
			return ErrLicenseTaken
		}
	}
	return nil
}

func matches(a domain.Agent, f Filter) bool {
	if f.Status != "" && a.Status != f.Status {
		return false
	}
	q := strings.ToLower(strings.TrimSpace(f.Query))
	return q == "" || strings.Contains(strings.ToLower(a.Name), q) || strings.Contains(a.Email, q)
}
```

- [ ] **Step 7: Write the Postgres store**

Create `services/backoffice-go/internal/store/postgres.go`:

```go
package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/platform/observability/audit"
)

// Postgres stores agents in the service's own schema (selected by the role's search_path).
type Postgres struct {
	pool *pgxpool.Pool
}

func NewPostgres(pool *pgxpool.Pool) *Postgres { return &Postgres{pool: pool} }

const uniqueViolation = "23505"

const selectAgents = `SELECT a.id::text, a.full_name, a.email, o.id::text, o.name, o.region, a.status, a.created_at,
	l.state, l.number, l.expires_on, l.verification, coalesce(l.decided_by, ''), l.decided_at, coalesce(l.rejection_reason, '')
	FROM agents a JOIN offices o ON o.id = a.office_id JOIN licenses l ON l.agent_id = a.id`

func (p *Postgres) Offices(ctx context.Context) ([]domain.Office, error) {
	rows, err := p.pool.Query(ctx, `SELECT id::text, name, region FROM offices ORDER BY name`)
	if err != nil {
		return nil, fmt.Errorf("list offices: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Office, error) {
		var o domain.Office
		err := row.Scan(&o.ID, &o.Name, &o.Region)
		return o, err
	})
}

func (p *Postgres) CreateAgent(ctx context.Context, a domain.Agent, event audit.Event) error {
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO agents (id, email, full_name, office_id, status, created_at)
			VALUES ($1, $2, $3, $4, $5, $6)`, a.ID, a.Email, a.Name, a.Office.ID, string(a.Status), a.CreatedAt); err != nil {
			return err
		}
		l := a.License
		if _, err := tx.Exec(ctx, `INSERT INTO licenses (id, agent_id, state, number, expires_on, verification)
			VALUES ($1, $2, $3, $4, $5, $6)`, uuid.NewString(), a.ID, l.State, l.Number, l.ExpiresOn, string(l.Status)); err != nil {
			return err
		}
		return audit.Record(ctx, tx, event)
	})
	return writeError(err, "insert agent")
}

func (p *Postgres) GetAgent(ctx context.Context, id string) (domain.Agent, error) {
	if uuid.Validate(id) != nil {
		return domain.Agent{}, ErrNotFound
	}
	return scanOne(p.pool.QueryRow(ctx, selectAgents+` WHERE a.id = $1`, id))
}

func (p *Postgres) FindAgentByEmail(ctx context.Context, email string) (domain.Agent, error) {
	return scanOne(p.pool.QueryRow(ctx, selectAgents+` WHERE a.email = lower(trim($1))`, email))
}

func (p *Postgres) ListAgents(ctx context.Context, f Filter, page, size int) ([]domain.Agent, int, error) {
	args := []any{}
	where := []string{"TRUE"}
	if f.Status != "" {
		args = append(args, string(f.Status))
		where = append(where, fmt.Sprintf("a.status = $%d", len(args)))
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		args = append(args, "%"+q+"%")
		where = append(where, fmt.Sprintf("(a.full_name ILIKE $%d OR a.email ILIKE $%d)", len(args), len(args)))
	}
	cond := strings.Join(where, " AND ")

	var total int
	if err := p.pool.QueryRow(ctx, "SELECT count(*) FROM agents a WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count agents: %w", err)
	}
	args = append(args, size, (page-1)*size)
	rows, err := p.pool.Query(ctx, fmt.Sprintf("%s WHERE %s ORDER BY a.created_at DESC, a.id LIMIT $%d OFFSET $%d",
		selectAgents, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list agents: %w", err)
	}
	agents, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Agent, error) { return scanAgent(row) })
	return agents, total, err
}

func (p *Postgres) UpdateAgent(ctx context.Context, id string, fn func(*domain.Agent) (*audit.Event, error)) (domain.Agent, error) {
	if uuid.Validate(id) != nil {
		return domain.Agent{}, ErrNotFound
	}
	var result domain.Agent
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		a, err := scanOne(tx.QueryRow(ctx, selectAgents+` WHERE a.id = $1 FOR UPDATE OF a, l`, id))
		if err != nil {
			return err
		}
		event, err := fn(&a)
		if err != nil {
			return err
		}
		result = a
		if event == nil {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE agents SET status = $2 WHERE id = $1`, a.ID, string(a.Status)); err != nil {
			return err
		}
		l := a.License
		if _, err := tx.Exec(ctx, `UPDATE licenses SET state = $2, number = $3, expires_on = $4, verification = $5,
			decided_by = NULLIF($6, ''), decided_at = $7, rejection_reason = NULLIF($8, '') WHERE agent_id = $1`,
			a.ID, l.State, l.Number, l.ExpiresOn, string(l.Status), l.DecidedBy, l.DecidedAt, l.RejectionReason); err != nil {
			return err
		}
		return audit.Record(ctx, tx, *event)
	})
	if err != nil {
		return domain.Agent{}, writeError(err, "update agent")
	}
	return result, nil
}

// row is a pgx.Row or a pgx.CollectableRow.
type row interface {
	Scan(dest ...any) error
}

func scanAgent(r row) (domain.Agent, error) {
	var a domain.Agent
	var status, verification string
	err := r.Scan(&a.ID, &a.Name, &a.Email, &a.Office.ID, &a.Office.Name, &a.Office.Region, &status, &a.CreatedAt,
		&a.License.State, &a.License.Number, &a.License.ExpiresOn, &verification, &a.License.DecidedBy,
		&a.License.DecidedAt, &a.License.RejectionReason)
	a.Status, a.License.Status = domain.AgentStatus(status), domain.LicenseStatus(verification)
	return a, err
}

func scanOne(r pgx.Row) (domain.Agent, error) {
	a, err := scanAgent(r)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Agent{}, ErrNotFound
	}
	if err != nil {
		return domain.Agent{}, fmt.Errorf("get agent: %w", err)
	}
	return a, nil
}

// writeError names the unique value a failed write collided with. Errors the store or fn chose
// (ErrNotFound, the domain's errors) pass through unchanged.
func writeError(err error, op string) error {
	var pgErr *pgconn.PgError
	switch {
	case err == nil:
		return nil
	case !errors.As(err, &pgErr):
		return err
	case pgErr.Code == uniqueViolation && pgErr.ConstraintName == "agents_email_key":
		return ErrEmailTaken
	case pgErr.Code == uniqueViolation && pgErr.ConstraintName == "licenses_state_number_key":
		return ErrLicenseTaken
	}
	return fmt.Errorf("%s: %w", op, err)
}
```

- [ ] **Step 8: Make uuid a direct dependency and run the store tests**

Run: `source "…/env.sh" && cd services/backoffice-go && go mod tidy && go test -cover ./internal/store/ ./migrations/`
Expected: PASS for both `TestMemoryStore` and `TestPostgresStore`. `go.mod` now lists `github.com/google/uuid` without `// indirect`.

- [ ] **Step 9: Exclude the Postgres file from the gate when containers are skipped, and run everything**

In `services/backoffice-go/package.json`, change the `test` script to:

```json
"test": "go test -coverprofile=coverage.out ./... && node ../../tools/go-coverage-gate.mjs coverage.out 80 --critical internal/domain=90 --integration postgres.go"
```

Run: `source "…/env.sh" && npm test -w @brokerflow/backoffice-go && npm run lint -w @brokerflow/backoffice-go`
Expected: PASS, and lint reports nothing.

- [ ] **Step 10: Commit**

```bash
git add services/backoffice-go/migrations services/backoffice-go/internal/store services/backoffice-go/package.json \
  services/backoffice-go/go.mod services/backoffice-go/go.sum
git commit -m "feat(backoffice-go): store agents and licenses, with an audit outbox

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: backoffice-go — the BackofficeService operations

**Files:**
- Modify: `contracts/thrift/backoffice.thrift`; regenerate `contracts/{go,node,python,json}`
- Create: `services/backoffice-go/internal/handler/mapping.go`, `convert.go`
- Modify: `services/backoffice-go/internal/handler/handler.go`, `handler_test.go`
- Modify: `services/backoffice-go/cmd/backoffice-go/main.go`
- Modify: `compose.yaml` (backoffice-go environment)

**Interfaces:**
- Consumes: `domain` (Task 2) and `store` (Task 3). From the Go kit: `audit.New`, `audit.NewRelay`, `audit.PostgresOutbox`, `audit.ThriftSender` and `observability.NewThriftCaller`.
- Produces (Go, `brokerflow/contracts/gen/backoffice`):
  - **Structs:** `Office{ID, Name, Region}`, `LicenseInput{State, Number string; ExpiresOn common.ISODate}` and `License{State, Number string; ExpiresOn common.ISODate; Status LicenseStatus; DecidedBy, DecidedAt, RejectionReason *string}`.
  - **More structs:** `Agent{ID, Name, Email string; Office *Office; Status AgentStatus; License *License; CreatedAt string; MayList bool}`, `OnboardAgentRequest{Name, Email, OfficeId string; License *LicenseInput}`, `AgentFilter{Status *AgentStatus; Query *string}` and `AgentPage{Items []*Agent; Page *common.PageInfo}`.
  - **Enums:** `AgentStatus_ONBOARDING|ACTIVE` and `LicenseStatus_PENDING|VERIFIED|REJECTED`.
  - **Service:** the `BackofficeService` methods below, plus `NewBackofficeServiceClientFactory` and `NewBackofficeServiceProcessor`.
- Produces (handler): `handler.New(s store.Store, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler`.
- Produces (Node, `@brokerflow/contracts`): `backoffice.Office`, `backoffice.LicenseInput`, `backoffice.License`, `backoffice.Agent`, `backoffice.OnboardAgentRequest`, `backoffice.AgentFilter`, `backoffice.AgentPage`, `backoffice.AgentStatus`, `backoffice.LicenseStatus`, and `BackofficeService.Client` with the same method names in camelCase.

- [ ] **Step 1: Write the IDL**

Replace `contracts/thrift/backoffice.thrift` with:

```thrift
// Agent & Office Operations (Go): agent onboarding, license tracking, office setup, operational reports.
// Owned records: Agent, License, Office (Team comes later).
// Phase 2, slice 2: onboarding agents and deciding their licenses (demo steps 1-2).

include "common.thrift"

namespace go backoffice
namespace py brokerflow_contracts.backoffice

enum AgentStatus {
  ONBOARDING = 1
  ACTIVE = 2
}

enum LicenseStatus {
  PENDING = 1
  VERIFIED = 2
  REJECTED = 3
}

struct Office {
  1: required string id
  2: required string name
  3: required string region
}

struct LicenseInput {
  1: required string state              // two letters, e.g. "TX"
  2: required string number
  3: required common.ISODate expiresOn
}

struct License {
  1: required string state
  2: required string number
  3: required common.ISODate expiresOn
  4: required LicenseStatus status
  5: optional string decidedBy         // the deciding user's id
  6: optional string decidedAt         // RFC 3339
  7: optional string rejectionReason
}

struct Agent {
  1: required string id
  2: required string name
  3: required string email             // lower-case; links the agent to the sign-in with the same email
  4: required Office office
  5: required AgentStatus status
  6: required License license
  7: required string createdAt         // RFC 3339
  /** Active, verified and unexpired today: the agent's listings can be published. */
  8: required bool mayList
}

struct OnboardAgentRequest {
  1: required string name
  2: required string email
  3: required string officeId
  4: required LicenseInput license
}

struct AgentFilter {
  1: optional AgentStatus status
  2: optional string query             // matches the name or email
}

struct AgentPage {
  1: required list<Agent> items
  2: required common.PageInfo page
}

service BackofficeService extends common.HealthService {
  /** By name. */
  list<Office> listOffices(1: common.RequestContext rc)

  /** A new agent starts Onboarding with a Pending license. A taken email or license number is a field error. */
  Agent onboardAgent(1: common.RequestContext rc, 2: OnboardAgentRequest req)
    throws (1: common.ValidationError invalid, 2: common.Conflict conflict)

  /** Newest first. */
  AgentPage listAgents(1: common.RequestContext rc, 2: AgentFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)

  Agent getAgent(1: common.RequestContext rc, 2: string agentId) throws (1: common.NotFound notFound)

  /** Trimmed and case-insensitive. property-go reads the listing agent with it. */
  Agent findAgentByEmail(1: common.RequestContext rc, 2: string email) throws (1: common.NotFound notFound)

  /** Pending -> Verified; the agent becomes Active. */
  Agent verifyLicense(1: common.RequestContext rc, 2: string agentId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /** Pending -> Rejected, with a reason of 1-500 characters. */
  Agent rejectLicense(1: common.RequestContext rc, 2: string agentId, 3: string reason)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)

  /** Rejected -> Pending, with the corrected license. */
  Agent updateLicense(1: common.RequestContext rc, 2: string agentId, 3: LicenseInput license)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)
}
```

Run: `source "…/env.sh" && npm run codegen && npm run test:contract:static`
Expected: PASS. `cd services/backoffice-go && go build ./...` now fails: `*Handler does not implement backoffice.BackofficeService (missing method FindAgentByEmail)`.

- [ ] **Step 2: Write the failing handler tests**

Replace `services/backoffice-go/internal/handler/handler_test.go` with:

```go
package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/backoffice-go/internal/store"
	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

// A fixed "today": the test licenses expire in 2028.
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

// newClient serves the handler over real HTTP and returns a generated Thrift client (contract round-trip).
func newClient(t *testing.T) (*backoffice.BackofficeServiceClient, *store.Memory) {
	t.Helper()
	mem := store.NewMemory()
	opts := &observability.Options{Name: "backoffice-go", Version: "test"}
	opts.Processor = backoffice.NewBackofficeServiceProcessor(New(mem, opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return backoffice.NewBackofficeServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil)), mem
}

func caller(userID, role string) *common.RequestContext {
	return &common.RequestContext{RequestId: "req-" + userID, UserId: userID, Role: role}
}

var (
	officeManager = caller("u-office", "office_manager")
	broker        = caller("u-broker", "managing_broker")
)

func onboardRequest(email, number string) *backoffice.OnboardAgentRequest {
	return &backoffice.OnboardAgentRequest{
		Name: "Riley Agent", Email: email, OfficeId: store.SeededOffices[0].ID,
		License: &backoffice.LicenseInput{State: "TX", Number: number, ExpiresOn: "2028-06-30"},
	}
}

// fieldErrors returns a ValidationError's field messages by field.
func fieldErrors(err error) map[string]string {
	out := map[string]string{}
	var invalid *common.ValidationError
	if errors.As(err, &invalid) {
		for _, f := range invalid.Fields {
			out[f.Field] = f.Message
		}
	}
	return out
}

func conflictMessage(err error) string {
	var conflict *common.Conflict
	if errors.As(err, &conflict) {
		return conflict.Message
	}
	return ""
}

func isNotFound(err error) bool {
	var notFound *common.NotFound
	return errors.As(err, &notFound)
}

func onboard(t *testing.T, c *backoffice.BackofficeServiceClient, email, number string) *backoffice.Agent {
	t.Helper()
	a, err := c.OnboardAgent(context.Background(), officeManager, onboardRequest(email, number))
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func TestHealth(t *testing.T) {
	c, _ := newClient(t)
	got, err := c.Health(context.Background())
	if err != nil || got.Service != "backoffice-go" || got.State != common.HealthState_OK {
		t.Fatalf("health = %+v, %v", got, err)
	}
}

func TestListOffices(t *testing.T) {
	c, _ := newClient(t)
	got, err := c.ListOffices(context.Background(), officeManager)
	if err != nil || len(got) != 3 || got[0].Name != "Downtown" || got[0].ID != store.SeededOffices[0].ID {
		t.Fatalf("offices = %+v, %v", got, err)
	}
}

func TestOnboardAgent(t *testing.T) {
	c, mem := newClient(t)
	got := onboard(t, c, " Agent@BrokerFlow.example ", "TX-1")
	if got.Email != "agent@brokerflow.example" || got.Status != backoffice.AgentStatus_ONBOARDING || got.MayList ||
		got.Office.Name != "Downtown" || got.CreatedAt == "" {
		t.Errorf("agent = %+v", got)
	}
	if got.License.Status != backoffice.LicenseStatus_PENDING || got.License.ExpiresOn != "2028-06-30" || got.License.DecidedAt != nil {
		t.Errorf("license = %+v", got.License)
	}
	events := mem.AuditEvents()
	if len(events) != 1 {
		t.Fatalf("events = %+v", events)
	}
	e := events[0]
	if e.Action != "agent.onboard" || e.ResourceType != "agent" || e.ResourceID != got.ID || e.ActorID != "u-office" ||
		e.Details["email"] != "agent@brokerflow.example" || e.Details["office"] != "Downtown" || e.Details["licenseState"] != "TX" {
		t.Errorf("event = %+v", e)
	}
}

func TestOnboardAgent_FieldErrors(t *testing.T) {
	c, _ := newClient(t)
	ctx := context.Background()
	bad := &backoffice.OnboardAgentRequest{Name: "", Email: "riley", OfficeId: "nope",
		License: &backoffice.LicenseInput{State: "Texas", Number: "", ExpiresOn: "2026-01-01"}}
	_, err := c.OnboardAgent(ctx, officeManager, bad)
	got := fieldErrors(err)
	for _, field := range []string{"name", "email", "officeId", "license.state", "license.number", "license.expiresOn"} {
		if got[field] == "" {
			t.Errorf("no error for %s in %v", field, got)
		}
	}

	onboard(t, c, "riley@brokerflow.example", "TX-1")
	_, err = c.OnboardAgent(ctx, officeManager, onboardRequest("RILEY@brokerflow.example", "TX-2"))
	if fieldErrors(err)["email"] != "An agent with this email is already onboarded." {
		t.Errorf("same email: %v", err)
	}
	_, err = c.OnboardAgent(ctx, officeManager, onboardRequest("casey@brokerflow.example", "TX-1"))
	if fieldErrors(err)["license.number"] != "This license number is already registered in this state." {
		t.Errorf("same license: %v", err)
	}
}

func TestVerifyLicense(t *testing.T) {
	c, mem := newClient(t)
	ctx := context.Background()
	a := onboard(t, c, "riley@brokerflow.example", "TX-1")
	got, err := c.VerifyLicense(ctx, broker, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != backoffice.AgentStatus_ACTIVE || got.License.Status != backoffice.LicenseStatus_VERIFIED || !got.MayList ||
		got.License.GetDecidedBy() != "u-broker" || got.License.GetDecidedAt() == "" {
		t.Errorf("after verify: %+v / %+v", got, got.License)
	}
	if _, err := c.VerifyLicense(ctx, broker, a.ID); conflictMessage(err) != "Only a pending license can be verified or rejected." {
		t.Errorf("verifying twice: %v", err)
	}
	for _, id := range []string{"00000000-0000-4000-8000-00000000abcd", "not-a-uuid"} {
		if _, err := c.VerifyLicense(ctx, broker, id); !isNotFound(err) {
			t.Errorf("verify %s: %v", id, err)
		}
	}
	events := mem.AuditEvents()
	if last := events[len(events)-1]; last.Action != "license.verify" || last.ActorID != "u-broker" || last.Details["licenseNumber"] != "TX-1" {
		t.Errorf("event = %+v", last)
	}
}

func TestRejectAndCorrect(t *testing.T) {
	c, mem := newClient(t)
	ctx := context.Background()
	a := onboard(t, c, "riley@brokerflow.example", "TX-1")
	corrected := &backoffice.LicenseInput{State: "tx", Number: "TX-2", ExpiresOn: "2028-06-30"}
	if _, err := c.UpdateLicense(ctx, officeManager, a.ID, corrected); conflictMessage(err) != "Only a rejected license can be corrected." {
		t.Errorf("correcting a pending license: %v", err)
	}
	if _, err := c.RejectLicense(ctx, broker, a.ID, " "); fieldErrors(err)["reason"] != "Give a reason." {
		t.Errorf("blank reason: %v", err)
	}
	got, err := c.RejectLicense(ctx, broker, a.ID, "Number does not match the state register")
	if err != nil || got.License.Status != backoffice.LicenseStatus_REJECTED ||
		got.License.GetRejectionReason() != "Number does not match the state register" || got.Status != backoffice.AgentStatus_ONBOARDING {
		t.Fatalf("after reject: %+v, %v", got, err)
	}
	if _, err := c.UpdateLicense(ctx, officeManager, a.ID, &backoffice.LicenseInput{State: "T", Number: "TX-2", ExpiresOn: "2028-06-30"}); fieldErrors(err)["state"] == "" {
		t.Errorf("bad corrected license: %v", err)
	}
	got, err = c.UpdateLicense(ctx, officeManager, a.ID, corrected)
	if err != nil || got.License.Status != backoffice.LicenseStatus_PENDING || got.License.Number != "TX-2" ||
		got.License.State != "TX" || got.License.RejectionReason != nil {
		t.Fatalf("after correct: %+v, %v", got, err)
	}
	actions := []string{}
	for _, e := range mem.AuditEvents() {
		actions = append(actions, e.Action)
	}
	if len(actions) != 3 || actions[1] != "license.reject" || actions[2] != "license.update" {
		t.Errorf("actions = %v", actions)
	}
}

func TestListAndFindAgents(t *testing.T) {
	c, _ := newClient(t)
	ctx := context.Background()
	onboard(t, c, "a@brokerflow.example", "TX-1")
	b := onboard(t, c, "b@brokerflow.example", "TX-2")
	onboard(t, c, "c@brokerflow.example", "TX-3")
	if _, err := c.VerifyLicense(ctx, broker, b.ID); err != nil {
		t.Fatal(err)
	}

	all, err := c.ListAgents(ctx, officeManager, nil, nil)
	if err != nil || all.Page.Total != 3 || len(all.Items) != 3 || all.Items[0].Email != "c@brokerflow.example" {
		t.Fatalf("all = %+v, %v", all, err)
	}
	active := backoffice.AgentStatus_ACTIVE
	got, _ := c.ListAgents(ctx, officeManager, &backoffice.AgentFilter{Status: &active}, nil)
	if got.Page.Total != 1 || got.Items[0].ID != b.ID {
		t.Errorf("active = %+v", got)
	}
	query := "B@BROKER"
	got, _ = c.ListAgents(ctx, officeManager, &backoffice.AgentFilter{Query: &query}, nil)
	if got.Page.Total != 1 || got.Items[0].ID != b.ID {
		t.Errorf("by text = %+v", got)
	}
	unknown := backoffice.AgentStatus(9)
	got, _ = c.ListAgents(ctx, officeManager, &backoffice.AgentFilter{Status: &unknown}, nil)
	if got.Page.Total != 0 || len(got.Items) != 0 {
		t.Errorf("unknown status = %+v", got)
	}
	got, _ = c.ListAgents(ctx, officeManager, nil, &common.PageRequest{Page: 2, PageSize: 2})
	if len(got.Items) != 1 || got.Page.Page != 2 || got.Page.PageSize != 2 {
		t.Errorf("page 2 = %+v", got)
	}

	found, err := c.FindAgentByEmail(ctx, officeManager, " B@brokerflow.example ")
	if err != nil || found.ID != b.ID {
		t.Errorf("find = %+v, %v", found, err)
	}
	if _, err := c.FindAgentByEmail(ctx, officeManager, "nobody@brokerflow.example"); !isNotFound(err) {
		t.Errorf("find unknown: %v", err)
	}
	if one, err := c.GetAgent(ctx, officeManager, b.ID); err != nil || one.Email != "b@brokerflow.example" {
		t.Errorf("get = %+v, %v", one, err)
	}
	if _, err := c.GetAgent(ctx, officeManager, "not-a-uuid"); !isNotFound(err) {
		t.Errorf("get malformed: %v", err)
	}
}
```

Run: `source "…/env.sh" && cd services/backoffice-go && go test ./internal/handler/`
Expected: FAIL to compile, because `New` takes one argument and the methods are missing.

- [ ] **Step 3: Write the conversions**

Create `services/backoffice-go/internal/handler/convert.go`:

```go
package handler

import (
	"math"

	"brokerflow/contracts/gen/common"
)

const maxPageSize = 100

// pageOf reads a page request: the page from 1, the size from 1 to 100 (default 20).
func pageOf(page *common.PageRequest) (int, int) {
	p, size := 1, 20
	if page != nil {
		p, size = int(page.Page), int(page.PageSize)
	}
	return max(p, 1), min(max(size, 1), maxPageSize)
}

// count32 converts a count to Thrift's i32, saturating instead of wrapping.
func count32(n int) int32 {
	if n < 0 {
		return 0
	}
	if n > math.MaxInt32 {
		return math.MaxInt32
	}
	return int32(n)
}

func ptr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
```

Create `services/backoffice-go/internal/handler/mapping.go`:

```go
package handler

import (
	"time"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
)

var agentStatuses = map[domain.AgentStatus]backoffice.AgentStatus{
	domain.Onboarding: backoffice.AgentStatus_ONBOARDING,
	domain.Active:     backoffice.AgentStatus_ACTIVE,
}

var licenseStatuses = map[domain.LicenseStatus]backoffice.LicenseStatus{
	domain.Pending:  backoffice.LicenseStatus_PENDING,
	domain.Verified: backoffice.LicenseStatus_VERIFIED,
	domain.Rejected: backoffice.LicenseStatus_REJECTED,
}

// agentStatusOf maps a filter's status; ok is false for a value this service does not know.
func agentStatusOf(s backoffice.AgentStatus) (domain.AgentStatus, bool) {
	for d, t := range agentStatuses {
		if t == s {
			return d, true
		}
	}
	return "", false
}

func toThriftOffice(o domain.Office) *backoffice.Office {
	return &backoffice.Office{ID: o.ID, Name: o.Name, Region: o.Region}
}

// toThriftAgent maps an agent; mayList is decided as of now.
func toThriftAgent(a domain.Agent, now time.Time) *backoffice.Agent {
	l := &backoffice.License{
		State:           a.License.State,
		Number:          a.License.Number,
		ExpiresOn:       common.ISODate(domain.FormatDate(a.License.ExpiresOn)),
		Status:          licenseStatuses[a.License.Status],
		DecidedBy:       ptr(a.License.DecidedBy),
		RejectionReason: ptr(a.License.RejectionReason),
	}
	if a.License.DecidedAt != nil {
		l.DecidedAt = ptr(a.License.DecidedAt.UTC().Format(time.RFC3339))
	}
	return &backoffice.Agent{
		ID:        a.ID,
		Name:      a.Name,
		Email:     a.Email,
		Office:    toThriftOffice(a.Office),
		Status:    agentStatuses[a.Status],
		License:   l,
		CreatedAt: a.CreatedAt.UTC().Format(time.RFC3339),
		MayList:   domain.MayList(a, now),
	}
}

func toLicenseInput(l *backoffice.LicenseInput) domain.LicenseInput {
	if l == nil {
		return domain.LicenseInput{}
	}
	return domain.LicenseInput{State: l.State, Number: l.Number, ExpiresOn: string(l.ExpiresOn)}
}

func toOnboardInput(req *backoffice.OnboardAgentRequest) domain.OnboardInput {
	return domain.OnboardInput{Name: req.Name, Email: req.Email, OfficeID: req.OfficeId, License: toLicenseInput(req.License)}
}

func toValidationError(message string, errs []domain.FieldError) *common.ValidationError {
	out := &common.ValidationError{Message: message}
	for _, e := range errs {
		out.Fields = append(out.Fields, &common.FieldError{Field: e.Field, Message: e.Message})
	}
	return out
}

func fieldError(field, message string) *common.ValidationError {
	return toValidationError("agent is invalid", []domain.FieldError{{Field: field, Message: message}})
}
```

- [ ] **Step 4: Write the handler**

Replace `services/backoffice-go/internal/handler/handler.go` with:

```go
// Package handler implements the generated BackofficeService Thrift interface on top of the domain and store.
package handler

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/backoffice-go/internal/store"
	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
)

// Handler serves BackofficeService.
type Handler struct {
	store store.Store
	opts  *observability.Options
	now   func() time.Time
	log   *slog.Logger
}

var _ backoffice.BackofficeService = (*Handler)(nil)

// New builds a handler. opts is read at call time so Health reflects the final Options.
func New(s store.Store, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Handler{store: s, opts: opts, now: now, log: log}
}

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return observability.Health(ctx, *h.opts), nil
}

func (h *Handler) ListOffices(ctx context.Context, _ *common.RequestContext) ([]*backoffice.Office, error) {
	offices, err := h.store.Offices(ctx)
	if err != nil {
		return nil, h.internal(ctx, "list offices", err)
	}
	out := make([]*backoffice.Office, 0, len(offices))
	for _, o := range offices {
		out = append(out, toThriftOffice(o))
	}
	return out, nil
}

func (h *Handler) OnboardAgent(ctx context.Context, rc *common.RequestContext, req *backoffice.OnboardAgentRequest) (*backoffice.Agent, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	offices, err := h.store.Offices(ctx)
	if err != nil {
		return nil, h.internal(ctx, "onboard agent", err)
	}
	now := h.now()
	a, fieldErrs := domain.ValidateOnboarding(toOnboardInput(req), offices, now)
	if len(fieldErrs) > 0 {
		return nil, toValidationError("agent is invalid", fieldErrs)
	}
	a.ID = uuid.NewString()
	a.CreatedAt = now.UTC().Truncate(time.Microsecond)
	event := h.event(ctx, rc, now, "agent.onboard", a.ID, map[string]string{
		"name": a.Name, "email": a.Email, "office": a.Office.Name, "licenseState": a.License.State,
	})
	switch err := h.store.CreateAgent(ctx, a, event); {
	case errors.Is(err, store.ErrEmailTaken):
		return nil, fieldError("email", "An agent with this email is already onboarded.")
	case errors.Is(err, store.ErrLicenseTaken):
		return nil, fieldError("license.number", "This license number is already registered in this state.")
	case err != nil:
		return nil, h.internal(ctx, "onboard agent", err)
	}
	h.log.InfoContext(ctx, "agent onboarded", slog.String("agent_id", a.ID), slog.String("request_id", requestID(rc)))
	return toThriftAgent(a, now), nil
}

func (h *Handler) ListAgents(ctx context.Context, _ *common.RequestContext, filter *backoffice.AgentFilter, page *common.PageRequest) (*backoffice.AgentPage, error) {
	p, size := pageOf(page)
	f := store.Filter{}
	if filter != nil {
		if filter.Status != nil {
			status, ok := agentStatusOf(*filter.Status)
			if !ok {
				// No agent has a status this service does not know.
				return &backoffice.AgentPage{Items: []*backoffice.Agent{}, Page: &common.PageInfo{Page: count32(p), PageSize: count32(size)}}, nil
			}
			f.Status = status
		}
		if filter.Query != nil {
			f.Query = *filter.Query
		}
	}
	agents, total, err := h.store.ListAgents(ctx, f, p, size)
	if err != nil {
		return nil, h.internal(ctx, "list agents", err)
	}
	now := h.now()
	out := &backoffice.AgentPage{
		Items: make([]*backoffice.Agent, 0, len(agents)),
		Page:  &common.PageInfo{Page: count32(p), PageSize: count32(size), Total: count32(total)},
	}
	for _, a := range agents {
		out.Items = append(out.Items, toThriftAgent(a, now))
	}
	return out, nil
}

func (h *Handler) GetAgent(ctx context.Context, _ *common.RequestContext, agentID string) (*backoffice.Agent, error) {
	return h.read(ctx, "get agent", func() (domain.Agent, error) { return h.store.GetAgent(ctx, agentID) })
}

func (h *Handler) FindAgentByEmail(ctx context.Context, _ *common.RequestContext, email string) (*backoffice.Agent, error) {
	return h.read(ctx, "find agent", func() (domain.Agent, error) { return h.store.FindAgentByEmail(ctx, email) })
}

func (h *Handler) VerifyLicense(ctx context.Context, rc *common.RequestContext, agentID string) (*backoffice.Agent, error) {
	now := h.now()
	return h.change(ctx, agentID, "verify license", func(a *domain.Agent) (*audit.Event, error) {
		if err := domain.Verify(a, userID(rc), now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "license.verify", a.ID, map[string]string{"licenseState": a.License.State, "licenseNumber": a.License.Number})
		return &e, nil
	})
}

func (h *Handler) RejectLicense(ctx context.Context, rc *common.RequestContext, agentID string, reason string) (*backoffice.Agent, error) {
	r, fieldErrs := domain.ValidateReason(reason)
	if len(fieldErrs) > 0 {
		return nil, toValidationError("reason is invalid", fieldErrs)
	}
	now := h.now()
	return h.change(ctx, agentID, "reject license", func(a *domain.Agent) (*audit.Event, error) {
		if err := domain.Reject(a, userID(rc), r, now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "license.reject", a.ID, map[string]string{"reason": r})
		return &e, nil
	})
}

func (h *Handler) UpdateLicense(ctx context.Context, rc *common.RequestContext, agentID string, license *backoffice.LicenseInput) (*backoffice.Agent, error) {
	now := h.now()
	l, fieldErrs := domain.ValidateLicense(toLicenseInput(license), now, "")
	if len(fieldErrs) > 0 {
		return nil, toValidationError("license is invalid", fieldErrs)
	}
	return h.change(ctx, agentID, "update license", func(a *domain.Agent) (*audit.Event, error) {
		if err := domain.Correct(a, l); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "license.update", a.ID, map[string]string{
			"licenseState": l.State, "licenseNumber": l.Number, "expiresOn": domain.FormatDate(l.ExpiresOn),
		})
		return &e, nil
	})
}

// read loads one agent and maps "not found".
func (h *Handler) read(ctx context.Context, op string, load func() (domain.Agent, error)) (*backoffice.Agent, error) {
	a, err := load()
	if errors.Is(err, store.ErrNotFound) {
		return nil, &common.NotFound{Message: "agent not found"}
	}
	if err != nil {
		return nil, h.internal(ctx, op, err)
	}
	return toThriftAgent(a, h.now()), nil
}

// change runs fn on the agent in the store and maps the outcome to the declared exceptions.
func (h *Handler) change(ctx context.Context, agentID, op string, fn func(*domain.Agent) (*audit.Event, error)) (*backoffice.Agent, error) {
	a, err := h.store.UpdateAgent(ctx, agentID, fn)
	switch {
	case errors.Is(err, store.ErrNotFound):
		return nil, &common.NotFound{Message: "agent " + agentID + " not found"}
	case errors.Is(err, domain.ErrNotPending):
		return nil, &common.Conflict{Message: "Only a pending license can be verified or rejected."}
	case errors.Is(err, domain.ErrNotRejected):
		return nil, &common.Conflict{Message: "Only a rejected license can be corrected."}
	case errors.Is(err, store.ErrLicenseTaken):
		return nil, toValidationError("license is invalid", []domain.FieldError{{Field: "number", Message: "This license number is already registered in this state."}})
	case err != nil:
		return nil, h.internal(ctx, op, err)
	}
	return toThriftAgent(a, h.now()), nil
}

// event describes a change to an agent for the audit trail.
func (h *Handler) event(ctx context.Context, rc *common.RequestContext, now time.Time, action, agentID string, details map[string]string) audit.Event {
	return audit.New(ctx, rc, now, audit.Event{Source: h.opts.Name, Action: action, ResourceType: "agent", ResourceID: agentID, Details: details})
}

// internal logs the cause and returns an error Thrift reports as an application exception,
// without leaking internals to the caller.
func (h *Handler) internal(ctx context.Context, op string, err error) error {
	h.log.ErrorContext(ctx, op+" failed", slog.String("error", err.Error()))
	return errors.New(op + " failed")
}

func requestID(rc *common.RequestContext) string {
	if rc == nil {
		return ""
	}
	return rc.RequestId
}

func userID(rc *common.RequestContext) string {
	if rc == nil {
		return ""
	}
	return rc.UserId
}
```

Note: `change` can answer `ValidationError` only for `updateLicense`, the one operation whose function can collide with a registered license and which declares that exception.

- [ ] **Step 5: Wire the store and the audit relay into main**

In `services/backoffice-go/cmd/backoffice-go/main.go`, add the imports `"brokerflow/backoffice-go/internal/store"` and `"brokerflow/platform/observability/audit"`. Replace the lines from `opts := &observability.Options{` to the end of `run` with:

```go
	// Audit events wait in the outbox until compliance-node has them (ADR-009), so this service
	// stays ready while compliance-node is down.
	caller := observability.NewThriftCaller(observability.EnvString("COMPLIANCE_NODE_URL", "http://compliance-node:9102/thrift"), 5*time.Second)
	relay, err := audit.NewRelay(audit.PostgresOutbox{Pool: pool}, audit.ThriftSender{Caller: caller, Source: serviceName}, log, nil)
	if err != nil {
		return err
	}
	go relay.Run(ctx)

	opts := &observability.Options{
		Name:    serviceName,
		Version: version,
		Port:    port,
		Logger:  log,
		Ready:   func(ctx context.Context) error { return pool.Ping(ctx) },
	}
	opts.Processor = backoffice.NewBackofficeServiceProcessor(handler.New(store.NewPostgres(pool), opts, time.Now, log))
	return observability.Run(ctx, *opts)
}
```

In `compose.yaml`, under `backoffice-go:` → `environment:`, add after `DATABASE_URL`:

```yaml
      COMPLIANCE_NODE_URL: http://compliance-node:9102/thrift
```

- [ ] **Step 6: Run the tests and lint**

Run: `source "…/env.sh" && npm test -w @brokerflow/backoffice-go && npm run lint -w @brokerflow/backoffice-go && npm run test:contract:static`
Expected: PASS. Coverage gates hold (domain ≥ 90%, overall ≥ 80%), and lint reports nothing.

- [ ] **Step 7: Commit**

```bash
git add contracts/thrift/backoffice.thrift contracts/go contracts/node contracts/python contracts/json \
  services/backoffice-go/internal/handler services/backoffice-go/cmd compose.yaml
git commit -m "feat(backoffice-go): onboard agents and decide their licenses over Thrift

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: property-go — listing and offer rules

**Files:**
- Create: `services/property-go/internal/domain/types.go`, `rules.go`, `rules_test.go`
- Modify: `services/property-go/package.json` (critical gate)

**Interfaces:**
- Produces, in package `brokerflow/property-go/internal/domain`:
  - **Statuses:**
    - `PropertyType` (`SingleFamily`, `Condo`, `Townhouse`, `MultiFamily`, `Land`), with `Valid() bool`.
    - `ListingStatus` (`Draft`, `Active`, `UnderContract` = `"pending"`).
    - `OfferStatus` (`Received`, `Accepted`, `Rejected`).
    - `Currency = "USD"`.
  - **Records:**
    - `Property{ID, Address, City, State, PostalCode string; Type PropertyType; Bedrooms *int; Bathrooms *float64; SquareFeet *int}`, with `OneLine() string`.
    - `Party{Name, Email}` and `ListingAgent{ID, Name, Email, Office}`.
    - `Offer{ID, ListingID string; Buyer Party; AmountCents int64; Status OfferStatus; ReceivedAt time.Time; DecidedAt *time.Time; DecisionReason string}`.
    - `Listing{ID string; Property Property; Agent ListingAgent; Seller Party; ListPriceCents int64; Status ListingStatus; CreatedAt time.Time; PublishedAt *time.Time; OfferCount int; Offers []Offer}`, with `Offer(id string) (Offer, bool)`.
    - `OfferWithListing{Offer Offer; Listing Listing}`, `AgentSnapshot{Name, LicenseStatus string; ExpiresOn time.Time; MayList bool}` and `FieldError{Field, Message}`.
  - **Inputs:** `RegisterInput{Address, City, State, PostalCode string; Type PropertyType; Bedrooms *int; Bathrooms *float64; SquareFeet *int; SellerName, SellerEmail string; ListPriceCents int64; Currency string}` and `OfferInput{BuyerName, BuyerEmail string; AmountCents int64; Currency string}`.
  - **Rules:**
    - `ValidateRegistration(RegisterInput) (Listing, []FieldError)`, `ValidateOffer(OfferInput) (Offer, []FieldError)` and `ValidateReason(string) (string, []FieldError)`.
    - `Publish(*Listing, time.Time) error` and `PublishRefusal(AgentSnapshot, time.Time) string`.
    - `RecordOffer(*Listing, Offer) error`, `Accept(*Listing, offerID string, now time.Time) (int, error)` and `Reject(*Listing, offerID, reason string, now time.Time) error`.
  - **Helpers:** `FormatDollars(int64) string` and `DateOnly(time.Time) time.Time`.
  - **Errors:** `ErrNotDraft`, `ErrNotActive`, `ErrOfferNotFound` and `ErrOfferDecided`; also `AcceptedReason`, `MinAmountCents` and `MaxAmountCents`.

- [ ] **Step 1: Write the failing tests**

Create `services/property-go/internal/domain/rules_test.go`:

```go
package domain

import (
	"errors"
	"strings"
	"testing"
	"time"
)

var now = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

func intp(n int) *int           { return &n }
func floatp(f float64) *float64 { return &f }

func validRegistration() RegisterInput {
	return RegisterInput{
		Address: " 12 Harbour St ", City: "Austin", State: "tx", PostalCode: "78701", Type: SingleFamily,
		Bedrooms: intp(3), Bathrooms: floatp(2.5), SquareFeet: intp(1850),
		SellerName: "Sam Seller", SellerEmail: " Sam@Example.com ", ListPriceCents: 51_200_000, Currency: "USD",
	}
}

func TestValidateRegistration(t *testing.T) {
	l, errs := ValidateRegistration(validRegistration())
	if len(errs) > 0 {
		t.Fatalf("unexpected errors: %v", errs)
	}
	if l.Status != Draft || l.Property.OneLine() != "12 Harbour St, Austin, TX 78701" || l.ListPriceCents != 51_200_000 {
		t.Errorf("listing = %+v", l)
	}
	if l.Seller != (Party{Name: "Sam Seller", Email: "sam@example.com"}) || *l.Property.Bathrooms != 2.5 {
		t.Errorf("seller = %+v, property = %+v", l.Seller, l.Property)
	}
}

func TestValidateRegistration_Errors(t *testing.T) {
	cases := map[string]struct {
		change         func(*RegisterInput)
		field, message string
	}{
		"blank address":     {func(in *RegisterInput) { in.Address = " " }, "address", "Enter the street address."},
		"long city":         {func(in *RegisterInput) { in.City = strings.Repeat("a", 61) }, "city", "Use at most 60 characters."},
		"state":             {func(in *RegisterInput) { in.State = "Texas" }, "state", "Use the two-letter state code, e.g. TX."},
		"zip":               {func(in *RegisterInput) { in.PostalCode = "7870" }, "postalCode", "Use the five-digit ZIP code."},
		"type":              {func(in *RegisterInput) { in.Type = "castle" }, "type", "Choose a property type."},
		"bedrooms":          {func(in *RegisterInput) { in.Bedrooms = intp(51) }, "bedrooms", "Use a number from 0 to 50."},
		"quarter bath":      {func(in *RegisterInput) { in.Bathrooms = floatp(1.25) }, "bathrooms", "Use whole or half baths from 0 to 50."},
		"square feet":       {func(in *RegisterInput) { in.SquareFeet = intp(0) }, "squareFeet", "Use a number from 1 to 100,000."},
		"seller":            {func(in *RegisterInput) { in.SellerName = "" }, "sellerName", "Enter the seller's name."},
		"seller email":      {func(in *RegisterInput) { in.SellerEmail = "sam" }, "sellerEmail", "Enter a valid email address."},
		"price under $1":    {func(in *RegisterInput) { in.ListPriceCents = 99 }, "listPrice", "Enter an amount from $1 to $100,000,000."},
		"price over $100 M": {func(in *RegisterInput) { in.ListPriceCents = MaxAmountCents + 1 }, "listPrice", "Enter an amount from $1 to $100,000,000."},
		"currency":          {func(in *RegisterInput) { in.Currency = "EUR" }, "listPrice", "Use US dollars."},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			in := validRegistration()
			c.change(&in)
			_, errs := ValidateRegistration(in)
			if len(errs) != 1 || errs[0] != (FieldError{Field: c.field, Message: c.message}) {
				t.Errorf("errors = %v, want %s: %s", errs, c.field, c.message)
			}
		})
	}
}

func TestValidateRegistration_OptionalFactsMayBeAbsent(t *testing.T) {
	in := validRegistration()
	in.Bedrooms, in.Bathrooms, in.SquareFeet, in.SellerEmail, in.Type = nil, nil, nil, "", Land
	if _, errs := ValidateRegistration(in); len(errs) > 0 {
		t.Errorf("errors = %v", errs)
	}
}

func TestValidateOffer(t *testing.T) {
	o, errs := ValidateOffer(OfferInput{BuyerName: " Alex Buyer ", AmountCents: 50_000_000, Currency: "USD"})
	if len(errs) > 0 || o.Status != Received || o.Buyer != (Party{Name: "Alex Buyer"}) || o.AmountCents != 50_000_000 {
		t.Errorf("offer = %+v, errors = %v", o, errs)
	}
	_, errs = ValidateOffer(OfferInput{BuyerName: "", BuyerEmail: "alex", AmountCents: 0, Currency: "USD"})
	fields := []string{}
	for _, e := range errs {
		fields = append(fields, e.Field)
	}
	if strings.Join(fields, ",") != "buyerName,buyerEmail,amount" {
		t.Errorf("fields = %v", fields)
	}
}

func TestValidateReason(t *testing.T) {
	if r, errs := ValidateReason("  Too low "); len(errs) > 0 || r != "Too low" {
		t.Errorf("reason = %q, %v", r, errs)
	}
	if _, errs := ValidateReason(""); len(errs) != 1 || errs[0] != (FieldError{Field: "reason", Message: "Give a reason."}) {
		t.Errorf("blank: %v", errs)
	}
	if _, errs := ValidateReason(strings.Repeat("x", 501)); len(errs) != 1 || errs[0].Message != "Use at most 500 characters." {
		t.Errorf("long: %v", errs)
	}
}

func listing(status ListingStatus, offers ...Offer) Listing {
	return Listing{ID: "l-1", Status: status, Offers: offers, OfferCount: len(offers)}
}

func offer(id string, status OfferStatus) Offer {
	return Offer{ID: id, ListingID: "l-1", Buyer: Party{Name: "Buyer " + id}, AmountCents: 100_000, Status: status}
}

func TestPublish(t *testing.T) {
	l := listing(Draft)
	if err := Publish(&l, now); err != nil || l.Status != Active || l.PublishedAt == nil || !l.PublishedAt.Equal(now) {
		t.Fatalf("publish: %+v, %v", l, err)
	}
	if err := Publish(&l, now); !errors.Is(err, ErrNotDraft) {
		t.Errorf("publishing twice: %v", err)
	}
}

func TestPublishRefusal(t *testing.T) {
	expires := time.Date(2028, 6, 30, 0, 0, 0, 0, time.UTC)
	cases := []struct {
		agent AgentSnapshot
		want  string
	}{
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "verified", ExpiresOn: expires, MayList: true}, ""},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "pending", ExpiresOn: expires}, "Riley Agent's license is not verified"},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "rejected", ExpiresOn: expires}, "Riley Agent's license was rejected"},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "verified", ExpiresOn: time.Date(2027, 1, 5, 0, 0, 0, 0, time.UTC)},
			"Riley Agent's license expired on Jan 5, 2027"},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "verified", ExpiresOn: expires}, "Riley Agent is not an active agent"},
	}
	for _, c := range cases {
		if got := PublishRefusal(c.agent, now); got != c.want {
			t.Errorf("%+v: got %q, want %q", c.agent, got, c.want)
		}
	}
}

func TestRecordOffer(t *testing.T) {
	draft := listing(Draft)
	if err := RecordOffer(&draft, offer("o-1", Received)); !errors.Is(err, ErrNotActive) {
		t.Errorf("offer on a draft: %v", err)
	}
	active := listing(Active, offer("o-1", Received))
	if err := RecordOffer(&active, offer("o-2", Received)); err != nil {
		t.Fatal(err)
	}
	if active.OfferCount != 2 || active.Offers[0].ID != "o-2" {
		t.Errorf("offers = %+v", active.Offers)
	}
}

func TestAccept(t *testing.T) {
	l := listing(Active, offer("o-3", Received), offer("o-2", Rejected), offer("o-1", Received))
	rejected, err := Accept(&l, "o-1", now)
	if err != nil || rejected != 1 || l.Status != UnderContract {
		t.Fatalf("accept: rejected=%d status=%s err=%v", rejected, l.Status, err)
	}
	if o, _ := l.Offer("o-1"); o.Status != Accepted || o.DecidedAt == nil || o.DecisionReason != "" {
		t.Errorf("accepted offer = %+v", o)
	}
	if o, _ := l.Offer("o-3"); o.Status != Rejected || o.DecisionReason != AcceptedReason || o.DecidedAt == nil {
		t.Errorf("other offer = %+v", o)
	}
	if o, _ := l.Offer("o-2"); o.DecisionReason != "" || o.DecidedAt != nil {
		t.Errorf("an offer rejected before was changed: %+v", o)
	}
	if _, err := Accept(&l, "o-3", now); !errors.Is(err, ErrNotActive) {
		t.Errorf("accepting on a listing under contract: %v", err)
	}
	if _, err := Accept(&l, "o-9", now); !errors.Is(err, ErrOfferNotFound) {
		t.Errorf("unknown offer: %v", err)
	}
	if _, ok := l.Offer("o-9"); ok {
		t.Error("found an unknown offer")
	}
}

func TestReject(t *testing.T) {
	l := listing(Active, offer("o-1", Received), offer("o-2", Rejected))
	if err := Reject(&l, "o-1", "Too low", now); err != nil {
		t.Fatal(err)
	}
	if o, _ := l.Offer("o-1"); o.Status != Rejected || o.DecisionReason != "Too low" || l.Status != Active {
		t.Errorf("offer = %+v, listing %s", o, l.Status)
	}
	if err := Reject(&l, "o-2", "again", now); !errors.Is(err, ErrOfferDecided) {
		t.Errorf("rejecting twice: %v", err)
	}
}

func TestFormatDollars(t *testing.T) {
	for cents, want := range map[int64]string{
		0: "$0", 100: "$1", 51_200_000: "$512,000", 10_000_000_000: "$100,000,000", 123_456_789: "$1,234,567.89", -150: "-$1.50",
	} {
		if got := FormatDollars(cents); got != want {
			t.Errorf("FormatDollars(%d) = %q, want %q", cents, got, want)
		}
	}
}
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `source "…/env.sh" && cd services/property-go && go test ./internal/domain/`
Expected: FAIL, `undefined: RegisterInput` (and more).

- [ ] **Step 3: Write the types**

Create `services/property-go/internal/domain/types.go`:

```go
// Package domain holds property-go's rules for listings and the offers on them. It has no I/O.
package domain

import (
	"fmt"
	"slices"
	"time"
)

// PropertyType, ListingStatus and OfferStatus hold the values stored in the properties, listings and offers tables.
type PropertyType string

const (
	SingleFamily PropertyType = "single_family"
	Condo        PropertyType = "condo"
	Townhouse    PropertyType = "townhouse"
	MultiFamily  PropertyType = "multi_family"
	Land         PropertyType = "land"
)

// Valid reports whether t is a known property type.
func (t PropertyType) Valid() bool {
	switch t {
	case SingleFamily, Condo, Townhouse, MultiFamily, Land:
		return true
	}
	return false
}

type ListingStatus string

const (
	Draft  ListingStatus = "draft"
	Active ListingStatus = "active"
	// UnderContract keeps the listings table's existing value, "pending".
	UnderContract ListingStatus = "pending"
)

type OfferStatus string

const (
	Received OfferStatus = "received"
	Accepted OfferStatus = "accepted"
	Rejected OfferStatus = "rejected"
)

// Currency is the only currency listings and offers use.
const Currency = "USD"

type Property struct {
	ID         string
	Address    string
	City       string
	State      string
	PostalCode string
	Type       PropertyType
	Bedrooms   *int
	Bathrooms  *float64
	SquareFeet *int
}

// OneLine is the address on one line: "12 Harbour St, Austin, TX 78701".
func (p Property) OneLine() string {
	return fmt.Sprintf("%s, %s, %s %s", p.Address, p.City, p.State, p.PostalCode)
}

// Party is a buyer or a seller; Email is optional.
type Party struct {
	Name  string
	Email string
}

// ListingAgent is the agent's record in backoffice-go, copied when the property is registered.
type ListingAgent struct {
	ID     string
	Name   string
	Email  string
	Office string
}

type Offer struct {
	ID             string
	ListingID      string
	Buyer          Party
	AmountCents    int64
	Status         OfferStatus
	ReceivedAt     time.Time
	DecidedAt      *time.Time
	DecisionReason string
}

type Listing struct {
	ID             string
	Property       Property
	Agent          ListingAgent
	Seller         Party
	ListPriceCents int64
	Status         ListingStatus
	CreatedAt      time.Time
	PublishedAt    *time.Time
	// OfferCount is set by every read; Offers (newest first) only when one listing is read.
	OfferCount int
	Offers     []Offer
}

// Offer returns the listing's offer with the id.
func (l Listing) Offer(id string) (Offer, bool) {
	i := slices.IndexFunc(l.Offers, func(o Offer) bool { return o.ID == id })
	if i < 0 {
		return Offer{}, false
	}
	return l.Offers[i], true
}

// OfferWithListing is an offer and its listing; the listing's Offers are left empty.
type OfferWithListing struct {
	Offer   Offer
	Listing Listing
}

// AgentSnapshot is what backoffice-go says about the listing agent at the moment of publishing.
type AgentSnapshot struct {
	Name          string
	LicenseStatus string // "pending", "verified" or "rejected"
	ExpiresOn     time.Time
	MayList       bool
}

type FieldError struct {
	Field   string
	Message string
}

// DateOnly truncates a timestamp to its UTC calendar date.
func DateOnly(t time.Time) time.Time {
	y, m, d := t.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}
```

- [ ] **Step 4: Write the rules**

Create `services/property-go/internal/domain/rules.go`:

```go
package domain

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var (
	ErrNotDraft      = errors.New("listing is not a draft")
	ErrNotActive     = errors.New("listing is not active")
	ErrOfferNotFound = errors.New("offer not found")
	ErrOfferDecided  = errors.New("offer already decided")
)

const (
	// MinAmountCents and MaxAmountCents bound asking prices and offers: $1 to $100,000,000.
	MinAmountCents int64 = 100
	MaxAmountCents int64 = 10_000_000_000
	// AcceptedReason is recorded on the offers that accepting another one rejects.
	AcceptedReason = "Another offer was accepted"

	maxAddressLength = 120
	maxCityLength    = 60
	maxNameLength    = 100
	maxEmailLength   = 200
	maxReasonLength  = 500
)

var (
	statePattern  = regexp.MustCompile(`^[A-Z]{2}$`)
	postalPattern = regexp.MustCompile(`^[0-9]{5}$`)
)

// RegisterInput is an unvalidated property registration.
type RegisterInput struct {
	Address        string
	City           string
	State          string
	PostalCode     string
	Type           PropertyType
	Bedrooms       *int
	Bathrooms      *float64
	SquareFeet     *int
	SellerName     string
	SellerEmail    string
	ListPriceCents int64
	Currency       string
}

// OfferInput is an unvalidated offer.
type OfferInput struct {
	BuyerName   string
	BuyerEmail  string
	AmountCents int64
	Currency    string
}

type errorList []FieldError

func (e *errorList) add(field, message string) {
	*e = append(*e, FieldError{Field: field, Message: message})
}

// ValidateRegistration checks a registration and returns a Draft listing with the property, seller and asking
// price (the caller sets the ids, the agent and CreatedAt), or the field errors.
func ValidateRegistration(in RegisterInput) (Listing, []FieldError) {
	var errs errorList
	p := Property{
		Address: strings.TrimSpace(in.Address), City: strings.TrimSpace(in.City),
		State: strings.ToUpper(strings.TrimSpace(in.State)), PostalCode: strings.TrimSpace(in.PostalCode),
		Type: in.Type, Bedrooms: in.Bedrooms, Bathrooms: in.Bathrooms, SquareFeet: in.SquareFeet,
	}
	text(&errs, "address", p.Address, maxAddressLength, "Enter the street address.")
	text(&errs, "city", p.City, maxCityLength, "Enter the city.")
	if !statePattern.MatchString(p.State) {
		errs.add("state", "Use the two-letter state code, e.g. TX.")
	}
	if !postalPattern.MatchString(p.PostalCode) {
		errs.add("postalCode", "Use the five-digit ZIP code.")
	}
	if !p.Type.Valid() {
		errs.add("type", "Choose a property type.")
	}
	if b := p.Bedrooms; b != nil && (*b < 0 || *b > 50) {
		errs.add("bedrooms", "Use a number from 0 to 50.")
	}
	// A NaN fails the halves test too.
	if b := p.Bathrooms; b != nil && (*b < 0 || *b > 50 || *b*2 != math.Trunc(*b*2)) {
		errs.add("bathrooms", "Use whole or half baths from 0 to 50.")
	}
	if s := p.SquareFeet; s != nil && (*s < 1 || *s > 100_000) {
		errs.add("squareFeet", "Use a number from 1 to 100,000.")
	}
	seller := Party{Name: strings.TrimSpace(in.SellerName), Email: strings.ToLower(strings.TrimSpace(in.SellerEmail))}
	text(&errs, "sellerName", seller.Name, maxNameLength, "Enter the seller's name.")
	if seller.Email != "" && !validEmail(seller.Email) {
		errs.add("sellerEmail", "Enter a valid email address.")
	}
	amount(&errs, "listPrice", in.ListPriceCents, in.Currency)
	return Listing{Property: p, Seller: seller, ListPriceCents: in.ListPriceCents, Status: Draft}, errs
}

// ValidateOffer checks an offer and returns it Received (the caller sets the ids and ReceivedAt), or the field errors.
func ValidateOffer(in OfferInput) (Offer, []FieldError) {
	var errs errorList
	buyer := Party{Name: strings.TrimSpace(in.BuyerName), Email: strings.ToLower(strings.TrimSpace(in.BuyerEmail))}
	text(&errs, "buyerName", buyer.Name, maxNameLength, "Enter the buyer's name.")
	if buyer.Email != "" && !validEmail(buyer.Email) {
		errs.add("buyerEmail", "Enter a valid email address.")
	}
	amount(&errs, "amount", in.AmountCents, in.Currency)
	return Offer{Buyer: buyer, AmountCents: in.AmountCents, Status: Received}, errs
}

// ValidateReason checks the reason for rejecting an offer.
func ValidateReason(reason string) (string, []FieldError) {
	var errs errorList
	r := strings.TrimSpace(reason)
	text(&errs, "reason", r, maxReasonLength, "Give a reason.")
	return r, errs
}

// Publish makes a draft listing Active. Whether its agent may list is decided before, with PublishRefusal.
func Publish(l *Listing, now time.Time) error {
	if l.Status != Draft {
		return ErrNotDraft
	}
	at := now.UTC()
	l.Status, l.PublishedAt = Active, &at
	return nil
}

// PublishRefusal says why the listing agent's listing cannot be published today, or "" when it can.
// backoffice-go decides (MayList); this only explains.
func PublishRefusal(a AgentSnapshot, today time.Time) string {
	switch {
	case a.MayList:
		return ""
	case a.LicenseStatus == "rejected":
		return a.Name + "'s license was rejected"
	case a.LicenseStatus != "verified":
		return a.Name + "'s license is not verified"
	case a.ExpiresOn.Before(DateOnly(today)):
		return a.Name + "'s license expired on " + a.ExpiresOn.Format("Jan 2, 2006")
	}
	return a.Name + " is not an active agent"
}

// RecordOffer adds a validated offer to an Active listing, newest first.
func RecordOffer(l *Listing, o Offer) error {
	if l.Status != Active {
		return ErrNotActive
	}
	l.Offers = append([]Offer{o}, l.Offers...)
	l.OfferCount = len(l.Offers)
	return nil
}

// Accept accepts a received offer: the listing goes under contract and every other received offer is rejected
// with AcceptedReason. It returns how many offers that rejected.
func Accept(l *Listing, offerID string, now time.Time) (int, error) {
	i, err := openOffer(l, offerID)
	if err != nil {
		return 0, err
	}
	at := now.UTC()
	rejected := 0
	for j := range l.Offers {
		switch {
		case j == i:
			l.Offers[j].Status, l.Offers[j].DecidedAt = Accepted, &at
		case l.Offers[j].Status == Received:
			l.Offers[j].Status, l.Offers[j].DecidedAt, l.Offers[j].DecisionReason = Rejected, &at, AcceptedReason
			rejected++
		}
	}
	l.Status = UnderContract
	return rejected, nil
}

// Reject rejects a received offer with a validated reason; the listing stays Active.
func Reject(l *Listing, offerID, reason string, now time.Time) error {
	i, err := openOffer(l, offerID)
	if err != nil {
		return err
	}
	at := now.UTC()
	l.Offers[i].Status, l.Offers[i].DecidedAt, l.Offers[i].DecisionReason = Rejected, &at, reason
	return nil
}

// openOffer finds an offer that can still be decided: Received, on an Active listing.
func openOffer(l *Listing, offerID string) (int, error) {
	i := slices.IndexFunc(l.Offers, func(o Offer) bool { return o.ID == offerID })
	switch {
	case i < 0:
		return -1, ErrOfferNotFound
	case l.Status != Active:
		return -1, ErrNotActive
	case l.Offers[i].Status != Received:
		return -1, ErrOfferDecided
	}
	return i, nil
}

// FormatDollars formats cents as "$512,000", or "$512,000.50" when there are cents.
func FormatDollars(cents int64) string {
	sign := ""
	if cents < 0 {
		sign, cents = "-", -cents
	}
	digits := strconv.FormatInt(cents/100, 10)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "," + digits[i:]
	}
	if rest := cents % 100; rest != 0 {
		return fmt.Sprintf("%s$%s.%02d", sign, digits, rest)
	}
	return sign + "$" + digits
}

func text(errs *errorList, field, value string, maxLength int, missing string) {
	switch {
	case value == "":
		errs.add(field, missing)
	case len(value) > maxLength:
		errs.add(field, fmt.Sprintf("Use at most %d characters.", maxLength))
	}
}

func amount(errs *errorList, field string, cents int64, currency string) {
	switch {
	case currency != Currency:
		errs.add(field, "Use US dollars.")
	case cents < MinAmountCents || cents > MaxAmountCents:
		errs.add(field, "Enter an amount from $1 to $100,000,000.")
	}
}

func validEmail(s string) bool {
	at := strings.Index(s, "@")
	return len(s) <= maxEmailLength && at > 0 && at < len(s)-1 && !strings.ContainsAny(s, " \t\r\n")
}
```

- [ ] **Step 5: Run the tests to make sure they pass**

Run: `source "…/env.sh" && cd services/property-go && go test -cover ./internal/domain/`
Expected: PASS with coverage of 95% or more.

- [ ] **Step 6: Gate the domain as critical logic**

In `services/property-go/package.json`, change the `test` script to:

```json
"test": "go test -coverprofile=coverage.out ./... && node ../../tools/go-coverage-gate.mjs coverage.out 80 --critical internal/domain=90"
```

Run: `source "…/env.sh" && npm test -w @brokerflow/property-go && npm run lint -w @brokerflow/property-go`
Expected: PASS, and lint reports nothing.

- [ ] **Step 7: Commit**

```bash
git add services/property-go/internal/domain services/property-go/package.json
git commit -m "feat(property-go): listing and offer rules

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: property-go — listings and offers in Postgres

**Files:**
- Create: `services/property-go/migrations/00002_listings_and_offers.sql`
- Modify: `services/property-go/migrations/migrations_test.go`
- Create: `services/property-go/internal/store/store.go`, `memory.go`, `postgres.go`, `contract_test.go`, `memory_test.go`, `postgres_test.go`
- Modify: `services/property-go/package.json`, `go.mod`, `go.sum`

**Interfaces:**
- Consumes: the `domain` package from Task 5, and the Go kit's `audit` and `testsupport`.
- Produces, in package `brokerflow/property-go/internal/store`:
  - **Errors and filters:** `ErrNotFound` and `Filter{Status domain.ListingStatus; Query string}`.
  - **Scope:** `Scope{Own bool; Email string}`, with `All` and `Allows(domain.Listing) bool`. Own scope matches the listing agent's email, case-insensitively.
  - **`Store` interface:**
    - `CreateListing(ctx, l domain.Listing, event audit.Event) error`
    - `GetListing(ctx, scope Scope, id string) (domain.Listing, error)`
    - `ListListings(ctx, scope Scope, f Filter, page, size int) ([]domain.Listing, int, error)`
    - `UpdateListing(ctx, scope Scope, id string, fn func(*domain.Listing) (*audit.Event, error)) (domain.Listing, error)`
    - `ListingOfOffer(ctx, offerID string) (string, error)`
    - `AcceptedOffers(ctx, scope Scope, page, size int) ([]domain.OfferWithListing, int, error)`
  - **Implementations:** `NewMemory() *Memory`, which also has `AuditEvents() []audit.Event`, and `NewPostgres(*pgxpool.Pool) *Postgres`.

- [ ] **Step 1: Write the migration**

Create `services/property-go/migrations/00002_listings_and_offers.sql`:

```sql
-- +goose Up
-- Phase 2, slice 2 (demo steps 3-6): registering properties, publishing listings and deciding offers.
-- The tables have held no data, so the new NOT NULL columns need no default.
ALTER TABLE listings
    ADD COLUMN agent_name   text NOT NULL,
    ADD COLUMN agent_email  text NOT NULL,
    ADD COLUMN office       text NOT NULL,
    ADD COLUMN seller_name  text NOT NULL,
    ADD COLUMN seller_email text;
COMMENT ON COLUMN listings.agent_id IS 'The listing agent''s id in backoffice-go; name, email and office are copied at registration.';

ALTER TABLE offers
    ADD COLUMN buyer_email     text,
    ADD COLUMN decision_reason text;

ALTER TABLE properties ADD CONSTRAINT properties_type_check
    CHECK (property_type IN ('single_family', 'condo', 'townhouse', 'multi_family', 'land'));

CREATE INDEX listings_agent_email_idx ON listings (lower(agent_email));
CREATE INDEX listings_status_created_idx ON listings (status, created_at DESC);
CREATE INDEX offers_listing_idx ON offers (listing_id);
CREATE INDEX offers_status_decided_idx ON offers (status, decided_at DESC);

-- Audit events wait here until audit.Relay hands them to compliance-node (ADR-009).
-- The same statements as audit.OutboxSchema in the Go kit; the store tests read this table through the kit.
CREATE TABLE audit_outbox (
    event_id       uuid PRIMARY KEY,
    occurred_at    timestamptz NOT NULL,
    source         text        NOT NULL,
    actor_id       text        NOT NULL,
    role           text,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    outcome        text        NOT NULL,
    details        jsonb       NOT NULL DEFAULT '{}',
    request_id     text,
    correlation_id text,
    trace_id       text,
    failed_at      timestamptz,
    error          text
);
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;

-- +goose Down
DROP TABLE audit_outbox;
DROP INDEX offers_status_decided_idx;
DROP INDEX offers_listing_idx;
DROP INDEX listings_status_created_idx;
DROP INDEX listings_agent_email_idx;
ALTER TABLE properties DROP CONSTRAINT properties_type_check;
ALTER TABLE offers DROP COLUMN decision_reason, DROP COLUMN buyer_email;
ALTER TABLE listings
    DROP COLUMN seller_email,
    DROP COLUMN seller_name,
    DROP COLUMN office,
    DROP COLUMN agent_email,
    DROP COLUMN agent_name;
```

- [ ] **Step 2: Update the migration test**

In `services/property-go/migrations/migrations_test.go`:
- Change `want` to `[]string{"audit_outbox", "listings", "offers", "properties", "showings"}`.
- Replace the listing insert, from `INSERT INTO listings (id, property_id, agent_id, status, list_price_minor)` to its `SELECT` line, with:

```go
		INSERT INTO listings (id, property_id, agent_id, agent_name, agent_email, office, seller_name, status, list_price_minor)
		SELECT gen_random_uuid(), p.id, 'a-riley', 'Riley Agent', 'agent@brokerflow.example', 'Downtown', 'Sam Seller',
			'active', 45000000 FROM p RETURNING id`).Scan(&listing)
```

At the end of the test, append:

```go
	if _, err := conn.Exec(ctx, `INSERT INTO properties (id, address, city, state, postal_code, property_type)
		VALUES (gen_random_uuid(), '1 Moat Rd', 'Austin', 'TX', '78701', 'castle')`); err == nil {
		t.Error("an unknown property type was accepted")
	}
```

Run: `source "…/env.sh" && cd services/property-go && go test ./migrations/`
Expected: PASS.

- [ ] **Step 3: Write the store contract test**

Create `services/property-go/internal/store/contract_test.go`:

```go
package store

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// runStoreContract exercises any Store implementation with the same expectations.
// newStore also returns a reader for the audit events the store has recorded.
func runStoreContract(t *testing.T, newStore func(t *testing.T) (Store, func() []audit.Event)) {
	ctx := context.Background()
	caller := &common.RequestContext{RequestId: "req", UserId: "u-agent", Role: "agent"}
	riley := domain.ListingAgent{ID: uuid.NewString(), Name: "Riley Agent", Email: "agent@brokerflow.example", Office: "Downtown"}
	casey := domain.ListingAgent{ID: uuid.NewString(), Name: "Casey Lister", Email: "casey@brokerflow.example", Office: "Uptown"}
	rileyScope := Scope{Own: true, Email: "AGENT@brokerflow.example"}

	newListing := func(address string, agent domain.ListingAgent, created time.Time) domain.Listing {
		beds, baths := 3, 2.5
		return domain.Listing{
			ID: uuid.NewString(),
			Property: domain.Property{ID: uuid.NewString(), Address: address, City: "Austin", State: "TX", PostalCode: "78701",
				Type: domain.SingleFamily, Bedrooms: &beds, Bathrooms: &baths},
			Agent: agent, Seller: domain.Party{Name: "Sam Seller", Email: "sam@example.com"}, ListPriceCents: 51_200_000,
			Status: domain.Draft, CreatedAt: created.UTC().Truncate(time.Microsecond),
		}
	}
	eventFor := func(id, action string) audit.Event {
		return audit.New(ctx, caller, time.Now(), audit.Event{Source: "property-go", Action: action, ResourceType: "listing", ResourceID: id})
	}
	create := func(t *testing.T, s Store, l domain.Listing) {
		t.Helper()
		if err := s.CreateListing(ctx, l, eventFor(l.ID, "listing.register")); err != nil {
			t.Fatal(err)
		}
	}
	update := func(t *testing.T, s Store, id, action string, apply func(*domain.Listing) error) domain.Listing {
		t.Helper()
		l, err := s.UpdateListing(ctx, All, id, func(l *domain.Listing) (*audit.Event, error) {
			if err := apply(l); err != nil {
				return nil, err
			}
			e := eventFor(l.ID, action)
			return &e, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	publish := func(l *domain.Listing) error { return domain.Publish(l, time.Now()) }
	offerOn := func(listingID, buyer string, at time.Time) domain.Offer {
		return domain.Offer{ID: uuid.NewString(), ListingID: listingID, Buyer: domain.Party{Name: buyer}, AmountCents: 50_000_000,
			Status: domain.Received, ReceivedAt: at.UTC().Truncate(time.Microsecond)}
	}
	addresses := func(listings []domain.Listing) []string {
		out := []string{}
		for _, l := range listings {
			out = append(out, l.Property.Address)
		}
		return out
	}

	t.Run("create and get round-trip, with the event", func(t *testing.T) {
		s, events := newStore(t)
		l := newListing("12 Harbour St", riley, time.Now())
		create(t, s, l)
		got, err := s.GetListing(ctx, All, l.ID)
		if err != nil {
			t.Fatal(err)
		}
		p := got.Property
		if p.ID != l.Property.ID || p.Address != "12 Harbour St" || p.Type != domain.SingleFamily || *p.Bedrooms != 3 ||
			*p.Bathrooms != 2.5 || p.SquareFeet != nil {
			t.Errorf("property = %+v", p)
		}
		if got.Agent != riley || got.Seller != l.Seller || got.ListPriceCents != 51_200_000 || got.Status != domain.Draft ||
			!got.CreatedAt.Equal(l.CreatedAt) || got.PublishedAt != nil || got.OfferCount != 0 || len(got.Offers) != 0 {
			t.Errorf("listing = %+v", got)
		}
		if e := events(); len(e) != 1 || e[0].Action != "listing.register" || e[0].ResourceID != l.ID {
			t.Errorf("events = %+v", e)
		}
	})

	t.Run("own scope sees only the agent's listings", func(t *testing.T) {
		s, _ := newStore(t)
		mine, theirs := newListing("1 Oak Ave", riley, time.Now()), newListing("2 Elm St", casey, time.Now())
		create(t, s, mine)
		create(t, s, theirs)
		if _, err := s.GetListing(ctx, rileyScope, mine.ID); err != nil {
			t.Errorf("own listing: %v", err)
		}
		if _, err := s.GetListing(ctx, rileyScope, theirs.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("another agent's listing: %v", err)
		}
		if _, err := s.UpdateListing(ctx, rileyScope, theirs.ID, func(*domain.Listing) (*audit.Event, error) { return nil, nil }); !errors.Is(err, ErrNotFound) {
			t.Errorf("update another agent's listing: %v", err)
		}
		if got, total, _ := s.ListListings(ctx, rileyScope, Filter{}, 1, 10); total != 1 || got[0].ID != mine.ID {
			t.Errorf("own list = %v", addresses(got))
		}
		if _, total, _ := s.ListListings(ctx, Scope{Own: true}, Filter{}, 1, 10); total != 0 {
			t.Errorf("own scope without an email sees %d listings", total)
		}
	})

	t.Run("offers are saved with the listing, newest first", func(t *testing.T) {
		s, events := newStore(t)
		l := newListing("12 Harbour St", riley, time.Now())
		create(t, s, l)
		update(t, s, l.ID, "listing.publish", publish)
		alex, blake := offerOn(l.ID, "Alex Buyer", time.Now().Add(-time.Minute)), offerOn(l.ID, "Blake Buyer", time.Now())
		for _, o := range []domain.Offer{alex, blake} {
			update(t, s, l.ID, "offer.record", func(l *domain.Listing) error { return domain.RecordOffer(l, o) })
		}
		got, err := s.GetListing(ctx, All, l.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.Status != domain.Active || got.PublishedAt == nil || got.OfferCount != 2 || len(got.Offers) != 2 ||
			got.Offers[0].ID != blake.ID || got.Offers[1].Buyer.Name != "Alex Buyer" {
			t.Errorf("listing = %+v", got)
		}

		accepted := update(t, s, l.ID, "offer.accept", func(l *domain.Listing) error {
			_, err := domain.Accept(l, alex.ID, time.Now())
			return err
		})
		if accepted.Status != domain.UnderContract || accepted.OfferCount != 2 {
			t.Errorf("after accept = %+v", accepted)
		}
		got, _ = s.GetListing(ctx, All, l.ID)
		a, _ := got.Offer(alex.ID)
		b, _ := got.Offer(blake.ID)
		if got.Status != domain.UnderContract || a.Status != domain.Accepted || a.DecidedAt == nil ||
			b.Status != domain.Rejected || b.DecisionReason != domain.AcceptedReason {
			t.Errorf("after accept, read back: %+v / %+v / %+v", got.Status, a, b)
		}

		if id, err := s.ListingOfOffer(ctx, alex.ID); err != nil || id != l.ID {
			t.Errorf("listing of offer = %q, %v", id, err)
		}
		for _, id := range []string{uuid.NewString(), "not-a-uuid"} {
			if _, err := s.ListingOfOffer(ctx, id); !errors.Is(err, ErrNotFound) {
				t.Errorf("listing of offer %s: %v", id, err)
			}
		}
		actions := []string{}
		for _, e := range events() {
			actions = append(actions, e.Action)
		}
		if !slices.Equal(actions, []string{"listing.register", "listing.publish", "offer.record", "offer.record", "offer.accept"}) {
			t.Errorf("actions = %v", actions)
		}
	})

	t.Run("accepted offers, most recently accepted first, in scope", func(t *testing.T) {
		s, _ := newStore(t)
		acceptOne := func(agent domain.ListingAgent, address string, at time.Time) domain.Offer {
			l := newListing(address, agent, time.Now())
			create(t, s, l)
			update(t, s, l.ID, "listing.publish", publish)
			o := offerOn(l.ID, "Buyer of "+address, time.Now())
			update(t, s, l.ID, "offer.record", func(l *domain.Listing) error { return domain.RecordOffer(l, o) })
			update(t, s, l.ID, "offer.accept", func(l *domain.Listing) error {
				_, err := domain.Accept(l, o.ID, at)
				return err
			})
			return o
		}
		first := acceptOne(riley, "1 Oak Ave", time.Now().Add(-time.Hour))
		second := acceptOne(casey, "2 Elm St", time.Now())

		got, total, err := s.AcceptedOffers(ctx, All, 1, 10)
		if err != nil || total != 2 || len(got) != 2 || got[0].Offer.ID != second.ID || got[1].Offer.ID != first.ID {
			t.Fatalf("accepted = %+v total %d err %v", got, total, err)
		}
		if got[1].Listing.Property.Address != "1 Oak Ave" || got[1].Offer.Status != domain.Accepted || len(got[1].Listing.Offers) != 0 {
			t.Errorf("offer with listing = %+v", got[1])
		}
		mine, total, _ := s.AcceptedOffers(ctx, rileyScope, 1, 10)
		if total != 1 || mine[0].Offer.ID != first.ID {
			t.Errorf("own accepted = %+v", mine)
		}
		page2, _, _ := s.AcceptedOffers(ctx, All, 2, 1)
		if len(page2) != 1 || page2[0].Offer.ID != first.ID {
			t.Errorf("page 2 = %+v", page2)
		}
	})

	t.Run("list filters by status and text, newest first, in pages", func(t *testing.T) {
		s, _ := newStore(t)
		base := time.Now().Add(-time.Hour)
		oak, elm, pine := newListing("1 Oak Ave", riley, base), newListing("2 Elm St", riley, base.Add(time.Minute)),
			newListing("3 Pine Rd", casey, base.Add(2*time.Minute))
		for _, l := range []domain.Listing{oak, elm, pine} {
			create(t, s, l)
		}
		update(t, s, elm.ID, "listing.publish", publish)

		page1, total, err := s.ListListings(ctx, All, Filter{}, 1, 2)
		if err != nil || total != 3 || !slices.Equal(addresses(page1), []string{"3 Pine Rd", "2 Elm St"}) {
			t.Errorf("page 1 = %v total %d err %v", addresses(page1), total, err)
		}
		if page1[0].Offers != nil && len(page1[0].Offers) != 0 {
			t.Error("a list carries offers")
		}
		if page2, _, _ := s.ListListings(ctx, All, Filter{}, 2, 2); !slices.Equal(addresses(page2), []string{"1 Oak Ave"}) {
			t.Errorf("page 2 = %v", addresses(page2))
		}
		if active, _, _ := s.ListListings(ctx, All, Filter{Status: domain.Active}, 1, 10); !slices.Equal(addresses(active), []string{"2 Elm St"}) {
			t.Errorf("active = %v", addresses(active))
		}
		if byText, _, _ := s.ListListings(ctx, All, Filter{Query: "PINE"}, 1, 10); !slices.Equal(addresses(byText), []string{"3 Pine Rd"}) {
			t.Errorf("by address = %v", addresses(byText))
		}
		if byAgent, _, _ := s.ListListings(ctx, All, Filter{Query: "casey"}, 1, 10); !slices.Equal(addresses(byAgent), []string{"3 Pine Rd"}) {
			t.Errorf("by agent = %v", addresses(byAgent))
		}
	})

	t.Run("an update that fails or changes nothing saves nothing", func(t *testing.T) {
		s, events := newStore(t)
		l := newListing("12 Harbour St", riley, time.Now())
		create(t, s, l)
		boom := errors.New("boom")
		if _, err := s.UpdateListing(ctx, All, l.ID, func(l *domain.Listing) (*audit.Event, error) {
			l.Status = domain.Active
			return nil, boom
		}); !errors.Is(err, boom) {
			t.Errorf("err = %v", err)
		}
		if _, err := s.UpdateListing(ctx, All, l.ID, func(l *domain.Listing) (*audit.Event, error) {
			l.Status = domain.Active
			return nil, nil
		}); err != nil {
			t.Fatal(err)
		}
		got, _ := s.GetListing(ctx, All, l.ID)
		if got.Status != domain.Draft || len(events()) != 1 {
			t.Errorf("status = %s, events = %d", got.Status, len(events()))
		}
	})

	t.Run("unknown listings are not found", func(t *testing.T) {
		s, _ := newStore(t)
		for _, id := range []string{uuid.NewString(), "not-a-uuid"} {
			if _, err := s.GetListing(ctx, All, id); !errors.Is(err, ErrNotFound) {
				t.Errorf("get %s: %v", id, err)
			}
			if _, err := s.UpdateListing(ctx, All, id, func(*domain.Listing) (*audit.Event, error) { return nil, nil }); !errors.Is(err, ErrNotFound) {
				t.Errorf("update %s: %v", id, err)
			}
		}
	})
}
```

Create `services/property-go/internal/store/memory_test.go`:

```go
package store

import (
	"testing"

	"brokerflow/platform/observability/audit"
)

func TestMemoryStore(t *testing.T) {
	runStoreContract(t, func(*testing.T) (Store, func() []audit.Event) {
		m := NewMemory()
		return m, m.AuditEvents
	})
}
```

Create `services/property-go/internal/store/postgres_test.go`:

```go
package store

import (
	"context"
	"fmt"
	"testing"
	"time"

	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/platform/observability/testsupport"
	"brokerflow/property-go/migrations"
)

// TestPostgresStore runs the store contract against Postgres 16 in a Testcontainers container.
// Each subtest migrates a throwaway schema in the same container.
func TestPostgresStore(t *testing.T) {
	base := testsupport.PostgresURL(t)
	ctx := context.Background()
	runStoreContract(t, func(t *testing.T) (Store, func() []audit.Event) {
		url := testsupport.NewSchema(t, base, fmt.Sprintf("property_test_%d", time.Now().UnixNano()))
		if err := observability.Migrate(ctx, url, migrations.FS); err != nil {
			t.Fatal(err)
		}
		pool, err := observability.OpenDB(ctx, url)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		events := func() []audit.Event {
			var got []audit.Event
			if _, err := (audit.PostgresOutbox{Pool: pool}).Claim(ctx, 1000, func(e []audit.Event) (audit.Result, error) {
				got = e
				return audit.Result{}, nil
			}); err != nil {
				t.Fatal(err)
			}
			return got
		}
		return NewPostgres(pool), events
	})
}
```

- [ ] **Step 4: Run them to make sure they fail**

Run: `source "…/env.sh" && cd services/property-go && go test ./internal/store/`
Expected: FAIL, `undefined: Store` (and more).

- [ ] **Step 5: Write the port**

Create `services/property-go/internal/store/store.go`:

```go
// Package store persists properties, their listings and the offers on them. Postgres is used in production;
// Memory backs fast tests. Both pass the same contract (contract_test.go).
package store

import (
	"context"
	"errors"
	"strings"

	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// ErrNotFound is returned when a listing or offer does not exist or is outside the caller's scope.
var ErrNotFound = errors.New("listing not found")

// Scope limits which listings a caller may read or change. With Own set, only listings whose agent has Email
// are visible; an empty Email then matches nothing. Listings outside the scope behave as missing.
type Scope struct {
	Own   bool
	Email string
}

// All is the unrestricted scope.
var All = Scope{}

// Allows reports whether l is inside the scope.
func (s Scope) Allows(l domain.Listing) bool {
	if !s.Own {
		return true
	}
	email := strings.TrimSpace(s.Email)
	return email != "" && strings.EqualFold(l.Agent.Email, email)
}

// Filter narrows ListListings. Zero values mean "any"; Query matches the address, city, ZIP code or agent name.
type Filter struct {
	Status domain.ListingStatus
	Query  string
}

// Store is the persistence port of property-go.
type Store interface {
	// CreateListing inserts the property, its listing and event in one database transaction.
	CreateListing(ctx context.Context, l domain.Listing, event audit.Event) error
	// GetListing returns a listing in scope with its offers, newest first.
	GetListing(ctx context.Context, scope Scope, id string) (domain.Listing, error)
	// ListListings returns one page (1-based), newest first, and the total; the listings carry OfferCount, not Offers.
	ListListings(ctx context.Context, scope Scope, f Filter, page, size int) ([]domain.Listing, int, error)
	// UpdateListing locks a listing in scope and lets fn change it and its offers. fn returns the change's audit
	// event, or nil when nothing changed; the listing, its offers and the event are saved in one database transaction.
	UpdateListing(ctx context.Context, scope Scope, id string, fn func(*domain.Listing) (*audit.Event, error)) (domain.Listing, error)
	// ListingOfOffer returns the id of the listing the offer was made on.
	ListingOfOffer(ctx context.Context, offerID string) (string, error)
	// AcceptedOffers returns one page of accepted offers on listings in scope, most recently accepted first, and the total.
	AcceptedOffers(ctx context.Context, scope Scope, page, size int) ([]domain.OfferWithListing, int, error)
}
```

- [ ] **Step 6: Write the memory store**

Create `services/property-go/internal/store/memory.go`:

```go
package store

import (
	"context"
	"slices"
	"strings"
	"sync"

	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// Memory is an in-process Store for tests.
type Memory struct {
	mu       sync.Mutex
	listings map[string]domain.Listing
	order    []string
	events   []audit.Event
}

func NewMemory() *Memory {
	return &Memory{listings: map[string]domain.Listing{}}
}

func (m *Memory) CreateListing(_ context.Context, l domain.Listing, event audit.Event) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	l = clone(l)
	l.OfferCount = len(l.Offers)
	m.listings[l.ID] = l
	m.order = append(m.order, l.ID)
	m.events = append(m.events, event)
	return nil
}

func (m *Memory) GetListing(_ context.Context, scope Scope, id string) (domain.Listing, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	l, ok := m.listings[id]
	if !ok || !scope.Allows(l) {
		return domain.Listing{}, ErrNotFound
	}
	return clone(l), nil
}

func (m *Memory) ListListings(_ context.Context, scope Scope, f Filter, page, size int) ([]domain.Listing, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []domain.Listing
	for i := len(m.order) - 1; i >= 0; i-- {
		if l := m.listings[m.order[i]]; scope.Allows(l) && matches(l, f) {
			l.Offers = nil
			matched = append(matched, l)
		}
	}
	start := min((page-1)*size, len(matched))
	end := min(start+size, len(matched))
	return matched[start:end], len(matched), nil
}

func (m *Memory) UpdateListing(_ context.Context, scope Scope, id string, fn func(*domain.Listing) (*audit.Event, error)) (domain.Listing, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	stored, ok := m.listings[id]
	if !ok || !scope.Allows(stored) {
		return domain.Listing{}, ErrNotFound
	}
	l := clone(stored)
	event, err := fn(&l)
	if err != nil {
		return domain.Listing{}, err
	}
	l.OfferCount = len(l.Offers)
	if event != nil {
		m.listings[id] = clone(l)
		m.events = append(m.events, *event)
	}
	return l, nil
}

func (m *Memory) ListingOfOffer(_ context.Context, offerID string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, l := range m.listings {
		if _, ok := l.Offer(offerID); ok {
			return id, nil
		}
	}
	return "", ErrNotFound
}

func (m *Memory) AcceptedOffers(_ context.Context, scope Scope, page, size int) ([]domain.OfferWithListing, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var accepted []domain.OfferWithListing
	for _, l := range m.listings {
		if !scope.Allows(l) {
			continue
		}
		for _, o := range l.Offers {
			if o.Status == domain.Accepted {
				listing := l
				listing.Offers = nil
				accepted = append(accepted, domain.OfferWithListing{Offer: o, Listing: listing})
			}
		}
	}
	slices.SortFunc(accepted, func(a, b domain.OfferWithListing) int {
		if c := b.Offer.DecidedAt.Compare(*a.Offer.DecidedAt); c != 0 {
			return c
		}
		return strings.Compare(a.Offer.ID, b.Offer.ID)
	})
	start := min((page-1)*size, len(accepted))
	end := min(start+size, len(accepted))
	return accepted[start:end], len(accepted), nil
}

// AuditEvents returns the audit events recorded so far (tests).
func (m *Memory) AuditEvents() []audit.Event {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.events)
}

func matches(l domain.Listing, f Filter) bool {
	if f.Status != "" && l.Status != f.Status {
		return false
	}
	q := strings.ToLower(strings.TrimSpace(f.Query))
	if q == "" {
		return true
	}
	for _, field := range []string{l.Property.Address, l.Property.City, l.Property.PostalCode, l.Agent.Name} {
		if strings.Contains(strings.ToLower(field), q) {
			return true
		}
	}
	return false
}

func clone(l domain.Listing) domain.Listing {
	l.Offers = slices.Clone(l.Offers)
	return l
}
```

An accepted offer always has `DecidedAt` (`domain.Accept` sets it), so the sort can dereference it.

- [ ] **Step 7: Write the Postgres store**

Create `services/property-go/internal/store/postgres.go`:

```go
package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// Postgres stores listings in the service's own schema (selected by the role's search_path).
type Postgres struct {
	pool *pgxpool.Pool
}

func NewPostgres(pool *pgxpool.Pool) *Postgres { return &Postgres{pool: pool} }

const selectListings = `SELECT l.id::text, p.id::text, p.address, p.city, p.state, p.postal_code, p.property_type,
	p.bedrooms, p.bathrooms::float8, p.square_feet, l.agent_id, l.agent_name, l.agent_email, l.office,
	l.seller_name, coalesce(l.seller_email, ''), l.list_price_minor, l.status, l.created_at, l.published_at,
	(SELECT count(*) FROM offers c WHERE c.listing_id = l.id)
	FROM listings l JOIN properties p ON p.id = l.property_id`

const selectOffers = `SELECT id::text, listing_id::text, buyer_name, coalesce(buyer_email, ''), amount_minor, status,
	received_at, decided_at, coalesce(decision_reason, '') FROM offers`

func (p *Postgres) CreateListing(ctx context.Context, l domain.Listing, event audit.Event) error {
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		pr := l.Property
		if _, err := tx.Exec(ctx, `INSERT INTO properties
			(id, address, city, state, postal_code, property_type, bedrooms, bathrooms, square_feet, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
			pr.ID, pr.Address, pr.City, pr.State, pr.PostalCode, string(pr.Type), pr.Bedrooms, pr.Bathrooms, pr.SquareFeet, l.CreatedAt); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO listings
			(id, property_id, agent_id, agent_name, agent_email, office, seller_name, seller_email, status, list_price_minor, currency, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, NULLIF($8, ''), $9, $10, $11, $12)`,
			l.ID, pr.ID, l.Agent.ID, l.Agent.Name, l.Agent.Email, l.Agent.Office, l.Seller.Name, l.Seller.Email,
			string(l.Status), l.ListPriceCents, domain.Currency, l.CreatedAt); err != nil {
			return err
		}
		return audit.Record(ctx, tx, event)
	})
	if err != nil {
		return fmt.Errorf("insert listing: %w", err)
	}
	return nil
}

func (p *Postgres) GetListing(ctx context.Context, scope Scope, id string) (domain.Listing, error) {
	return getListing(ctx, p.pool, scope, id)
}

// scopeCondition is the SQL form of Scope.Allows for a query over "listings l".
// It appends its parameter to args and returns the condition.
func scopeCondition(scope Scope, args *[]any) string {
	if !scope.Own {
		return "TRUE"
	}
	email := strings.TrimSpace(scope.Email)
	if email == "" {
		return "FALSE"
	}
	*args = append(*args, email)
	return fmt.Sprintf("lower(l.agent_email) = lower($%d)", len(*args))
}

func (p *Postgres) ListListings(ctx context.Context, scope Scope, f Filter, page, size int) ([]domain.Listing, int, error) {
	args := []any{}
	where := []string{scopeCondition(scope, &args)}
	if f.Status != "" {
		args = append(args, string(f.Status))
		where = append(where, fmt.Sprintf("l.status = $%d", len(args)))
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		args = append(args, "%"+q+"%")
		n := len(args)
		where = append(where, fmt.Sprintf("(p.address ILIKE $%d OR p.city ILIKE $%d OR p.postal_code ILIKE $%d OR l.agent_name ILIKE $%d)", n, n, n, n))
	}
	cond := strings.Join(where, " AND ")

	var total int
	if err := p.pool.QueryRow(ctx, "SELECT count(*) FROM listings l JOIN properties p ON p.id = l.property_id WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count listings: %w", err)
	}
	args = append(args, size, (page-1)*size)
	rows, err := p.pool.Query(ctx, fmt.Sprintf("%s WHERE %s ORDER BY l.created_at DESC, l.id LIMIT $%d OFFSET $%d",
		selectListings, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list listings: %w", err)
	}
	listings, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Listing, error) { return scanListing(row) })
	return listings, total, err
}

func (p *Postgres) UpdateListing(ctx context.Context, scope Scope, id string, fn func(*domain.Listing) (*audit.Event, error)) (domain.Listing, error) {
	if uuid.Validate(id) != nil {
		return domain.Listing{}, ErrNotFound
	}
	var result domain.Listing
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		// Lock the listing first, so two people deciding offers on it take turns.
		if _, err := tx.Exec(ctx, `SELECT 1 FROM listings WHERE id = $1 FOR UPDATE`, id); err != nil {
			return err
		}
		l, err := getListing(ctx, tx, scope, id)
		if err != nil {
			return err
		}
		event, err := fn(&l)
		if err != nil {
			return err
		}
		result = l
		if event == nil {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE listings SET status = $2, published_at = $3 WHERE id = $1`,
			l.ID, string(l.Status), l.PublishedAt); err != nil {
			return err
		}
		for _, o := range l.Offers {
			if _, err := tx.Exec(ctx, `INSERT INTO offers
				(id, listing_id, buyer_name, buyer_email, amount_minor, currency, status, received_at, decided_at, decision_reason)
				VALUES ($1, $2, $3, NULLIF($4, ''), $5, $6, $7, $8, $9, NULLIF($10, ''))
				ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, decided_at = EXCLUDED.decided_at,
					decision_reason = EXCLUDED.decision_reason`,
				o.ID, l.ID, o.Buyer.Name, o.Buyer.Email, o.AmountCents, domain.Currency, string(o.Status),
				o.ReceivedAt, o.DecidedAt, o.DecisionReason); err != nil {
				return err
			}
		}
		return audit.Record(ctx, tx, *event)
	})
	if err != nil {
		return domain.Listing{}, err
	}
	result.OfferCount = len(result.Offers)
	return result, nil
}

func (p *Postgres) ListingOfOffer(ctx context.Context, offerID string) (string, error) {
	if uuid.Validate(offerID) != nil {
		return "", ErrNotFound
	}
	var id string
	err := p.pool.QueryRow(ctx, `SELECT listing_id::text FROM offers WHERE id = $1`, offerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("listing of offer: %w", err)
	}
	return id, nil
}

func (p *Postgres) AcceptedOffers(ctx context.Context, scope Scope, page, size int) ([]domain.OfferWithListing, int, error) {
	args := []any{}
	cond := "o.status = 'accepted' AND " + scopeCondition(scope, &args)
	var total int
	if err := p.pool.QueryRow(ctx, "SELECT count(*) FROM offers o JOIN listings l ON l.id = o.listing_id WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count accepted offers: %w", err)
	}
	args = append(args, size, (page-1)*size)
	rows, err := p.pool.Query(ctx, fmt.Sprintf(`SELECT o.id::text, o.listing_id::text FROM offers o JOIN listings l ON l.id = o.listing_id
		WHERE %s ORDER BY o.decided_at DESC, o.id LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list accepted offers: %w", err)
	}
	type pair struct{ offerID, listingID string }
	pairs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (pair, error) {
		var found pair
		err := row.Scan(&found.offerID, &found.listingID)
		return found, err
	})
	if err != nil {
		return nil, 0, err
	}
	out := make([]domain.OfferWithListing, 0, len(pairs))
	for _, pr := range pairs {
		l, err := getListing(ctx, p.pool, All, pr.listingID) // already filtered by scope above
		if err != nil {
			return nil, 0, err
		}
		o, _ := l.Offer(pr.offerID)
		l.Offers = nil
		out = append(out, domain.OfferWithListing{Offer: o, Listing: l})
	}
	return out, total, nil
}

type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func getListing(ctx context.Context, q querier, scope Scope, id string) (domain.Listing, error) {
	if uuid.Validate(id) != nil {
		return domain.Listing{}, ErrNotFound
	}
	l, err := scanListing(q.QueryRow(ctx, selectListings+` WHERE l.id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Listing{}, ErrNotFound
	}
	if err != nil {
		return domain.Listing{}, fmt.Errorf("get listing: %w", err)
	}
	if !scope.Allows(l) {
		return domain.Listing{}, ErrNotFound
	}
	rows, err := q.Query(ctx, selectOffers+` WHERE listing_id = $1 ORDER BY received_at DESC, id`, id)
	if err != nil {
		return domain.Listing{}, fmt.Errorf("get offers: %w", err)
	}
	l.Offers, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Offer, error) {
		var o domain.Offer
		var status string
		err := row.Scan(&o.ID, &o.ListingID, &o.Buyer.Name, &o.Buyer.Email, &o.AmountCents, &status, &o.ReceivedAt, &o.DecidedAt, &o.DecisionReason)
		o.Status = domain.OfferStatus(status)
		return o, err
	})
	return l, err
}

// row is a pgx.Row or a pgx.CollectableRow.
type row interface {
	Scan(dest ...any) error
}

func scanListing(r row) (domain.Listing, error) {
	var l domain.Listing
	var typ, status string
	err := r.Scan(&l.ID, &l.Property.ID, &l.Property.Address, &l.Property.City, &l.Property.State, &l.Property.PostalCode, &typ,
		&l.Property.Bedrooms, &l.Property.Bathrooms, &l.Property.SquareFeet, &l.Agent.ID, &l.Agent.Name, &l.Agent.Email, &l.Agent.Office,
		&l.Seller.Name, &l.Seller.Email, &l.ListPriceCents, &status, &l.CreatedAt, &l.PublishedAt, &l.OfferCount)
	l.Property.Type, l.Status = domain.PropertyType(typ), domain.ListingStatus(status)
	return l, err
}
```

- [ ] **Step 8: Make uuid a direct dependency and run the store tests**

Run: `source "…/env.sh" && cd services/property-go && go mod tidy && go test -cover ./internal/store/ ./migrations/`
Expected: PASS for both `TestMemoryStore` and `TestPostgresStore`.

- [ ] **Step 9: Exclude the Postgres file from the gate when containers are skipped, and run everything**

In `services/property-go/package.json`, change the `test` script to:

```json
"test": "go test -coverprofile=coverage.out ./... && node ../../tools/go-coverage-gate.mjs coverage.out 80 --critical internal/domain=90 --integration postgres.go"
```

Run: `source "…/env.sh" && npm test -w @brokerflow/property-go && npm run lint -w @brokerflow/property-go`
Expected: PASS, and lint reports nothing.

- [ ] **Step 10: Commit**

```bash
git add services/property-go/migrations services/property-go/internal/store services/property-go/package.json \
  services/property-go/go.mod services/property-go/go.sum
git commit -m "feat(property-go): store listings and offers, with an audit outbox

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: property-go — the PropertyService operations

**Files:**
- Modify: `contracts/thrift/property.thrift`; regenerate `contracts/{go,node,python,json}`
- Create: `services/property-go/internal/handler/agents.go`, `agents_test.go`, `mapping.go`, `convert.go`
- Modify: `services/property-go/internal/handler/handler.go`, `handler_test.go`
- Modify: `services/property-go/cmd/property-go/main.go`
- Modify: `compose.yaml` (property-go environment)

**Interfaces:**
- Consumes: `domain` (Task 5), `store` (Task 6), `backoffice.Agent` (Task 4) and `observability.DependencyError` (Task 1).
- Produces (Go, `brokerflow/contracts/gen/property`):
  - **Enums:** `PropertyType_SINGLE_FAMILY|CONDO|TOWNHOUSE|MULTI_FAMILY|LAND`, `ListingStatus_DRAFT|ACTIVE|UNDER_CONTRACT` and `OfferStatus_RECEIVED|ACCEPTED|REJECTED`.
  - **Records:**
    - `Property{ID, Address, City, State, PostalCode string; Type PropertyType; Bedrooms *int32; Bathrooms *float64; SquareFeet *int32}`, `Party{Name string; Email *string}` and `ListingAgent{AgentId, Name, Email, Office string}`.
    - `Offer{ID, ListingId string; Buyer *Party; Amount *common.Money; Status OfferStatus; ReceivedAt string; DecidedAt, DecisionReason *string}`.
    - `Listing{ID string; Property *Property; Agent *ListingAgent; Seller *Party; ListPrice *common.Money; Status ListingStatus; OfferCount int32; CreatedAt string; PublishedAt *string; Offers []*Offer}`.
    - `OfferWithListing{Offer *Offer; Listing *Listing}`, `OfferPage{Items []*OfferWithListing; Page *common.PageInfo}` and `ListingPage{Items []*Listing; Page *common.PageInfo}`.
  - **Requests:** `RegisterPropertyRequest{...; Seller *Party; ListPrice *common.Money; AgentEmail string}`, `RecordOfferRequest{ListingId string; Buyer *Party; Amount *common.Money}` and `ListingFilter{Status *ListingStatus; Query *string}`.
  - **Service:** the `PropertyService` methods below.
- Produces (handler):
  - `type Agents interface { FindByEmail(ctx, rc *common.RequestContext, email string) (*backoffice.Agent, error) }`
  - `BackofficeAgents{Caller *observability.ThriftCaller}`
  - `handler.New(s store.Store, agents Agents, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler`
- Produces (Node): `property.Property`, `property.Party`, `property.ListingAgent`, `property.Offer`, `property.Listing`, `property.RegisterPropertyRequest`, `property.RecordOfferRequest`, `property.ListingFilter`, `property.ListingPage`, `property.OfferWithListing`, `property.OfferPage` and the three enums. Also `PropertyService.Client` with the methods in camelCase.

- [ ] **Step 1: Write the IDL**

Replace `contracts/thrift/property.thrift` with:

```thrift
// Property & Listings (Go): property records, listings, showings and offers.
// Owned records: Property, Listing, Showing, Offer.
// Phase 2, slice 2: registering properties, publishing listings and deciding offers (demo steps 3-6).

include "common.thrift"

namespace go property
namespace py brokerflow_contracts.property

enum PropertyType {
  SINGLE_FAMILY = 1
  CONDO = 2
  TOWNHOUSE = 3
  MULTI_FAMILY = 4
  LAND = 5
}

enum ListingStatus {
  DRAFT = 1
  ACTIVE = 2
  UNDER_CONTRACT = 3
}

enum OfferStatus {
  RECEIVED = 1
  ACCEPTED = 2
  REJECTED = 3
}

struct Property {
  1: required string id
  2: required string address
  3: required string city
  4: required string state             // two letters
  5: required string postalCode        // five digits
  6: required PropertyType type
  7: optional i32 bedrooms
  8: optional double bathrooms         // whole or half
  9: optional i32 squareFeet
}

/** A buyer or a seller. */
struct Party {
  1: required string name
  2: optional string email
}

/** The agent's record in backoffice-go, copied when the property is registered. */
struct ListingAgent {
  1: required string agentId
  2: required string name
  3: required string email
  4: required string office
}

struct Offer {
  1: required string id
  2: required string listingId
  3: required Party buyer
  4: required common.Money amount
  5: required OfferStatus status
  6: required string receivedAt        // RFC 3339
  7: optional string decidedAt         // RFC 3339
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
  8: required string createdAt         // RFC 3339
  9: optional string publishedAt       // RFC 3339
  /** Newest first. Filled by getListing and the operations that change a listing; empty in lists. */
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
  /** The listing agent's email. With "own" scope it must be the caller's. */
  11: required string agentEmail
}

struct RecordOfferRequest {
  1: required string listingId
  2: required Party buyer
  3: required common.Money amount
}

struct ListingFilter {
  1: optional ListingStatus status
  2: optional string query             // matches the address, city, ZIP code or agent name
}

struct ListingPage {
  1: required list<Listing> items
  2: required common.PageInfo page
}

/** An offer with its listing; the listing's offers list is empty. */
struct OfferWithListing {
  1: required Offer offer
  2: required Listing listing
}

struct OfferPage {
  1: required list<OfferWithListing> items
  2: required common.PageInfo page
}

/**
 * With "own" scope (agents), only listings whose agent has the caller's email exist; others answer NotFound.
 * Registering and publishing read the agent from backoffice-go and answer Unavailable when it does not answer.
 */
service PropertyService extends common.HealthService {
  /** Saves a Draft listing. An unknown listing agent is a field error on agentEmail. */
  Listing registerProperty(1: common.RequestContext rc, 2: RegisterPropertyRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Unavailable unavailable)

  /** Newest first. */
  ListingPage listListings(1: common.RequestContext rc, 2: ListingFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)

  Listing getListing(1: common.RequestContext rc, 2: string listingId) throws (1: common.NotFound notFound)

  /** Draft -> Active, when backoffice-go says the listing agent may list. */
  Listing publishListing(1: common.RequestContext rc, 2: string listingId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  /** On an Active listing only. */
  Listing recordOffer(1: common.RequestContext rc, 2: RecordOfferRequest req)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)

  /** The listing goes under contract; its other received offers are rejected ("Another offer was accepted"). */
  Listing acceptOffer(1: common.RequestContext rc, 2: string offerId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /** With a reason of 1-500 characters. */
  Listing rejectOffer(1: common.RequestContext rc, 2: string offerId, 3: string reason)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)

  /** Accepted offers, most recently accepted first. */
  OfferPage listAcceptedOffers(1: common.RequestContext rc, 2: common.PageRequest page)

  OfferWithListing getOffer(1: common.RequestContext rc, 2: string offerId) throws (1: common.NotFound notFound)
}
```

Run: `source "…/env.sh" && npm run codegen && npm run test:contract:static`
Expected: PASS. `cd services/property-go && go build ./...` now fails: `*Handler does not implement property.PropertyService`.

- [ ] **Step 2: Write the failing tests for the backoffice-go adapter**

Create `services/property-go/internal/handler/agents_test.go`:

```go
package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

// stubBackoffice serves only findAgentByEmail; the embedded interface is nil.
type stubBackoffice struct {
	backoffice.BackofficeService
	agent *backoffice.Agent
}

func (s stubBackoffice) FindAgentByEmail(_ context.Context, _ *common.RequestContext, email string) (*backoffice.Agent, error) {
	if s.agent != nil && s.agent.Email == email {
		return s.agent, nil
	}
	return nil, &common.NotFound{Message: "agent not found"}
}

func TestBackofficeAgents(t *testing.T) {
	licensed := agent("Riley Agent", rileyEmail, backoffice.LicenseStatus_VERIFIED)
	opts := observability.Options{Name: "backoffice-go", Version: "test",
		Processor: backoffice.NewBackofficeServiceProcessor(stubBackoffice{agent: licensed})}
	srv := httptest.NewServer(observability.NewHandler(opts))
	agents := BackofficeAgents{Caller: observability.NewThriftCaller(srv.URL+"/thrift", 2*time.Second)}
	ctx := context.Background()

	got, err := agents.FindByEmail(ctx, riley, rileyEmail)
	if err != nil || got.Name != "Riley Agent" || !got.MayList {
		t.Fatalf("found = %+v, %v", got, err)
	}
	var notFound *common.NotFound
	if _, err := agents.FindByEmail(ctx, riley, "nobody@brokerflow.example"); !errors.As(err, &notFound) {
		t.Errorf("unknown agent: %v", err)
	}
	srv.Close()
	var unavailable *common.Unavailable
	if _, err := agents.FindByEmail(ctx, riley, rileyEmail); !errors.As(err, &unavailable) || unavailable.Dependency != "backoffice-go" {
		t.Errorf("backoffice-go stopped: %v", err)
	}
}
```

- [ ] **Step 3: Write the failing handler tests**

Replace `services/property-go/internal/handler/handler_test.go` with:

```go
package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
	"brokerflow/property-go/internal/store"
)

// A fixed "today": the agents' licenses expire in 2028.
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

const rileyEmail = "agent@brokerflow.example"

// fakeAgents stands in for backoffice-go.
type fakeAgents struct {
	agents map[string]*backoffice.Agent
	err    error
	calls  int
}

func (f *fakeAgents) FindByEmail(_ context.Context, _ *common.RequestContext, email string) (*backoffice.Agent, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	if a, ok := f.agents[strings.ToLower(strings.TrimSpace(email))]; ok {
		return a, nil
	}
	return nil, &common.NotFound{Message: "agent not found"}
}

func agent(name, email string, license backoffice.LicenseStatus) *backoffice.Agent {
	return &backoffice.Agent{
		ID: "a-" + strings.Split(email, "@")[0], Name: name, Email: email,
		Office: &backoffice.Office{ID: "o-1", Name: "Downtown", Region: "Central"},
		Status: backoffice.AgentStatus_ACTIVE, CreatedAt: "2027-01-01T00:00:00Z",
		License: &backoffice.License{State: "TX", Number: "TX-" + name[:1], ExpiresOn: "2028-06-30", Status: license},
		MayList: license == backoffice.LicenseStatus_VERIFIED,
	}
}

func newAgents() *fakeAgents {
	return &fakeAgents{agents: map[string]*backoffice.Agent{
		rileyEmail:                 agent("Riley Agent", rileyEmail, backoffice.LicenseStatus_VERIFIED),
		"casey@brokerflow.example": agent("Casey Lister", "casey@brokerflow.example", backoffice.LicenseStatus_VERIFIED),
		"nova@brokerflow.example":  agent("Nova New", "nova@brokerflow.example", backoffice.LicenseStatus_PENDING),
	}}
}

func newClient(t *testing.T, agents Agents) (*property.PropertyServiceClient, *store.Memory) {
	t.Helper()
	mem := store.NewMemory()
	opts := &observability.Options{Name: "property-go", Version: "test"}
	opts.Processor = property.NewPropertyServiceProcessor(New(mem, agents, opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return property.NewPropertyServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil)), mem
}

var (
	riley = &common.RequestContext{RequestId: "req-riley", UserId: "u-agent", Role: "agent", Email: ptr(rileyEmail), Scope: ptr("own")}
	other = &common.RequestContext{RequestId: "req-other", UserId: "u-other", Role: "agent", Email: ptr("other@brokerflow.example"), Scope: ptr("own")}
	staff = &common.RequestContext{RequestId: "req-office", UserId: "u-office", Role: "office_manager", Scope: ptr("all")}
)

func usd(dollars int64) *common.Money { return &common.Money{AmountMinor: dollars * 100, Currency: "USD"} }

func registerRequest(address, agentEmail string) *property.RegisterPropertyRequest {
	beds, baths := int32(3), 2.5
	return &property.RegisterPropertyRequest{
		Address: address, City: "Austin", State: "TX", PostalCode: "78701", Type: property.PropertyType_SINGLE_FAMILY,
		Bedrooms: &beds, Bathrooms: &baths, Seller: &property.Party{Name: "Sam Seller", Email: ptr("sam@example.com")},
		ListPrice: usd(512_000), AgentEmail: agentEmail,
	}
}

func register(t *testing.T, c *property.PropertyServiceClient, rc *common.RequestContext, address, agentEmail string) *property.Listing {
	t.Helper()
	l, err := c.RegisterProperty(context.Background(), rc, registerRequest(address, agentEmail))
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func publish(t *testing.T, c *property.PropertyServiceClient, rc *common.RequestContext, id string) *property.Listing {
	t.Helper()
	l, err := c.PublishListing(context.Background(), rc, id)
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func offerOn(t *testing.T, c *property.PropertyServiceClient, rc *common.RequestContext, listingID, buyer string, dollars int64) *property.Listing {
	t.Helper()
	l, err := c.RecordOffer(context.Background(), rc, &property.RecordOfferRequest{ListingId: listingID, Buyer: &property.Party{Name: buyer}, Amount: usd(dollars)})
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func fieldErrors(err error) map[string]string {
	out := map[string]string{}
	var invalid *common.ValidationError
	if errors.As(err, &invalid) {
		for _, f := range invalid.Fields {
			out[f.Field] = f.Message
		}
	}
	return out
}

func conflictMessage(err error) string {
	var conflict *common.Conflict
	if errors.As(err, &conflict) {
		return conflict.Message
	}
	return ""
}

func isNotFound(err error) bool {
	var notFound *common.NotFound
	return errors.As(err, &notFound)
}

func TestHealth(t *testing.T) {
	c, _ := newClient(t, newAgents())
	got, err := c.Health(context.Background())
	if err != nil || got.Service != "property-go" || got.State != common.HealthState_OK {
		t.Fatalf("health = %+v, %v", got, err)
	}
}

func TestRegisterProperty(t *testing.T) {
	c, mem := newClient(t, newAgents())
	got := register(t, c, riley, "12 Harbour St", " AGENT@brokerflow.example ")
	if got.Status != property.ListingStatus_DRAFT || got.Agent.AgentId != "a-agent" || got.Agent.Name != "Riley Agent" ||
		got.Agent.Office != "Downtown" || got.ListPrice.AmountMinor != 51_200_000 || got.OfferCount != 0 || got.PublishedAt != nil {
		t.Errorf("listing = %+v", got)
	}
	if got.Property.GetBedrooms() != 3 || got.Property.GetBathrooms() != 2.5 || got.Property.SquareFeet != nil || got.Seller.GetEmail() != "sam@example.com" {
		t.Errorf("property = %+v, seller = %+v", got.Property, got.Seller)
	}
	events := mem.AuditEvents()
	if len(events) != 1 {
		t.Fatalf("events = %+v", events)
	}
	if e := events[0]; e.Action != "listing.register" || e.ResourceType != "listing" || e.ResourceID != got.ID ||
		e.Details["address"] != "12 Harbour St, Austin, TX 78701" || e.Details["agent"] != rileyEmail || e.Details["listPrice"] != "$512,000" {
		t.Errorf("event = %+v", e)
	}
}

func TestRegisterProperty_Refusals(t *testing.T) {
	agents := newAgents()
	c, _ := newClient(t, agents)
	ctx := context.Background()

	bad := registerRequest("12 Harbour St", rileyEmail)
	bad.City, bad.PostalCode = "", "787"
	_, err := c.RegisterProperty(ctx, riley, bad)
	if got := fieldErrors(err); got["city"] == "" || got["postalCode"] == "" || agents.calls != 0 {
		t.Errorf("invalid: %v (backoffice-go calls %d)", got, agents.calls)
	}
	_, err = c.RegisterProperty(ctx, riley, registerRequest("12 Harbour St", "casey@brokerflow.example"))
	if fieldErrors(err)["agentEmail"] != "You can only list your own properties." {
		t.Errorf("an agent naming someone else: %v", err)
	}
	_, err = c.RegisterProperty(ctx, staff, registerRequest("12 Harbour St", "nobody@brokerflow.example"))
	if fieldErrors(err)["agentEmail"] != "No onboarded agent has this email." {
		t.Errorf("unknown agent: %v", err)
	}
	if l := register(t, c, staff, "3 Pine Rd", "nova@brokerflow.example"); l.Status != property.ListingStatus_DRAFT {
		t.Errorf("a draft for an unverified agent: %+v", l)
	}
	agents.err = &common.Unavailable{Message: "backoffice-go did not answer", Dependency: "backoffice-go"}
	var unavailable *common.Unavailable
	if _, err := c.RegisterProperty(ctx, riley, registerRequest("12 Harbour St", rileyEmail)); !errors.As(err, &unavailable) ||
		unavailable.Dependency != "backoffice-go" {
		t.Errorf("backoffice-go down: %v", err)
	}
}

func TestPublishListing(t *testing.T) {
	agents := newAgents()
	c, mem := newClient(t, agents)
	ctx := context.Background()

	l := register(t, c, riley, "12 Harbour St", rileyEmail)
	callsBefore := agents.calls
	if _, err := c.PublishListing(ctx, other, l.ID); !isNotFound(err) || agents.calls != callsBefore {
		t.Errorf("another agent's listing: %v (backoffice-go calls %d)", err, agents.calls-callsBefore)
	}
	got := publish(t, c, riley, l.ID)
	if got.Status != property.ListingStatus_ACTIVE || got.PublishedAt == nil {
		t.Errorf("published = %+v", got)
	}
	if events := mem.AuditEvents(); events[len(events)-1].Action != "listing.publish" {
		t.Errorf("events = %+v", events)
	}
	if _, err := c.PublishListing(ctx, riley, l.ID); conflictMessage(err) != "Only a draft listing can be published." {
		t.Errorf("publishing twice: %v", err)
	}

	unverified := register(t, c, staff, "3 Pine Rd", "nova@brokerflow.example")
	if _, err := c.PublishListing(ctx, staff, unverified.ID); conflictMessage(err) != "Nova New's license is not verified." {
		t.Errorf("unverified agent: %v", err)
	}
	agents.err = &common.Unavailable{Message: "backoffice-go did not answer", Dependency: "backoffice-go"}
	var unavailable *common.Unavailable
	if _, err := c.PublishListing(ctx, staff, unverified.ID); !errors.As(err, &unavailable) {
		t.Errorf("backoffice-go down: %v", err)
	}
	if still, _ := c.GetListing(ctx, staff, unverified.ID); still.Status != property.ListingStatus_DRAFT {
		t.Errorf("a refused listing changed: %+v", still)
	}
	if _, err := c.PublishListing(ctx, staff, "not-a-uuid"); !isNotFound(err) {
		t.Errorf("malformed id: %v", err)
	}
}

func TestOffers(t *testing.T) {
	c, mem := newClient(t, newAgents())
	ctx := context.Background()
	l := register(t, c, riley, "12 Harbour St", rileyEmail)

	draftOffer := &property.RecordOfferRequest{ListingId: l.ID, Buyer: &property.Party{Name: "Alex Buyer"}, Amount: usd(500_000)}
	if _, err := c.RecordOffer(ctx, riley, draftOffer); conflictMessage(err) != "This listing is not active." {
		t.Errorf("offer on a draft: %v", err)
	}
	publish(t, c, riley, l.ID)
	if _, err := c.RecordOffer(ctx, riley, &property.RecordOfferRequest{ListingId: l.ID, Buyer: &property.Party{Name: ""}, Amount: usd(0)}); len(fieldErrors(err)) != 2 {
		t.Errorf("invalid offer: %v", err)
	}
	offerOn(t, c, riley, l.ID, "Alex Buyer", 500_000)
	withTwo := offerOn(t, c, riley, l.ID, "Blake Buyer", 505_000)
	if withTwo.OfferCount != 2 || len(withTwo.Offers) != 2 || withTwo.Offers[0].Buyer.Name != "Blake Buyer" {
		t.Fatalf("offers = %+v", withTwo.Offers)
	}
	alex, blake := withTwo.Offers[1], withTwo.Offers[0]

	accepted, err := c.AcceptOffer(ctx, riley, alex.ID)
	if err != nil || accepted.Status != property.ListingStatus_UNDER_CONTRACT {
		t.Fatalf("accept = %+v, %v", accepted, err)
	}
	for _, o := range accepted.Offers {
		switch o.ID {
		case alex.ID:
			if o.Status != property.OfferStatus_ACCEPTED || o.DecidedAt == nil {
				t.Errorf("accepted offer = %+v", o)
			}
		case blake.ID:
			if o.Status != property.OfferStatus_REJECTED || o.GetDecisionReason() != "Another offer was accepted" {
				t.Errorf("other offer = %+v", o)
			}
		}
	}
	events := mem.AuditEvents()
	if e := events[len(events)-1]; e.Action != "offer.accept" || e.Details["rejectedOffers"] != "1" || e.Details["buyer"] != "Alex Buyer" ||
		e.Details["amount"] != "$500,000" || e.Details["offerId"] != alex.ID {
		t.Errorf("event = %+v", e)
	}
	if _, err := c.AcceptOffer(ctx, riley, blake.ID); conflictMessage(err) != "This listing is not active." {
		t.Errorf("accepting under contract: %v", err)
	}
	if _, err := c.AcceptOffer(ctx, riley, "6f1c2a4e-0000-4000-8000-000000000009"); !isNotFound(err) {
		t.Errorf("unknown offer: %v", err)
	}
	if _, err := c.AcceptOffer(ctx, other, alex.ID); !isNotFound(err) {
		t.Errorf("another agent's offer: %v", err)
	}
}

func TestRejectOffer(t *testing.T) {
	c, mem := newClient(t, newAgents())
	ctx := context.Background()
	l := register(t, c, riley, "12 Harbour St", rileyEmail)
	publish(t, c, riley, l.ID)
	offer := offerOn(t, c, riley, l.ID, "Alex Buyer", 400_000).Offers[0]

	if _, err := c.RejectOffer(ctx, riley, offer.ID, " "); fieldErrors(err)["reason"] != "Give a reason." {
		t.Errorf("blank reason: %v", err)
	}
	got, err := c.RejectOffer(ctx, riley, offer.ID, "Too low")
	if err != nil || got.Status != property.ListingStatus_ACTIVE || got.Offers[0].Status != property.OfferStatus_REJECTED ||
		got.Offers[0].GetDecisionReason() != "Too low" {
		t.Fatalf("reject = %+v, %v", got, err)
	}
	if _, err := c.RejectOffer(ctx, riley, offer.ID, "again"); conflictMessage(err) != "This offer has already been decided." {
		t.Errorf("rejecting twice: %v", err)
	}
	events := mem.AuditEvents()
	if e := events[len(events)-1]; e.Action != "offer.reject" || e.Details["reason"] != "Too low" {
		t.Errorf("event = %+v", e)
	}
}

func TestAcceptedOffers(t *testing.T) {
	c, _ := newClient(t, newAgents())
	ctx := context.Background()
	acceptOne := func(rc *common.RequestContext, address, agentEmail string) *property.Offer {
		l := register(t, c, rc, address, agentEmail)
		publish(t, c, rc, l.ID)
		o := offerOn(t, c, rc, l.ID, "Buyer of "+address, 300_000).Offers[0]
		if _, err := c.AcceptOffer(ctx, rc, o.ID); err != nil {
			t.Fatal(err)
		}
		return o
	}
	mine := acceptOne(riley, "1 Oak Ave", rileyEmail)
	acceptOne(staff, "2 Elm St", "casey@brokerflow.example")

	all, err := c.ListAcceptedOffers(ctx, staff, nil)
	if err != nil || all.Page.Total != 2 || len(all.Items) != 2 {
		t.Fatalf("accepted = %+v, %v", all, err)
	}
	for _, item := range all.Items {
		if item.Offer.Status != property.OfferStatus_ACCEPTED || len(item.Listing.Offers) != 0 || item.Listing.Property == nil {
			t.Errorf("item = %+v", item)
		}
	}
	own, _ := c.ListAcceptedOffers(ctx, riley, nil)
	if own.Page.Total != 1 || own.Items[0].Offer.ID != mine.ID {
		t.Errorf("own accepted = %+v", own)
	}
	got, err := c.GetOffer(ctx, staff, mine.ID)
	if err != nil || got.Offer.ID != mine.ID || got.Listing.Property.Address != "1 Oak Ave" || got.Listing.Agent.Email != rileyEmail {
		t.Errorf("get offer = %+v, %v", got, err)
	}
	if _, err := c.GetOffer(ctx, other, mine.ID); !isNotFound(err) {
		t.Errorf("another agent's offer: %v", err)
	}
	if _, err := c.GetOffer(ctx, staff, "not-a-uuid"); !isNotFound(err) {
		t.Errorf("malformed id: %v", err)
	}
}

func TestListListings(t *testing.T) {
	c, _ := newClient(t, newAgents())
	ctx := context.Background()
	oak := register(t, c, riley, "1 Oak Ave", rileyEmail)
	register(t, c, riley, "2 Elm St", rileyEmail)
	pine := register(t, c, staff, "3 Pine Rd", "casey@brokerflow.example")
	publish(t, c, riley, oak.ID)

	if mine, _ := c.ListListings(ctx, riley, nil, nil); mine.Page.Total != 2 {
		t.Errorf("own listings = %d", mine.Page.Total)
	}
	all, err := c.ListListings(ctx, staff, nil, nil)
	if err != nil || all.Page.Total != 3 || all.Items[0].ID != pine.ID {
		t.Errorf("all listings = %+v, %v", all, err)
	}
	active := property.ListingStatus_ACTIVE
	if got, _ := c.ListListings(ctx, staff, &property.ListingFilter{Status: &active}, nil); got.Page.Total != 1 || got.Items[0].ID != oak.ID {
		t.Errorf("active = %+v", got)
	}
	query := "pine"
	if got, _ := c.ListListings(ctx, staff, &property.ListingFilter{Query: &query}, nil); got.Page.Total != 1 {
		t.Errorf("by text = %+v", got)
	}
	unknown := property.ListingStatus(9)
	if got, _ := c.ListListings(ctx, staff, &property.ListingFilter{Status: &unknown}, nil); got.Page.Total != 0 || len(got.Items) != 0 {
		t.Errorf("unknown status = %+v", got)
	}
	if _, err := c.GetListing(ctx, riley, pine.ID); !isNotFound(err) {
		t.Errorf("another agent's listing: %v", err)
	}
}
```

Run: `source "…/env.sh" && cd services/property-go && go test ./internal/handler/`
Expected: FAIL to compile, because `New`, `Agents` and `BackofficeAgents` are missing.

- [ ] **Step 4: Write the backoffice-go adapter**

Create `services/property-go/internal/handler/agents.go`:

```go
package handler

import (
	"context"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

// Agents finds listing agents in backoffice-go. It answers the agent, common.NotFound, or
// common.Unavailable when backoffice-go does not answer (ADR-010).
type Agents interface {
	FindByEmail(ctx context.Context, rc *common.RequestContext, email string) (*backoffice.Agent, error)
}

// BackofficeAgents calls backoffice-go over Thrift, forwarding the caller's RequestContext.
type BackofficeAgents struct {
	Caller *observability.ThriftCaller
}

func (b BackofficeAgents) FindByEmail(ctx context.Context, rc *common.RequestContext, email string) (*backoffice.Agent, error) {
	trans, err := b.Caller.Transport(ctx)
	if err != nil {
		return nil, observability.DependencyError("backoffice-go", err)
	}
	defer func() { _ = trans.Close() }()
	agent, err := backoffice.NewBackofficeServiceClientFactory(trans, observability.BinaryProtocol).FindAgentByEmail(ctx, rc, email)
	if err != nil {
		return nil, observability.DependencyError("backoffice-go", err)
	}
	return agent, nil
}
```

- [ ] **Step 5: Write the conversions**

Create `services/property-go/internal/handler/convert.go`:

```go
package handler

import (
	"math"
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/property-go/internal/store"
)

const maxPageSize = 100

// pageOf reads a page request: the page from 1, the size from 1 to 100 (default 20).
func pageOf(page *common.PageRequest) (int, int) {
	p, size := 1, 20
	if page != nil {
		p, size = int(page.Page), int(page.PageSize)
	}
	return max(p, 1), min(max(size, 1), maxPageSize)
}

// count32 converts a count to Thrift's i32, saturating instead of wrapping.
func count32(n int) int32 {
	if n < 0 {
		return 0
	}
	if n > math.MaxInt32 {
		return math.MaxInt32
	}
	return int32(n)
}

func int32Of(n *int) *int32 {
	if n == nil {
		return nil
	}
	v := count32(*n)
	return &v
}

func intOf(n *int32) *int {
	if n == nil {
		return nil
	}
	v := int(*n)
	return &v
}

func ptr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func rfc3339(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// scopeOf reads the caller's resource scope from the request context. The gateway sets it from the
// permission matrix. Absent or "all" is unrestricted; any other value fails closed to "own".
func scopeOf(rc *common.RequestContext) store.Scope {
	if rc == nil {
		return store.All
	}
	switch rc.GetScope() {
	case "", "all":
		return store.All
	default:
		return store.Scope{Own: true, Email: rc.GetEmail()}
	}
}
```

Create `services/property-go/internal/handler/mapping.go`:

```go
package handler

import (
	"strings"
	"time"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/property-go/internal/domain"
)

var propertyTypes = map[property.PropertyType]domain.PropertyType{
	property.PropertyType_SINGLE_FAMILY: domain.SingleFamily,
	property.PropertyType_CONDO:         domain.Condo,
	property.PropertyType_TOWNHOUSE:     domain.Townhouse,
	property.PropertyType_MULTI_FAMILY:  domain.MultiFamily,
	property.PropertyType_LAND:          domain.Land,
}

var listingStatuses = map[domain.ListingStatus]property.ListingStatus{
	domain.Draft:         property.ListingStatus_DRAFT,
	domain.Active:        property.ListingStatus_ACTIVE,
	domain.UnderContract: property.ListingStatus_UNDER_CONTRACT,
}

var offerStatuses = map[domain.OfferStatus]property.OfferStatus{
	domain.Received: property.OfferStatus_RECEIVED,
	domain.Accepted: property.OfferStatus_ACCEPTED,
	domain.Rejected: property.OfferStatus_REJECTED,
}

func thriftType(t domain.PropertyType) property.PropertyType {
	for thriftValue, d := range propertyTypes {
		if d == t {
			return thriftValue
		}
	}
	return 0
}

// listingStatusOf maps a filter's status; ok is false for a value this service does not know.
func listingStatusOf(s property.ListingStatus) (domain.ListingStatus, bool) {
	for d, t := range listingStatuses {
		if t == s {
			return d, true
		}
	}
	return "", false
}

func toRegisterInput(req *property.RegisterPropertyRequest) domain.RegisterInput {
	in := domain.RegisterInput{
		Address: req.Address, City: req.City, State: req.State, PostalCode: req.PostalCode,
		Type: propertyTypes[req.Type], Bedrooms: intOf(req.Bedrooms), Bathrooms: req.Bathrooms, SquareFeet: intOf(req.SquareFeet),
		SellerName: req.GetSeller().GetName(), SellerEmail: req.GetSeller().GetEmail(),
	}
	if m := req.GetListPrice(); m != nil {
		in.ListPriceCents, in.Currency = m.AmountMinor, m.Currency
	}
	return in
}

func toOfferInput(req *property.RecordOfferRequest) domain.OfferInput {
	in := domain.OfferInput{BuyerName: req.GetBuyer().GetName(), BuyerEmail: req.GetBuyer().GetEmail()}
	if m := req.GetAmount(); m != nil {
		in.AmountCents, in.Currency = m.AmountMinor, m.Currency
	}
	return in
}

func money(cents int64) *common.Money {
	return &common.Money{AmountMinor: cents, Currency: domain.Currency}
}

func toThriftOffer(o domain.Offer) *property.Offer {
	out := &property.Offer{
		ID: o.ID, ListingId: o.ListingID, Buyer: &property.Party{Name: o.Buyer.Name, Email: ptr(o.Buyer.Email)},
		Amount: money(o.AmountCents), Status: offerStatuses[o.Status], ReceivedAt: rfc3339(o.ReceivedAt),
		DecisionReason: ptr(o.DecisionReason),
	}
	if o.DecidedAt != nil {
		out.DecidedAt = ptr(rfc3339(*o.DecidedAt))
	}
	return out
}

func toThriftListing(l domain.Listing) *property.Listing {
	p := l.Property
	out := &property.Listing{
		ID: l.ID,
		Property: &property.Property{
			ID: p.ID, Address: p.Address, City: p.City, State: p.State, PostalCode: p.PostalCode, Type: thriftType(p.Type),
			Bedrooms: int32Of(p.Bedrooms), Bathrooms: p.Bathrooms, SquareFeet: int32Of(p.SquareFeet),
		},
		Agent:      &property.ListingAgent{AgentId: l.Agent.ID, Name: l.Agent.Name, Email: l.Agent.Email, Office: l.Agent.Office},
		Seller:     &property.Party{Name: l.Seller.Name, Email: ptr(l.Seller.Email)},
		ListPrice:  money(l.ListPriceCents),
		Status:     listingStatuses[l.Status],
		OfferCount: count32(l.OfferCount),
		CreatedAt:  rfc3339(l.CreatedAt),
		Offers:     make([]*property.Offer, 0, len(l.Offers)),
	}
	if l.PublishedAt != nil {
		out.PublishedAt = ptr(rfc3339(*l.PublishedAt))
	}
	for _, o := range l.Offers {
		out.Offers = append(out.Offers, toThriftOffer(o))
	}
	return out
}

func toThriftOfferWithListing(ow domain.OfferWithListing) *property.OfferWithListing {
	return &property.OfferWithListing{Offer: toThriftOffer(ow.Offer), Listing: toThriftListing(ow.Listing)}
}

// snapshotOf reads what publishing needs to know about the listing agent.
func snapshotOf(a *backoffice.Agent) domain.AgentSnapshot {
	s := domain.AgentSnapshot{Name: a.GetName(), MayList: a.GetMayList()}
	if l := a.GetLicense(); l != nil {
		s.LicenseStatus = strings.ToLower(l.GetStatus().String())
		s.ExpiresOn, _ = time.Parse("2006-01-02", string(l.GetExpiresOn()))
	}
	return s
}

func toValidationError(message string, errs []domain.FieldError) *common.ValidationError {
	out := &common.ValidationError{Message: message}
	for _, e := range errs {
		out.Fields = append(out.Fields, &common.FieldError{Field: e.Field, Message: e.Message})
	}
	return out
}
```

- [ ] **Step 6: Write the handler**

Replace `services/property-go/internal/handler/handler.go` with:

```go
// Package handler implements the generated PropertyService Thrift interface on top of the domain and store.
package handler

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
	"brokerflow/property-go/internal/store"
)

// Handler serves PropertyService.
type Handler struct {
	store  store.Store
	agents Agents
	opts   *observability.Options
	now    func() time.Time
	log    *slog.Logger
}

var _ property.PropertyService = (*Handler)(nil)

// New builds a handler. opts is read at call time so Health reflects the final Options.
func New(s store.Store, agents Agents, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Handler{store: s, agents: agents, opts: opts, now: now, log: log}
}

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return observability.Health(ctx, *h.opts), nil
}

func (h *Handler) RegisterProperty(ctx context.Context, rc *common.RequestContext, req *property.RegisterPropertyRequest) (*property.Listing, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	l, fieldErrs := domain.ValidateRegistration(toRegisterInput(req))
	email := strings.ToLower(strings.TrimSpace(req.AgentEmail))
	if scope := scopeOf(rc); scope.Own && email != strings.ToLower(strings.TrimSpace(scope.Email)) {
		fieldErrs = append(fieldErrs, domain.FieldError{Field: "agentEmail", Message: "You can only list your own properties."})
	}
	if len(fieldErrs) > 0 {
		return nil, toValidationError("listing is invalid", fieldErrs)
	}
	agent, err := h.agents.FindByEmail(ctx, rc, email)
	var notFound *common.NotFound
	switch {
	case errors.As(err, &notFound):
		return nil, toValidationError("listing is invalid", []domain.FieldError{{Field: "agentEmail", Message: "No onboarded agent has this email."}})
	case err != nil:
		return nil, h.dependency(ctx, err)
	}

	now := h.now()
	l.ID, l.Property.ID = uuid.NewString(), uuid.NewString()
	l.Agent = domain.ListingAgent{ID: agent.GetID(), Name: agent.GetName(), Email: agent.GetEmail(), Office: agent.GetOffice().GetName()}
	l.CreatedAt = now.UTC().Truncate(time.Microsecond)
	event := h.event(ctx, rc, now, "listing.register", l.ID, map[string]string{
		"address": l.Property.OneLine(), "agent": l.Agent.Email, "listPrice": domain.FormatDollars(l.ListPriceCents),
	})
	if err := h.store.CreateListing(ctx, l, event); err != nil {
		return nil, h.internal(ctx, "register property", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) ListListings(ctx context.Context, rc *common.RequestContext, filter *property.ListingFilter, page *common.PageRequest) (*property.ListingPage, error) {
	p, size := pageOf(page)
	f := store.Filter{}
	if filter != nil {
		if filter.Status != nil {
			status, ok := listingStatusOf(*filter.Status)
			if !ok {
				// No listing has a status this service does not know.
				return &property.ListingPage{Items: []*property.Listing{}, Page: &common.PageInfo{Page: count32(p), PageSize: count32(size)}}, nil
			}
			f.Status = status
		}
		if filter.Query != nil {
			f.Query = *filter.Query
		}
	}
	listings, total, err := h.store.ListListings(ctx, scopeOf(rc), f, p, size)
	if err != nil {
		return nil, h.internal(ctx, "list listings", err)
	}
	out := &property.ListingPage{
		Items: make([]*property.Listing, 0, len(listings)),
		Page:  &common.PageInfo{Page: count32(p), PageSize: count32(size), Total: count32(total)},
	}
	for _, l := range listings {
		out.Items = append(out.Items, toThriftListing(l))
	}
	return out, nil
}

func (h *Handler) GetListing(ctx context.Context, rc *common.RequestContext, listingID string) (*property.Listing, error) {
	l, err := h.store.GetListing(ctx, scopeOf(rc), listingID)
	if err != nil {
		return nil, h.fail(ctx, "get listing", "listing", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) PublishListing(ctx context.Context, rc *common.RequestContext, listingID string) (*property.Listing, error) {
	scope := scopeOf(rc)
	current, err := h.store.GetListing(ctx, scope, listingID)
	if err != nil {
		return nil, h.fail(ctx, "publish listing", "listing", err)
	}
	if current.Status != domain.Draft {
		return nil, h.fail(ctx, "publish listing", "listing", domain.ErrNotDraft)
	}
	// Asked outside the database transaction: a slow backoffice-go never holds the listing's lock.
	agent, err := h.agents.FindByEmail(ctx, rc, current.Agent.Email)
	var notFound *common.NotFound
	switch {
	case errors.As(err, &notFound):
		return nil, &common.Conflict{Message: current.Agent.Name + " is no longer an onboarded agent."}
	case err != nil:
		return nil, h.dependency(ctx, err)
	}
	now := h.now()
	if refusal := domain.PublishRefusal(snapshotOf(agent), now); refusal != "" {
		return nil, &common.Conflict{Message: refusal + "."}
	}
	l, err := h.store.UpdateListing(ctx, scope, listingID, func(l *domain.Listing) (*audit.Event, error) {
		if err := domain.Publish(l, now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "listing.publish", l.ID, map[string]string{"address": l.Property.OneLine()})
		return &e, nil
	})
	if err != nil {
		return nil, h.fail(ctx, "publish listing", "listing", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) RecordOffer(ctx context.Context, rc *common.RequestContext, req *property.RecordOfferRequest) (*property.Listing, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	o, fieldErrs := domain.ValidateOffer(toOfferInput(req))
	if len(fieldErrs) > 0 {
		return nil, toValidationError("offer is invalid", fieldErrs)
	}
	now := h.now()
	o.ID, o.ListingID, o.ReceivedAt = uuid.NewString(), req.ListingId, now.UTC().Truncate(time.Microsecond)
	l, err := h.store.UpdateListing(ctx, scopeOf(rc), req.ListingId, func(l *domain.Listing) (*audit.Event, error) {
		if err := domain.RecordOffer(l, o); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "offer.record", l.ID, map[string]string{
			"offerId": o.ID, "buyer": o.Buyer.Name, "amount": domain.FormatDollars(o.AmountCents),
		})
		return &e, nil
	})
	if err != nil {
		return nil, h.fail(ctx, "record offer", "listing", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) AcceptOffer(ctx context.Context, rc *common.RequestContext, offerID string) (*property.Listing, error) {
	now := h.now()
	return h.decide(ctx, rc, offerID, "accept offer", func(l *domain.Listing) (*audit.Event, error) {
		rejected, err := domain.Accept(l, offerID, now)
		if err != nil {
			return nil, err
		}
		o, _ := l.Offer(offerID)
		e := h.event(ctx, rc, now, "offer.accept", l.ID, map[string]string{
			"offerId": offerID, "buyer": o.Buyer.Name, "amount": domain.FormatDollars(o.AmountCents),
			"rejectedOffers": strconv.Itoa(rejected),
		})
		return &e, nil
	})
}

func (h *Handler) RejectOffer(ctx context.Context, rc *common.RequestContext, offerID string, reason string) (*property.Listing, error) {
	r, fieldErrs := domain.ValidateReason(reason)
	if len(fieldErrs) > 0 {
		return nil, toValidationError("reason is invalid", fieldErrs)
	}
	now := h.now()
	return h.decide(ctx, rc, offerID, "reject offer", func(l *domain.Listing) (*audit.Event, error) {
		if err := domain.Reject(l, offerID, r, now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "offer.reject", l.ID, map[string]string{"offerId": offerID, "reason": r})
		return &e, nil
	})
}

func (h *Handler) ListAcceptedOffers(ctx context.Context, rc *common.RequestContext, page *common.PageRequest) (*property.OfferPage, error) {
	p, size := pageOf(page)
	items, total, err := h.store.AcceptedOffers(ctx, scopeOf(rc), p, size)
	if err != nil {
		return nil, h.internal(ctx, "list accepted offers", err)
	}
	out := &property.OfferPage{
		Items: make([]*property.OfferWithListing, 0, len(items)),
		Page:  &common.PageInfo{Page: count32(p), PageSize: count32(size), Total: count32(total)},
	}
	for _, item := range items {
		out.Items = append(out.Items, toThriftOfferWithListing(item))
	}
	return out, nil
}

func (h *Handler) GetOffer(ctx context.Context, rc *common.RequestContext, offerID string) (*property.OfferWithListing, error) {
	listingID, err := h.store.ListingOfOffer(ctx, offerID)
	if err != nil {
		return nil, h.fail(ctx, "get offer", "offer", err)
	}
	l, err := h.store.GetListing(ctx, scopeOf(rc), listingID)
	if err != nil {
		return nil, h.fail(ctx, "get offer", "offer", err)
	}
	o, _ := l.Offer(offerID)
	l.Offers = nil
	return toThriftOfferWithListing(domain.OfferWithListing{Offer: o, Listing: l}), nil
}

// decide changes the listing an offer was made on.
func (h *Handler) decide(ctx context.Context, rc *common.RequestContext, offerID, op string, fn func(*domain.Listing) (*audit.Event, error)) (*property.Listing, error) {
	listingID, err := h.store.ListingOfOffer(ctx, offerID)
	if err != nil {
		return nil, h.fail(ctx, op, "offer", err)
	}
	l, err := h.store.UpdateListing(ctx, scopeOf(rc), listingID, fn)
	if err != nil {
		return nil, h.fail(ctx, op, "offer", err)
	}
	return toThriftListing(l), nil
}

// fail maps a store or domain error to the declared exceptions; what names the missing record.
func (h *Handler) fail(ctx context.Context, op, what string, err error) error {
	switch {
	case errors.Is(err, store.ErrNotFound), errors.Is(err, domain.ErrOfferNotFound):
		return &common.NotFound{Message: what + " not found"}
	case errors.Is(err, domain.ErrNotDraft):
		return &common.Conflict{Message: "Only a draft listing can be published."}
	case errors.Is(err, domain.ErrNotActive):
		return &common.Conflict{Message: "This listing is not active."}
	case errors.Is(err, domain.ErrOfferDecided):
		return &common.Conflict{Message: "This offer has already been decided."}
	}
	return h.internal(ctx, op, err)
}

// dependency passes on backoffice-go's Unavailable (the adapter turns every other failure into one).
func (h *Handler) dependency(ctx context.Context, err error) error {
	var unavailable *common.Unavailable
	if errors.As(err, &unavailable) {
		h.log.WarnContext(ctx, "dependency unavailable", slog.String("dependency", unavailable.Dependency))
		return unavailable
	}
	return h.internal(ctx, "call backoffice-go", err)
}

// event describes a change to a listing for the audit trail. Offers are recorded against their listing,
// so the listing's history shows every offer.
func (h *Handler) event(ctx context.Context, rc *common.RequestContext, now time.Time, action, listingID string, details map[string]string) audit.Event {
	return audit.New(ctx, rc, now, audit.Event{Source: h.opts.Name, Action: action, ResourceType: "listing", ResourceID: listingID, Details: details})
}

// internal logs the cause and returns an error Thrift reports as an application exception,
// without leaking internals to the caller.
func (h *Handler) internal(ctx context.Context, op string, err error) error {
	h.log.ErrorContext(ctx, op+" failed", slog.String("error", err.Error()))
	return errors.New(op + " failed")
}
```

- [ ] **Step 7: Wire the store, backoffice-go and the audit relay into main**

In `services/property-go/cmd/property-go/main.go`, add the imports `"brokerflow/platform/observability/audit"` and `"brokerflow/property-go/internal/store"`. Replace the lines from `opts := &observability.Options{` to the end of `run` with:

```go
	// Audit events wait in the outbox until compliance-node has them (ADR-009).
	compliance := observability.NewThriftCaller(observability.EnvString("COMPLIANCE_NODE_URL", "http://compliance-node:9102/thrift"), 5*time.Second)
	relay, err := audit.NewRelay(audit.PostgresOutbox{Pool: pool}, audit.ThriftSender{Caller: compliance, Source: serviceName}, log, nil)
	if err != nil {
		return err
	}
	go relay.Run(ctx)

	// Registering and publishing read the listing agent from backoffice-go (ADR-010).
	agents := handler.BackofficeAgents{
		Caller: observability.NewThriftCaller(observability.EnvString("BACKOFFICE_GO_URL", "http://backoffice-go:9105/thrift"), 2*time.Second),
	}
	opts := &observability.Options{
		Name:    serviceName,
		Version: version,
		Port:    port,
		Logger:  log,
		Ready:   func(ctx context.Context) error { return pool.Ping(ctx) },
	}
	opts.Processor = property.NewPropertyServiceProcessor(handler.New(store.NewPostgres(pool), agents, opts, time.Now, log))
	return observability.Run(ctx, *opts)
}
```

In `compose.yaml`, under `property-go:` → `environment:`, add after `DATABASE_URL`:

```yaml
      COMPLIANCE_NODE_URL: http://compliance-node:9102/thrift
      BACKOFFICE_GO_URL: http://backoffice-go:9105/thrift
```

- [ ] **Step 8: Run the tests and lint**

Run: `source "…/env.sh" && npm test -w @brokerflow/property-go && npm run lint -w @brokerflow/property-go && npm run test:contract:static`
Expected: PASS. Coverage gates hold (domain ≥ 90%, overall ≥ 80%), and lint reports nothing.

- [ ] **Step 9: Commit**

```bash
git add contracts/thrift/property.thrift contracts/go contracts/node contracts/python contracts/json \
  services/property-go/internal/handler services/property-go/cmd compose.yaml
git commit -m "feat(property-go): register, publish and decide offers over Thrift, checking the agent's license

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: transaction-go — opening a transaction from an accepted offer

**Files:**
- Modify: `contracts/thrift/transaction.thrift`; regenerate `contracts/{go,node,python,json}`
- Create: `services/transaction-go/migrations/00003_offer_link.sql`
- Modify: `services/transaction-go/internal/domain/types.go`
- Modify: `services/transaction-go/internal/store/store.go`, `memory.go`, `postgres.go`, `contract_test.go`
- Create: `services/transaction-go/internal/handler/offers.go`, `offers_test.go`, `from_offer.go`, `from_offer_test.go`
- Modify: `services/transaction-go/internal/handler/handler.go`, `handler_test.go`, `mapping.go`
- Modify: `services/transaction-go/cmd/transaction-go/main.go`, `compose.yaml` (transaction-go environment)

**Interfaces:**
- Consumes: `property.OfferWithListing` and `PropertyService.GetOffer` (Task 7), and `observability.DependencyError` (Task 1).
- Produces (Go, `brokerflow/contracts/gen/transaction`):
  - `Transaction.OfferId *string`
  - `CreateFromOfferRequest{OfferId string; ClosingDate common.ISODate}` and `OpenedTransaction{Transaction *Transaction; Created bool}`
  - `CreateTransactionFromOffer(ctx, rc, req) (*OpenedTransaction, error)` and `TransactionsForOffers(ctx, rc, offerIds []string) (map[string]string, error)`
- Produces (store):
  - `domain.Transaction.OfferID string`
  - `Store.TransactionForOffer(ctx, offerID string) (domain.Transaction, error)`, unscoped; `ErrNotFound` when the offer has none.
  - `Store.TransactionsForOffers(ctx, offerIDs []string) (map[string]string, error)`, offer id to transaction id.
  - `CreateTransaction` keeps one transaction per offer: when `d.OfferID` already has one, it returns that one with `existed=true` and records nothing.
- Produces (handler):
  - `type Offers interface { Get(ctx, rc *common.RequestContext, offerID string) (*property.OfferWithListing, error) }`
  - `PropertyOffers{Caller *observability.ThriftCaller}`
  - `handler.New(s store.Store, offers Offers, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler`
- Produces (Node): `transaction.CreateFromOfferRequest`, `transaction.OpenedTransaction`, `Transaction.offerId`, and the client methods `createTransactionFromOffer` and `transactionsForOffers`.

- [ ] **Step 1: Extend the IDL**

In `contracts/thrift/transaction.thrift`:

In `struct Transaction`, add after `11: string createdAt`:

```thrift
  /** The accepted offer in property-go this transaction was opened from; absent for the blank form's. */
  12: optional string offerId
```

After `struct CreateTransactionRequest { ... }`, add:

```thrift
struct CreateFromOfferRequest {
  1: required string offerId
  2: required common.ISODate closingDate
}

struct OpenedTransaction {
  1: required Transaction transaction
  /** False when the offer already had a transaction: this is that one. */
  2: required bool created
}
```

In `service TransactionService`, add after `getStats`:

```thrift
  /**
   * Opens the transaction for an accepted offer, reading it from property-go at that moment (ADR-010).
   * One transaction per offer: a second call returns the first, with created = false.
   */
  OpenedTransaction createTransactionFromOffer(1: common.RequestContext rc, 2: CreateFromOfferRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  /**
   * offerId -> transactionId for the given offers that already have a transaction (at most 100 ids are read).
   * Not scoped: it returns ids only, for offers the caller has already read from property-go under their own scope.
   */
  map<string, string> transactionsForOffers(1: common.RequestContext rc, 2: list<string> offerIds)
```

Run: `source "…/env.sh" && npm run codegen && npm run test:contract:static`
Expected: PASS. `cd services/transaction-go && go build ./...` now fails: `*Handler does not implement transaction.TransactionService (missing method CreateTransactionFromOffer)`.

- [ ] **Step 2: Write the migration and the domain field**

Create `services/transaction-go/migrations/00003_offer_link.sql`:

```sql
-- +goose Up
-- Phase 2, slice 2 (demo step 7): a transaction opened from an accepted offer in property-go keeps its id.
-- The unique key keeps one transaction per offer, even when two coordinators open it at once.
ALTER TABLE transactions ADD COLUMN offer_id uuid;
ALTER TABLE transactions ADD CONSTRAINT transactions_offer_id_key UNIQUE (offer_id);

-- +goose Down
ALTER TABLE transactions DROP CONSTRAINT transactions_offer_id_key;
ALTER TABLE transactions DROP COLUMN offer_id;
```

In `services/transaction-go/internal/domain/types.go`, add a field to `Transaction` after `CreatedAt time.Time`:

```go
	// OfferID is the accepted offer in property-go this transaction was opened from; "" for the blank form's.
	OfferID string
```

- [ ] **Step 3: Write the failing store contract test**

In `services/transaction-go/internal/store/contract_test.go`, append this subtest at the end of `runStoreContract`, after its last `t.Run(...)`:

```go
	t.Run("one transaction per offer", func(t *testing.T) {
		s, events := newStore(t)
		offerID, otherOffer := uuid.NewString(), uuid.NewString()
		first := newTransaction("12 Harbour St, Austin, TX 78701", "Downtown", time.Now())
		first.OfferID = offerID
		if _, existed, err := s.CreateTransaction(ctx, first, "req-offer-1", createdEvent(first)); err != nil || existed {
			t.Fatalf("first open: existed=%v err=%v", existed, err)
		}
		second := newTransaction("12 Harbour St, Austin, TX 78701", "Downtown", time.Now())
		second.OfferID = offerID
		got, existed, err := s.CreateTransaction(ctx, second, "req-offer-2", createdEvent(second))
		if err != nil || !existed || got.ID != first.ID || got.OfferID != offerID {
			t.Fatalf("second open = %s existed=%v err=%v", got.ID, existed, err)
		}
		if len(events()) != 1 {
			t.Errorf("the second open recorded an event: %d events", len(events()))
		}
		if read, err := s.GetTransaction(ctx, All, first.ID); err != nil || read.OfferID != offerID {
			t.Errorf("get = %+v, %v", read.OfferID, err)
		}
		if found, err := s.TransactionForOffer(ctx, offerID); err != nil || found.ID != first.ID {
			t.Errorf("for offer = %s, %v", found.ID, err)
		}
		if _, err := s.TransactionForOffer(ctx, otherOffer); !errors.Is(err, ErrNotFound) {
			t.Errorf("an offer without a transaction: %v", err)
		}
		blank := newTransaction("1 Main St", "Downtown", time.Now())
		if created, _, err := s.CreateTransaction(ctx, blank, "req-blank", createdEvent(blank)); err != nil || created.OfferID != "" {
			t.Errorf("blank-form transaction: offer %q, %v", created.OfferID, err)
		}
		found, err := s.TransactionsForOffers(ctx, []string{offerID, otherOffer})
		if err != nil || len(found) != 1 || found[offerID] != first.ID {
			t.Errorf("for offers = %v, %v", found, err)
		}
		if none, err := s.TransactionsForOffers(ctx, nil); err != nil || len(none) != 0 {
			t.Errorf("no offers = %v, %v", none, err)
		}
	})
```

Run: `source "…/env.sh" && cd services/transaction-go && go test ./internal/store/`
Expected: FAIL to compile: `d.OfferID` exists, but `s.TransactionForOffer undefined`.

- [ ] **Step 4: Extend the store port**

In `services/transaction-go/internal/store/store.go`, replace the `CreateTransaction` comment and line with:

```go
	// CreateTransaction inserts d and, only when it creates the row, event in the same database transaction.
	// When requestID was already used, or d.OfferID already has a transaction, it returns that transaction
	// and existed=true, and records nothing.
	CreateTransaction(ctx context.Context, d domain.Transaction, requestID string, event audit.Event) (created domain.Transaction, existed bool, err error)
	// TransactionForOffer returns the transaction opened from the offer, in any scope, or ErrNotFound.
	TransactionForOffer(ctx context.Context, offerID string) (domain.Transaction, error)
	// TransactionsForOffers maps each of the offers that has a transaction to its id. The ids must be valid UUIDs.
	TransactionsForOffers(ctx context.Context, offerIDs []string) (map[string]string, error)
```

- [ ] **Step 5: Implement it in memory**

In `services/transaction-go/internal/store/memory.go`:

Add a field to `Memory` after `byRequest map[string]string`:

```go
	byOffer      map[string]string
```

In `NewMemory`, initialise it:

```go
	return &Memory{transactions: map[string]domain.Transaction{}, byRequest: map[string]string{}, byOffer: map[string]string{}}
```

Replace `CreateTransaction` with:

```go
func (m *Memory) CreateTransaction(_ context.Context, d domain.Transaction, requestID string, event audit.Event) (domain.Transaction, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id, ok := m.byRequest[requestID]; ok && requestID != "" {
		return clone(m.transactions[id]), true, nil
	}
	if id, ok := m.byOffer[d.OfferID]; ok && d.OfferID != "" {
		return clone(m.transactions[id]), true, nil
	}
	m.transactions[d.ID] = clone(d)
	m.order = append(m.order, d.ID)
	if requestID != "" {
		m.byRequest[requestID] = d.ID
	}
	if d.OfferID != "" {
		m.byOffer[d.OfferID] = d.ID
	}
	m.events = append(m.events, event)
	return clone(d), false, nil
}

func (m *Memory) TransactionForOffer(_ context.Context, offerID string) (domain.Transaction, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	id, ok := m.byOffer[offerID]
	if !ok {
		return domain.Transaction{}, ErrNotFound
	}
	return clone(m.transactions[id]), nil
}

func (m *Memory) TransactionsForOffers(_ context.Context, offerIDs []string) (map[string]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := map[string]string{}
	for _, offerID := range offerIDs {
		if id, ok := m.byOffer[offerID]; ok {
			out[offerID] = id
		}
	}
	return out, nil
}
```

- [ ] **Step 6: Implement it in Postgres**

In `services/transaction-go/internal/store/postgres.go`:

In `CreateTransaction`, replace the `INSERT INTO transactions` statement with:

```go
		_, err := tx.Exec(ctx, `INSERT INTO transactions
			(id, request_id, property_address, office, coordinator_id, accepted_date, closing_date, status, created_at, offer_id)
			VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, NULLIF($10, '')::uuid)`,
			d.ID, requestID, d.PropertyAddress, d.Office, d.CoordinatorID, d.Accepted, d.Closing, int16(d.Status), d.CreatedAt, d.OfferID)
```

Replace the race handling after `pgx.BeginFunc` (from `var pgErr *pgconn.PgError` to the closing brace of the `if` that calls `getByRequest`) with:

```go
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == uniqueViolation {
		switch {
		case pgErr.ConstraintName == "transactions_offer_id_key":
			// Lost a race with a concurrent open of the same offer.
			existing, getErr := p.TransactionForOffer(ctx, d.OfferID)
			return existing, true, getErr
		case requestID != "":
			// Lost a race with a concurrent request using the same idempotency key.
			existing, getErr := p.getByRequest(ctx, requestID)
			return existing, true, getErr
		}
	}
```

Add after `getByRequest`:

```go
func (p *Postgres) TransactionForOffer(ctx context.Context, offerID string) (domain.Transaction, error) {
	if uuid.Validate(offerID) != nil {
		return domain.Transaction{}, ErrNotFound
	}
	var id string
	err := p.pool.QueryRow(ctx, `SELECT id::text FROM transactions WHERE offer_id = $1`, offerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, ErrNotFound
	}
	if err != nil {
		return domain.Transaction{}, fmt.Errorf("transaction for offer: %w", err)
	}
	return p.GetTransaction(ctx, All, id)
}

func (p *Postgres) TransactionsForOffers(ctx context.Context, offerIDs []string) (map[string]string, error) {
	out := map[string]string{}
	if len(offerIDs) == 0 {
		return out, nil
	}
	rows, err := p.pool.Query(ctx, `SELECT offer_id::text, id::text FROM transactions WHERE offer_id = ANY($1::text[]::uuid[])`, offerIDs)
	if err != nil {
		return nil, fmt.Errorf("transactions for offers: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var offerID, id string
		if err := rows.Scan(&offerID, &id); err != nil {
			return nil, err
		}
		out[offerID] = id
	}
	return out, rows.Err()
}
```

In `getTransaction`, read the new column. Replace the transaction query and its `Scan` with:

```go
	err := q.QueryRow(ctx, `SELECT id::text, property_address, office, coordinator_id, accepted_date, closing_date,
		status, created_at, coalesce(offer_id::text, '') FROM transactions WHERE id = $1`+lock, id).
		Scan(&d.ID, &d.PropertyAddress, &d.Office, &d.CoordinatorID, &d.Accepted, &d.Closing, &status, &d.CreatedAt, &d.OfferID)
```

Run: `source "…/env.sh" && cd services/transaction-go && go test ./internal/store/ ./migrations/...`
Expected: PASS for `TestMemoryStore` and `TestPostgresStore`. The handler package still fails to build; that is the next step.

- [ ] **Step 7: Write the failing tests for the property-go adapter**

Create `services/transaction-go/internal/handler/offers_test.go`:

```go
package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
)

// stubProperty serves only getOffer; the embedded interface is nil.
type stubProperty struct {
	property.PropertyService
	offer *property.OfferWithListing
}

func (s stubProperty) GetOffer(_ context.Context, _ *common.RequestContext, offerID string) (*property.OfferWithListing, error) {
	if s.offer != nil && s.offer.Offer.ID == offerID {
		return s.offer, nil
	}
	return nil, &common.NotFound{Message: "offer not found"}
}

func TestPropertyOffers(t *testing.T) {
	accepted := acceptedOffer(offerID)
	opts := observability.Options{Name: "property-go", Version: "test", Processor: property.NewPropertyServiceProcessor(stubProperty{offer: accepted})}
	srv := httptest.NewServer(observability.NewHandler(opts))
	offers := PropertyOffers{Caller: observability.NewThriftCaller(srv.URL+"/thrift", 2*time.Second)}
	ctx := context.Background()

	got, err := offers.Get(ctx, rc("o-1"), offerID)
	if err != nil || got.Offer.Buyer.Name != "Alex Buyer" || got.Listing.Agent.Office != "Downtown" {
		t.Fatalf("offer = %+v, %v", got, err)
	}
	var notFound *common.NotFound
	if _, err := offers.Get(ctx, rc("o-2"), "6f1c2a4e-0000-4000-8000-000000000009"); !errors.As(err, &notFound) {
		t.Errorf("unknown offer: %v", err)
	}
	srv.Close()
	var unavailable *common.Unavailable
	if _, err := offers.Get(ctx, rc("o-3"), offerID); !errors.As(err, &unavailable) || unavailable.Dependency != "property-go" {
		t.Errorf("property-go stopped: %v", err)
	}
}
```

- [ ] **Step 8: Write the failing handler tests**

Create `services/transaction-go/internal/handler/from_offer_test.go`:

```go
package handler

import (
	"context"
	"errors"
	"testing"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/transaction-go/internal/store"
)

const offerID = "6f1c2a4e-0000-4000-8000-000000000001"

// fakeOffers stands in for property-go.
type fakeOffers struct {
	offers map[string]*property.OfferWithListing
	err    error
	calls  int
}

func (f *fakeOffers) Get(_ context.Context, _ *common.RequestContext, id string) (*property.OfferWithListing, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	if o, ok := f.offers[id]; ok {
		return o, nil
	}
	return nil, &common.NotFound{Message: "offer not found"}
}

func strp(s string) *string { return &s }

// acceptedOffer is Alex Buyer's $500,000 offer on Riley Agent's listing, accepted on 2027-01-05 (UTC).
func acceptedOffer(id string) *property.OfferWithListing {
	return &property.OfferWithListing{
		Offer: &property.Offer{
			ID: id, ListingId: "l-1", Buyer: &property.Party{Name: "Alex Buyer", Email: strp("alex@example.com")},
			Amount: &common.Money{AmountMinor: 50_000_000, Currency: "USD"}, Status: property.OfferStatus_ACCEPTED,
			ReceivedAt: "2027-01-04T10:00:00Z", DecidedAt: strp("2027-01-05T23:30:00Z"),
		},
		Listing: &property.Listing{
			ID: "l-1",
			Property: &property.Property{ID: "p-1", Address: "12 Harbour St", City: "Austin", State: "TX", PostalCode: "78701",
				Type: property.PropertyType_SINGLE_FAMILY},
			Agent:     &property.ListingAgent{AgentId: "a-1", Name: "Riley Agent", Email: "agent@brokerflow.example", Office: "Downtown"},
			Seller:    &property.Party{Name: "Sam Seller", Email: strp("sam@example.com")},
			ListPrice: &common.Money{AmountMinor: 51_200_000, Currency: "USD"}, Status: property.ListingStatus_UNDER_CONTRACT,
			CreatedAt: "2027-01-02T09:00:00Z", Offers: []*property.Offer{},
		},
	}
}

func newOfferClient(t *testing.T) (*transaction.TransactionServiceClient, *fakeOffers, *store.Memory) {
	t.Helper()
	offers := &fakeOffers{offers: map[string]*property.OfferWithListing{offerID: acceptedOffer(offerID)}}
	mem := store.NewMemory()
	return newServedClient(t, mem, offers), offers, mem
}

func openRequest(id, closing string) *transaction.CreateFromOfferRequest {
	return &transaction.CreateFromOfferRequest{OfferId: id, ClosingDate: common.ISODate(closing)}
}

func TestCreateTransactionFromOffer(t *testing.T) {
	c, _, mem := newOfferClient(t)
	got, err := c.CreateTransactionFromOffer(context.Background(), rc("open-1"), openRequest(offerID, "2027-02-15"))
	if err != nil {
		t.Fatal(err)
	}
	d := got.Transaction
	if !got.Created || d.GetOfferId() != offerID || d.PropertyAddress != "12 Harbour St, Austin, TX 78701" || d.Office != "Downtown" ||
		d.AcceptedDate != "2027-01-05" || d.ClosingDate != "2027-02-15" || d.CoordinatorId != "coord-1" || len(d.Milestones) != 6 {
		t.Errorf("transaction = %+v", d)
	}
	want := []struct {
		role        transaction.PartyRole
		name, email string
	}{
		{transaction.PartyRole_BUYER, "Alex Buyer", "alex@example.com"},
		{transaction.PartyRole_SELLER, "Sam Seller", "sam@example.com"},
		{transaction.PartyRole_LISTING_AGENT, "Riley Agent", "agent@brokerflow.example"},
	}
	if len(d.Parties) != len(want) {
		t.Fatalf("parties = %+v", d.Parties)
	}
	for i, w := range want {
		if p := d.Parties[i]; p.Role != w.role || p.Name != w.name || p.GetEmail() != w.email {
			t.Errorf("party %d = %+v", i, p)
		}
	}
	events := mem.AuditEvents()
	if len(events) != 1 || events[0].Action != "transaction.create" || events[0].Details["offerId"] != offerID ||
		events[0].Details["address"] != "12 Harbour St, Austin, TX 78701" {
		t.Errorf("events = %+v", events)
	}
}

func TestCreateTransactionFromOffer_OncePerOffer(t *testing.T) {
	c, offers, mem := newOfferClient(t)
	ctx := context.Background()
	first, err := c.CreateTransactionFromOffer(ctx, rc("open-1"), openRequest(offerID, "2027-02-15"))
	if err != nil {
		t.Fatal(err)
	}
	calls := offers.calls
	again, err := c.CreateTransactionFromOffer(ctx, rc("open-2"), openRequest(offerID, "2027-03-01"))
	if err != nil || again.Created || again.Transaction.ID != first.Transaction.ID || again.Transaction.ClosingDate != "2027-02-15" {
		t.Fatalf("second open = %+v, %v", again, err)
	}
	if offers.calls != calls || len(mem.AuditEvents()) != 1 {
		t.Errorf("the second open read property-go (%d calls) or recorded an event (%d)", offers.calls-calls, len(mem.AuditEvents()))
	}
	outsider := agentRC("open-3", "other@brokerflow.example")
	var conflict *common.Conflict
	if _, err := c.CreateTransactionFromOffer(ctx, outsider, openRequest(offerID, "2027-02-15")); !errors.As(err, &conflict) {
		t.Errorf("an agent outside the transaction: %v", err)
	}
	riley := agentRC("open-4", "agent@brokerflow.example")
	if mine, err := c.CreateTransactionFromOffer(ctx, riley, openRequest(offerID, "2027-02-15")); err != nil || mine.Created {
		t.Errorf("the listing agent sees it: %+v, %v", mine, err)
	}
}

func TestCreateTransactionFromOffer_Refusals(t *testing.T) {
	c, offers, mem := newOfferClient(t)
	ctx := context.Background()
	var notFound *common.NotFound
	var conflict *common.Conflict
	var invalid *common.ValidationError
	var unavailable *common.Unavailable

	if _, err := c.CreateTransactionFromOffer(ctx, rc("r-1"), openRequest("not-a-uuid", "2027-02-15")); !errors.As(err, &notFound) || offers.calls != 0 {
		t.Errorf("malformed id: %v (property-go calls %d)", err, offers.calls)
	}
	if _, err := c.CreateTransactionFromOffer(ctx, rc("r-2"), openRequest("6f1c2a4e-0000-4000-8000-000000000009", "2027-02-15")); !errors.As(err, &notFound) {
		t.Errorf("unknown offer: %v", err)
	}
	received := acceptedOffer("6f1c2a4e-0000-4000-8000-000000000002")
	received.Offer.Status, received.Offer.DecidedAt = property.OfferStatus_RECEIVED, nil
	offers.offers[received.Offer.ID] = received
	_, err := c.CreateTransactionFromOffer(ctx, rc("r-3"), openRequest(received.Offer.ID, "2027-02-15"))
	if !errors.As(err, &conflict) || conflict.Message != "Only an accepted offer can become a transaction." {
		t.Errorf("a received offer: %v", err)
	}
	_, err = c.CreateTransactionFromOffer(ctx, rc("r-4"), openRequest(offerID, "2027-01-10"))
	if !errors.As(err, &invalid) || len(invalid.Fields) != 1 || invalid.Fields[0].Field != "closingDate" {
		t.Errorf("closing too soon: %v", err)
	}
	offers.err = &common.Unavailable{Message: "property-go did not answer", Dependency: "property-go"}
	if _, err := c.CreateTransactionFromOffer(ctx, rc("r-5"), openRequest(offerID, "2027-02-15")); !errors.As(err, &unavailable) ||
		unavailable.Dependency != "property-go" {
		t.Errorf("property-go down: %v", err)
	}
	if len(mem.AuditEvents()) != 0 {
		t.Errorf("a refused open recorded events: %+v", mem.AuditEvents())
	}
}

func TestTransactionsForOffers(t *testing.T) {
	c, _, _ := newOfferClient(t)
	ctx := context.Background()
	opened, err := c.CreateTransactionFromOffer(ctx, rc("open-1"), openRequest(offerID, "2027-02-15"))
	if err != nil {
		t.Fatal(err)
	}
	got, err := c.TransactionsForOffers(ctx, rc("map-1"), []string{offerID, "6f1c2a4e-0000-4000-8000-000000000002", "not-a-uuid", ""})
	if err != nil || len(got) != 1 || got[offerID] != opened.Transaction.ID {
		t.Errorf("map = %v, %v", got, err)
	}
	if none, err := c.TransactionsForOffers(ctx, rc("map-2"), nil); err != nil || len(none) != 0 {
		t.Errorf("no ids = %v, %v", none, err)
	}
}
```

In `services/transaction-go/internal/handler/handler_test.go`, replace `newClientWith` with:

```go
func newClientWith(t *testing.T, s store.Store) *transaction.TransactionServiceClient {
	return newServedClient(t, s, &fakeOffers{})
}

// newServedClient serves a handler with the given store and property-go stand-in.
func newServedClient(t *testing.T, s store.Store, offers Offers) *transaction.TransactionServiceClient {
	t.Helper()
	opts := &observability.Options{Name: "transaction-go", Version: "test"}
	opts.Processor = transaction.NewTransactionServiceProcessor(New(s, offers, opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return transaction.NewTransactionServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
}
```

Run: `source "…/env.sh" && cd services/transaction-go && go test ./internal/handler/`
Expected: FAIL to compile: `undefined: Offers`, `undefined: PropertyOffers`, and `New` takes four arguments.

- [ ] **Step 9: Write the property-go adapter**

Create `services/transaction-go/internal/handler/offers.go`:

```go
package handler

import (
	"context"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
)

// Offers reads accepted offers from property-go. It answers the offer with its listing, common.NotFound,
// or common.Unavailable when property-go does not answer (ADR-010).
type Offers interface {
	Get(ctx context.Context, rc *common.RequestContext, offerID string) (*property.OfferWithListing, error)
}

// PropertyOffers calls property-go over Thrift, forwarding the caller's RequestContext (and so their scope).
type PropertyOffers struct {
	Caller *observability.ThriftCaller
}

func (p PropertyOffers) Get(ctx context.Context, rc *common.RequestContext, offerID string) (*property.OfferWithListing, error) {
	trans, err := p.Caller.Transport(ctx)
	if err != nil {
		return nil, observability.DependencyError("property-go", err)
	}
	defer func() { _ = trans.Close() }()
	offer, err := property.NewPropertyServiceClientFactory(trans, observability.BinaryProtocol).GetOffer(ctx, rc, offerID)
	if err != nil {
		return nil, observability.DependencyError("property-go", err)
	}
	return offer, nil
}
```

- [ ] **Step 10: Share the transaction builder and take the adapter**

In `services/transaction-go/internal/handler/handler.go`:

Add `offers Offers` to `Handler` after `store store.Store`, and replace `New` with:

```go
// New builds a handler. opts is read at call time so Health reflects the final Options.
func New(s store.Store, offers Offers, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Handler{store: s, offers: offers, opts: opts, now: now, log: log}
}
```

In `CreateTransaction`, replace everything from `d := domain.Transaction{` to the closing brace of the `for _, spec := range domain.BuildMilestones(...)` loop with:

```go
	d := newTransaction(rc, nd, now)
```

Append to the file:

```go
// newTransaction builds an Active transaction with the standard milestones from a validated request.
func newTransaction(rc *common.RequestContext, nd domain.NewTransaction, now time.Time) domain.Transaction {
	d := domain.Transaction{
		ID:              uuid.NewString(),
		PropertyAddress: nd.PropertyAddress,
		Office:          nd.Office,
		CoordinatorID:   userID(rc),
		Accepted:        nd.Accepted,
		Closing:         nd.Closing,
		Status:          domain.Active,
		Parties:         nd.Parties,
		CreatedAt:       now.Truncate(time.Microsecond),
	}
	for _, spec := range domain.BuildMilestones(nd.Accepted, nd.Closing) {
		d.Milestones = append(d.Milestones, domain.Milestone{
			ID: uuid.NewString(), Type: spec.Type, Title: spec.Title, Due: spec.Due,
			OwnerRole: spec.OwnerRole, Status: domain.Pending, DependsOn: spec.DependsOn,
		})
	}
	return d
}
```

In `services/transaction-go/internal/handler/mapping.go`, in `toThriftTransaction`, add to the `&transaction.Transaction{...}` literal after `CreatedAt: ...`:

```go
		OfferId:   ptr(d.OfferID),
```

- [ ] **Step 11: Write the operations**

Create `services/transaction-go/internal/handler/from_offer.go`:

```go
package handler

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
	"brokerflow/transaction-go/internal/store"
)

// maxOfferIDs bounds one transactionsForOffers call: the Ready to open list holds at most 100 offers.
const maxOfferIDs = 100

// CreateTransactionFromOffer opens the transaction for an accepted offer (demo step 7). The offer is read from
// property-go at that moment, under the caller's scope; one transaction is kept per offer.
func (h *Handler) CreateTransactionFromOffer(ctx context.Context, rc *common.RequestContext, req *transaction.CreateFromOfferRequest) (*transaction.OpenedTransaction, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	if uuid.Validate(req.OfferId) != nil {
		return nil, &common.NotFound{Message: "offer not found"}
	}
	now := h.now().UTC()
	existing, err := h.store.TransactionForOffer(ctx, req.OfferId)
	switch {
	case err == nil:
		return opened(existing, false, scopeOf(rc), now)
	case !errors.Is(err, store.ErrNotFound):
		return nil, h.internal(ctx, "open transaction", err)
	}

	offer, err := h.offers.Get(ctx, rc, req.OfferId)
	if err != nil {
		return nil, h.dependency(ctx, err)
	}
	if offer.GetOffer().GetStatus() != property.OfferStatus_ACCEPTED {
		return nil, &common.Conflict{Message: "Only an accepted offer can become a transaction."}
	}
	nd, fieldErrs := domain.ValidateNewTransaction(offerInput(offer, string(req.ClosingDate)))
	if len(fieldErrs) > 0 {
		return nil, toValidationError(fieldErrs)
	}

	d := newTransaction(rc, nd, now)
	d.OfferID = req.OfferId
	event := audit.New(ctx, rc, now, audit.Event{
		Source: h.opts.Name, Action: "transaction.create", ResourceType: "transaction", ResourceID: d.ID,
		Details: map[string]string{"address": d.PropertyAddress, "office": d.Office, "offerId": d.OfferID},
	})
	created, existed, err := h.store.CreateTransaction(ctx, d, requestID(rc), event)
	if err != nil {
		return nil, h.internal(ctx, "open transaction", err)
	}
	if existed && created.OfferID != d.OfferID {
		// The idempotency key belongs to another transaction.
		return nil, &common.Conflict{Message: "request id already used"}
	}
	if !existed {
		h.log.InfoContext(ctx, "transaction opened from offer", slog.String("transaction_id", created.ID),
			slog.String("offer_id", d.OfferID), slog.String("request_id", requestID(rc)))
	}
	return opened(created, !existed, scopeOf(rc), now)
}

// TransactionsForOffers maps each given offer that has a transaction to it. Ids that are not canonical UUIDs
// are skipped, and at most 100 are read.
func (h *Handler) TransactionsForOffers(ctx context.Context, _ *common.RequestContext, offerIds []string) (map[string]string, error) {
	ids := make([]string, 0, min(len(offerIds), maxOfferIDs))
	for _, id := range offerIds {
		if len(ids) == maxOfferIDs {
			break
		}
		if u, err := uuid.Parse(id); err == nil && u.String() == id {
			ids = append(ids, id)
		}
	}
	found, err := h.store.TransactionsForOffers(ctx, ids)
	if err != nil {
		return nil, h.internal(ctx, "transactions for offers", err)
	}
	return found, nil
}

// opened answers with the transaction, unless the caller may not read it.
func opened(d domain.Transaction, created bool, scope store.Scope, now time.Time) (*transaction.OpenedTransaction, error) {
	if !scope.Allows(d) {
		return nil, &common.Conflict{Message: "This offer already has a transaction."}
	}
	return &transaction.OpenedTransaction{Transaction: toThriftTransaction(d, now), Created: created}, nil
}

// offerInput copies an accepted offer's facts into a create request: the one-line address, the listing agent's
// office, the acceptance date (UTC) and three parties (buyer, seller, listing agent).
func offerInput(ow *property.OfferWithListing, closingDate string) domain.NewTransactionInput {
	l, o := ow.GetListing(), ow.GetOffer()
	p := l.GetProperty()
	accepted := ""
	if at, err := time.Parse(time.RFC3339, o.GetDecidedAt()); err == nil {
		accepted = domain.FormatDate(at)
	}
	return domain.NewTransactionInput{
		PropertyAddress: fmt.Sprintf("%s, %s, %s %s", p.GetAddress(), p.GetCity(), p.GetState(), p.GetPostalCode()),
		Office:          l.GetAgent().GetOffice(),
		AcceptedDate:    accepted,
		ClosingDate:     closingDate,
		Parties: []domain.Party{
			{Role: domain.Buyer, Name: o.GetBuyer().GetName(), Email: o.GetBuyer().GetEmail()},
			{Role: domain.Seller, Name: l.GetSeller().GetName(), Email: l.GetSeller().GetEmail()},
			{Role: domain.ListingAgent, Name: l.GetAgent().GetName(), Email: l.GetAgent().GetEmail()},
		},
	}
}

// dependency passes on property-go's declared answers; the adapter turns every other failure into Unavailable.
func (h *Handler) dependency(ctx context.Context, err error) error {
	var notFound *common.NotFound
	var unavailable *common.Unavailable
	switch {
	case errors.As(err, &notFound):
		return &common.NotFound{Message: "offer not found"}
	case errors.As(err, &unavailable):
		h.log.WarnContext(ctx, "dependency unavailable", slog.String("dependency", unavailable.Dependency))
		return unavailable
	}
	return h.internal(ctx, "read offer", err)
}
```

- [ ] **Step 12: Wire property-go into main**

In `services/transaction-go/cmd/transaction-go/main.go`, replace the `opts.Processor = ...` line with:

```go
	// Opening a transaction from an offer reads the offer from property-go (ADR-010).
	offers := handler.PropertyOffers{
		Caller: observability.NewThriftCaller(observability.EnvString("PROPERTY_GO_URL", "http://property-go:9106/thrift"), 2*time.Second),
	}
	opts.Processor = transaction.NewTransactionServiceProcessor(handler.New(store.NewPostgres(pool), offers, opts, time.Now, log))
```

In `compose.yaml`, under `transaction-go:` → `environment:`, add after `COMPLIANCE_NODE_URL`:

```yaml
      PROPERTY_GO_URL: http://property-go:9106/thrift
```

- [ ] **Step 13: Run the tests and lint**

Run: `source "…/env.sh" && npm test -w @brokerflow/transaction-go && npm run lint -w @brokerflow/transaction-go && npm run test:contract:static`
Expected: PASS. Coverage gates hold (domain ≥ 90%, overall ≥ 80%), and lint reports nothing.

- [ ] **Step 14: Commit**

```bash
git add contracts/thrift/transaction.thrift contracts/go contracts/node contracts/python contracts/json \
  services/transaction-go/migrations/00003_offer_link.sql services/transaction-go/internal services/transaction-go/cmd compose.yaml
git commit -m "feat(transaction-go): open a transaction from an accepted offer in property-go

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: API contracts and permissions

**Files:**
- Create: `contracts/api/src/input.ts`, `agents.ts`, `agents.test.ts`, `listings.ts`, `listings.test.ts`
- Modify: `contracts/api/src/transactions.ts`, `audit.ts`, `auth.ts`, `index.ts`
- Modify: `platform/security/src/permissions.json`, `permissions.test.ts`
- Modify: `platform/gateway/src/permissions.test.ts` (the `GET /me` expectation only)

**Interfaces:**
- Produces, in `@brokerflow/api-contracts`:
  - **Enums:** `AgentStatus` (`onboarding`, `active`), `LicenseStatus` (`pending`, `verified`, `rejected`), `PropertyType` (`single_family`, `condo`, `townhouse`, `multi_family`, `land`), `ListingStatus` (`draft`, `active`, `under_contract`) and `OfferStatus` (`received`, `accepted`, `rejected`).
  - **Agent requests:** `OnboardAgentRequest` (`{ name, email, officeId, license: LicenseInput }`), `LicenseInput` (`{ state, number, expiresOn }`), `RejectLicenseRequest` (`{ reason }`) and `AgentFilter` (`{ status?, q?, page, pageSize }`).
  - **Agent responses:** `Office`, `OfficeList` (`{ items: Office[] }`), `License`, `Agent` and `AgentPage`.
  - **Listing requests:**
    - `RegisterPropertyRequest`: `{ address, city, state, postalCode, type, bedrooms?, bathrooms?, squareFeet?, sellerName, sellerEmail?, listPrice, agentEmail }`, with `listPrice` in whole dollars.
    - `RecordOfferRequest`: `{ buyerName, buyerEmail?, amount }`.
    - `RejectOfferRequest` (`{ reason? }`), `ListingFilter` (`{ status?, q?, page, pageSize }`) and `CreateFromOfferRequest` (`{ offerId, closingDate }`).
  - **Listing responses:** `Property`, `ListingParty`, `ListingAgent`, `Offer` (`amount` in dollars), `Listing` (`listPrice` in dollars), `ListingPage`, `OfferWithListing` and `ReadyToOpen` (`{ items: OfferWithListing[] }`).
  - **Inferred form types:** `OnboardAgentInput`, `LicenseFormInput`, `RegisterPropertyInput`, `RecordOfferInput` and `CreateFromOfferInput` (each `z.input<...>`).
  - **Other changes:** `Transaction.offerId?: string`, `MAX_DOLLARS = 100_000_000`, and new entries in `AUDIT_ACTIONS` and `PERMISSIONS`.
- Produces (security): `agent:read`, `agent:onboard`, `license:verify`, `listing:read` and `listing:write`, as in spec §7.

- [ ] **Step 1: Write the failing contract tests**

Create `contracts/api/src/agents.test.ts`:

```ts
import { describe, expect, test } from "@jest/globals";
import { Agent, AgentFilter, LicenseInput, OnboardAgentRequest, RejectLicenseRequest } from "./agents.js";
import { toFieldErrors } from "./errors.js";

const valid = {
  name: "  Riley Agent ",
  email: " agent@brokerflow.example ",
  officeId: "00000000-0000-4000-8000-000000000001",
  license: { state: "tx", number: " TX-0612345 ", expiresOn: "2028-06-30" },
};

const fieldsOf = (schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } }, input: unknown) => {
  const result = schema.safeParse(input);
  return result.success ? {} : Object.fromEntries(toFieldErrors(result.error as never).map((f) => [f.field, f.message]));
};

describe("OnboardAgentRequest", () => {
  test("accepts a valid request, trimming text and upper-casing the state", () => {
    expect(OnboardAgentRequest.parse(valid)).toEqual({
      name: "Riley Agent",
      email: "agent@brokerflow.example",
      officeId: valid.officeId,
      license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" },
    });
  });

  test("reports each problem on its field, with the license fields dotted", () => {
    expect(fieldsOf(OnboardAgentRequest, { name: " ", email: "riley", officeId: "", license: { state: "Texas", number: "TX 1", expiresOn: "30/06/2028" } })).toEqual({
      name: "Enter the agent's name.",
      email: "Enter a valid email address.",
      officeId: "Choose one of the offices.",
      "license.state": "Use the two-letter state code, e.g. TX.",
      "license.number": "Use up to 30 letters, digits and dashes.",
      "license.expiresOn": "Enter the expiry date as a date (YYYY-MM-DD).",
    });
    expect(fieldsOf(OnboardAgentRequest, { ...valid, name: "x".repeat(101) })).toEqual({ name: "Use at most 100 characters." });
  });

  test("a license on its own uses undotted fields", () => {
    expect(fieldsOf(LicenseInput, { state: "T", number: "", expiresOn: "" })).toEqual({
      state: "Use the two-letter state code, e.g. TX.",
      number: "Use up to 30 letters, digits and dashes.",
      expiresOn: "Enter the expiry date as a date (YYYY-MM-DD).",
    });
  });
});

describe("other agent schemas", () => {
  test("a rejection needs a reason of 1 to 500 characters", () => {
    expect(RejectLicenseRequest.parse({ reason: "  Number does not match " })).toEqual({ reason: "Number does not match" });
    expect(fieldsOf(RejectLicenseRequest, { reason: " " })).toEqual({ reason: "Give a reason." });
    expect(fieldsOf(RejectLicenseRequest, {})).toEqual({ reason: "Give a reason." });
    expect(fieldsOf(RejectLicenseRequest, { reason: "x".repeat(501) })).toEqual({ reason: "Use at most 500 characters." });
  });

  test("the agent filter reads the query string", () => {
    expect(AgentFilter.parse({ status: "active", q: " riley ", page: "2" })).toEqual({ status: "active", q: "riley", page: 2, pageSize: 20 });
    expect(AgentFilter.parse({ q: "  " })).toEqual({ page: 1, pageSize: 20 });
    expect(AgentFilter.safeParse({ status: "retired" }).success).toBe(false);
  });

  test("an agent response carries the office, the license and mayList", () => {
    const agent = {
      id: "a-1",
      name: "Riley Agent",
      email: "agent@brokerflow.example",
      office: { id: "o-1", name: "Downtown", region: "Central" },
      status: "active",
      license: { state: "TX", number: "TX-1", expiresOn: "2028-06-30", status: "verified", decidedBy: "u-broker", decidedAt: "2027-01-06T10:00:00Z" },
      createdAt: "2027-01-05T09:00:00Z",
      mayList: true,
    };
    expect(Agent.parse(agent)).toEqual(agent);
    expect(Agent.safeParse({ ...agent, status: "suspended" }).success).toBe(false);
  });
});
```

Create `contracts/api/src/listings.test.ts`:

```ts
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
    expect(ListingFilter.safeParse({ status: "sold" }).success).toBe(false);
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
```

In `contracts/api/src/auth.test.ts`, nothing changes: its first test already compares `PERMISSIONS` with `permissions.json`.

- [ ] **Step 2: Run them to make sure they fail**

Run: `npm test -w @brokerflow/api-contracts`
Expected: FAIL: `Cannot find module './agents.js'` and `'./listings.js'`.

- [ ] **Step 3: Move the shared input helpers**

Create `contracts/api/src/input.ts`:

```ts
import { z } from "zod";

// Helpers shared by the request schemas. Not exported from the package.

/** Trims strings and turns blank ones into "absent". */
export const blankToUndefined = (value: unknown) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

/** Blank strings, null and NaN (an empty number input) become "absent". */
export const blankNumberToUndefined = (value: unknown) =>
  value === null || value === "" || (typeof value === "number" && Number.isNaN(value)) ? undefined : value;

export const isValidDate = (value: unknown) => z.iso.date().safeParse(value).success;

export const isoDate = (label: string) => z.iso.date({ error: `Enter the ${label} as a date (YYYY-MM-DD).` });

/** A required line of text, trimmed, 1 to max characters. */
export const text = (missing: string, max: number) =>
  z.string({ error: missing }).trim().min(1, { error: missing }).max(max, { error: `Use at most ${max} characters.` });

/** A two-letter US state code, upper-cased. */
export const stateCode = () =>
  z
    .string({ error: "Use the two-letter state code, e.g. TX." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, { error: "Use the two-letter state code, e.g. TX." });

/** A required email address, trimmed. */
export const requiredEmail = (missing = "Enter a valid email address.") =>
  z.preprocess(blankToUndefined, z.email({ error: missing }).max(200, { error: "Use at most 200 characters." }));

/** An optional email address: blank is absent. */
export const optionalEmail = () =>
  z.preprocess(blankToUndefined, z.email({ error: "Enter a valid email address." }).max(200, { error: "Use at most 200 characters." }).optional());
```

In `contracts/api/src/transactions.ts`, delete the local `blankToUndefined`, `isValidDate` and `isoDate` definitions, and add after `import { z } from "zod";`:

```ts
import { blankToUndefined, isoDate, isValidDate } from "./input.js";
```

In `Transaction`, add after `createdAt: z.string(),`:

```ts
  /** The accepted offer this transaction was opened from (step 7); absent for the blank form's. */
  offerId: z.string().optional(),
```

- [ ] **Step 4: Write the agent schemas**

Create `contracts/api/src/agents.ts`:

```ts
import { z } from "zod";
import { blankToUndefined, isoDate, requiredEmail, stateCode, text } from "./input.js";
import { PageInfo } from "./transactions.js";

// Agents and their licenses, as the gateway serves them from backoffice-go (demo steps 1-2).

export const AgentStatus = z.enum(["onboarding", "active"]);
export type AgentStatus = z.infer<typeof AgentStatus>;
export const LicenseStatus = z.enum(["pending", "verified", "rejected"]);
export type LicenseStatus = z.infer<typeof LicenseStatus>;

// ---- requests ----

export const LicenseInput = z.object({
  state: stateCode(),
  number: z
    .string({ error: "Use up to 30 letters, digits and dashes." })
    .trim()
    .regex(/^[A-Za-z0-9-]{1,30}$/, { error: "Use up to 30 letters, digits and dashes." }),
  /** The service checks that it is after today. */
  expiresOn: isoDate("expiry date"),
});
export type LicenseInput = z.infer<typeof LicenseInput>;
export type LicenseFormInput = z.input<typeof LicenseInput>;

export const OnboardAgentRequest = z.object({
  name: text("Enter the agent's name.", 100),
  email: requiredEmail(),
  officeId: z.string({ error: "Choose one of the offices." }).min(1, { error: "Choose one of the offices." }),
  license: LicenseInput,
});
export type OnboardAgentRequest = z.infer<typeof OnboardAgentRequest>;
export type OnboardAgentInput = z.input<typeof OnboardAgentRequest>;

export const RejectLicenseRequest = z.object({ reason: text("Give a reason.", 500) });
export type RejectLicenseRequest = z.infer<typeof RejectLicenseRequest>;

/** GET /agents query string. */
export const AgentFilter = z.object({
  status: AgentStatus.optional(),
  q: z.preprocess(blankToUndefined, z.string().max(200).optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type AgentFilter = z.infer<typeof AgentFilter>;

// ---- responses ----

export const Office = z.object({ id: z.string(), name: z.string(), region: z.string() });
export type Office = z.infer<typeof Office>;

/** GET /offices, by name. */
export const OfficeList = z.object({ items: z.array(Office) });
export type OfficeList = z.infer<typeof OfficeList>;

export const License = z.object({
  state: z.string(),
  number: z.string(),
  expiresOn: z.string(),
  status: LicenseStatus,
  /** The deciding user's id, e.g. "u-broker". */
  decidedBy: z.string().optional(),
  decidedAt: z.string().optional(),
  rejectionReason: z.string().optional(),
});
export type License = z.infer<typeof License>;

export const Agent = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  office: Office,
  status: AgentStatus,
  license: License,
  createdAt: z.string(),
  /** Active, verified and unexpired today: the agent's listings can be published. */
  mayList: z.boolean(),
});
export type Agent = z.infer<typeof Agent>;

export const AgentPage = z.object({ items: z.array(Agent), page: PageInfo });
export type AgentPage = z.infer<typeof AgentPage>;
```

- [ ] **Step 5: Write the listing schemas**

Create `contracts/api/src/listings.ts`:

```ts
import { z } from "zod";
import { blankNumberToUndefined, blankToUndefined, isoDate, optionalEmail, requiredEmail, stateCode, text } from "./input.js";
import { PageInfo } from "./transactions.js";

// Properties, listings and offers, as the gateway serves them from property-go (demo steps 3-7).
// Amounts are whole US dollars here; the gateway converts to and from cents.

export const MAX_DOLLARS = 100_000_000;

export const PropertyType = z.enum(["single_family", "condo", "townhouse", "multi_family", "land"]);
export type PropertyType = z.infer<typeof PropertyType>;
export const ListingStatus = z.enum(["draft", "active", "under_contract"]);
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
```

In `contracts/api/src/index.ts`, add:

```ts
export * from "./agents.js";
export * from "./listings.js";
```

- [ ] **Step 6: Name the new permissions and audit actions**

In `contracts/api/src/auth.ts`, replace `PERMISSIONS` with:

```ts
export const PERMISSIONS = [
  "transaction:read",
  "transaction:create",
  "milestone:complete",
  "system:health",
  "audit:read",
  "agent:read",
  "agent:onboard",
  "license:verify",
  "listing:read",
  "listing:write",
] as const;
```

In `contracts/api/src/audit.ts`, replace `AUDIT_ACTIONS` with:

```ts
/**
 * The actions recorded today. A refused request is recorded under the permission it lacked, e.g. "audit.read";
 * some names ("agent.onboard", "license.verify") are both an action and a permission.
 */
export const AUDIT_ACTIONS = [
  "transaction.create",
  "milestone.complete",
  "agent.onboard",
  "license.verify",
  "license.reject",
  "license.update",
  "listing.register",
  "listing.publish",
  "offer.record",
  "offer.accept",
  "offer.reject",
  "auth.login",
  "auth.refresh",
  "auth.logout",
  "transaction.read",
  "agent.read",
  "listing.read",
  "listing.write",
  "audit.read",
  "system.health",
] as const;
```

In `platform/security/src/permissions.json`, add after `"audit:read": {...}`:

```json
  "agent:read": {
    "office_manager": "all",
    "managing_broker": "all",
    "admin": "all"
  },
  "agent:onboard": {
    "office_manager": "all"
  },
  "license:verify": {
    "managing_broker": "all"
  },
  "listing:read": {
    "coordinator": "all",
    "office_manager": "all",
    "managing_broker": "all",
    "agent": "own",
    "admin": "all"
  },
  "listing:write": {
    "office_manager": "all",
    "managing_broker": "all",
    "agent": "own"
  }
```

- [ ] **Step 7: Pin the separation of duties in the security tests**

In `platform/security/src/permissions.test.ts`, change the agent expectation in "permissionsFor lists exactly the granted permissions with their scopes" to:

```ts
    expect(permissionsFor("agent")).toEqual({
      "transaction:read": "own",
      "transaction:create": "own",
      "listing:read": "own",
      "listing:write": "own",
    });
```

Add these tests inside `describe("permission matrix", ...)`:

```ts
  test("office managers onboard agents and managing brokers verify licenses, never the same role", () => {
    const onboard = ROLES.filter((role) => scopeFor(role, "agent:onboard"));
    const verify = ROLES.filter((role) => scopeFor(role, "license:verify"));
    expect(onboard).toEqual(["office_manager"]);
    expect(verify).toEqual(["managing_broker"]);
  });

  test("admins read agents and listings but change nothing", () => {
    expect(scopeFor("admin", "agent:read")).toBe("all");
    expect(scopeFor("admin", "listing:read")).toBe("all");
    for (const permission of ["agent:onboard", "license:verify", "listing:write"] as const) {
      expect(scopeFor("admin", permission)).toBeUndefined();
    }
  });

  test("agents read and write only their own listings", () => {
    expect(scopeFor("agent", "listing:read")).toBe("own");
    expect(scopeFor("agent", "listing:write")).toBe("own");
    expect(scopeFor("agent", "agent:read")).toBeUndefined();
  });
```

In `platform/gateway/src/permissions.test.ts`, change the last expectation of "GET /me returns the user and their permissions" to:

```ts
    expect(res.body.permissions).toEqual({
      "transaction:read": "own",
      "transaction:create": "own",
      "listing:read": "own",
      "listing:write": "own",
    });
```

- [ ] **Step 8: Run the tests and lint**

Run: `npm test -w @brokerflow/api-contracts && npm run lint -w @brokerflow/api-contracts && npm test -w @brokerflow/security && npm run lint -w @brokerflow/security && npm test -w @brokerflow/gateway -- src/permissions.test.ts`
Expected: PASS. The gateway's permission matrix does not list the new routes yet; Tasks 10 and 11 add them.

- [ ] **Step 9: Commit**

```bash
git add contracts/api/src platform/security/src/permissions.json platform/security/src/permissions.test.ts \
  platform/gateway/src/permissions.test.ts
git commit -m "feat(api-contracts): agent, listing and offer schemas, and their permissions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Gateway — offices, agents and licenses

**Files:**
- Create: `platform/gateway/src/mappers/common.ts`, `mappers/agents.ts`, `routes/agents.ts`, `agents.test.ts`
- Modify: `platform/gateway/src/mappers/transaction.ts`, `routes/transactions.ts`, `clients.ts`, `app.ts`, `test-helpers.ts`, `permissions.test.ts`

**Interfaces:**
- Consumes: the `backoffice` Thrift types (Task 4), and `OnboardAgentRequest`, `LicenseInput`, `RejectLicenseRequest`, `AgentFilter` and `Agent` (Task 9).
- Produces:
  - `ServiceClients.backoffice` with `listOffices`, `onboardAgent`, `listAgents`, `getAgent`, `findAgentByEmail`, `verifyLicense`, `rejectLicense` and `updateLicense`.
  - `mappers/common.ts`: `enumName`, `enumValue`, `optional` and `toThriftPage({ page, pageSize })`.
  - `mappers/agents.ts`: `toOfficeDto`, `toAgentDto`, `toThriftOnboard`, `toThriftLicense` and `toThriftAgentFilter`.
  - `routes/agents.ts`: `agentRoutes(clients, audit)`.
  - `test-helpers.ts`: `sampleAgent(over?)` and `onboardBody()`, and `fakeClients()` gains `backoffice`.

| Method and path | Permission | Answer |
|---|---|---|
| `GET /offices` | `agent:read` | `{ items: Office[] }` |
| `GET /agents` | `agent:read` | `AgentPage` |
| `POST /agents` | `agent:onboard` | 201 `Agent` |
| `GET /agents/me` | `listing:write` | `Agent`, or 404 |
| `GET /agents/:id` | `agent:read` | `Agent` |
| `POST /agents/:id/license/verify` | `license:verify` | `Agent` |
| `POST /agents/:id/license/reject` | `license:verify` | `Agent` |
| `PUT /agents/:id/license` | `agent:onboard` | `Agent` |

- [ ] **Step 1: Share the mapping helpers**

Create `platform/gateway/src/mappers/common.ts`:

```ts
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
```

In `platform/gateway/src/mappers/transaction.ts`:
- Delete the local `ThriftEnum` type and the `enumName`, `enumValue`, `optional` and `toThriftPage` functions.
- Add `import { enumName, enumValue, optional } from "./common.js";`, and remove `common` from the `@brokerflow/contracts` import if nothing else uses it.
- In `toTransactionDto`, add after `createdAt: d.createdAt,`:

```ts
    ...(d.offerId ? { offerId: d.offerId } : {}),
```

In `platform/gateway/src/routes/transactions.ts`, import `toThriftPage` from `../mappers/common.js` instead of `../mappers/transaction.js`.

Run: `npm test -w @brokerflow/gateway && npm run lint -w @brokerflow/gateway`
Expected: PASS (a refactor; nothing changes).

- [ ] **Step 2: Add the backoffice-go client**

In `platform/gateway/src/clients.ts`:

Add `backoffice` to the `@brokerflow/contracts` import, and these types after `type Transaction = ...`:

```ts
type Agent = InstanceType<typeof backoffice.Agent>;
type BackofficeClient = InstanceType<typeof BackofficeService.Client>;
```

Add to `ServiceClients`, after `transaction: {...};`:

```ts
  backoffice: {
    listOffices(rc: RequestContext): Promise<InstanceType<typeof backoffice.Office>[]>;
    onboardAgent(rc: RequestContext, req: InstanceType<typeof backoffice.OnboardAgentRequest>): Promise<Agent>;
    listAgents(
      rc: RequestContext,
      filter: InstanceType<typeof backoffice.AgentFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof backoffice.AgentPage>>;
    getAgent(rc: RequestContext, agentId: string): Promise<Agent>;
    findAgentByEmail(rc: RequestContext, email: string): Promise<Agent>;
    verifyLicense(rc: RequestContext, agentId: string): Promise<Agent>;
    rejectLicense(rc: RequestContext, agentId: string, reason: string): Promise<Agent>;
    updateLicense(rc: RequestContext, agentId: string, license: InstanceType<typeof backoffice.LicenseInput>): Promise<Agent>;
  };
```

In `createThriftClients`, add after `onCompliance`:

```ts
  const backofficeUrl = config.serviceUrls["backoffice-go"];
  const onBackoffice = <T>(rc: RequestContext, call: (c: BackofficeClient) => Promise<T>) =>
    callThrift(BackofficeService as ServiceModule<BackofficeClient>, backofficeUrl, call, options(rc));
```

and to the returned object, after `compliance: {...},`:

```ts
    backoffice: {
      listOffices: (rc) => onBackoffice(rc, (c) => c.listOffices(rc)),
      onboardAgent: (rc, req) => onBackoffice(rc, (c) => c.onboardAgent(rc, req)),
      listAgents: (rc, filter, page) => onBackoffice(rc, (c) => c.listAgents(rc, filter, page)),
      getAgent: (rc, id) => onBackoffice(rc, (c) => c.getAgent(rc, id)),
      findAgentByEmail: (rc, email) => onBackoffice(rc, (c) => c.findAgentByEmail(rc, email)),
      verifyLicense: (rc, id) => onBackoffice(rc, (c) => c.verifyLicense(rc, id)),
      rejectLicense: (rc, id, reason) => onBackoffice(rc, (c) => c.rejectLicense(rc, id, reason)),
      updateLicense: (rc, id, license) => onBackoffice(rc, (c) => c.updateLicense(rc, id, license)),
    },
```

- [ ] **Step 3: Fake it in the test helpers**

In `platform/gateway/src/test-helpers.ts`:

Add `backoffice` to the `@brokerflow/contracts` import, and these helpers after `sampleAuditEvent`:

```ts
export function sampleAgent(over: Record<string, unknown> = {}): InstanceType<typeof backoffice.Agent> {
  return new backoffice.Agent({
    id: "a-1",
    name: "Riley Agent",
    email: "agent@brokerflow.example",
    office: new backoffice.Office({ id: "o-1", name: "Downtown", region: "Central" }),
    status: backoffice.AgentStatus.ONBOARDING,
    license: new backoffice.License({ state: "TX", number: "TX-0612345", expiresOn: "2028-06-30", status: backoffice.LicenseStatus.PENDING }),
    createdAt: "2027-01-05T09:00:00Z",
    mayList: false,
    ...over,
  });
}

/** A valid POST /agents body. */
export function onboardBody() {
  return {
    name: "Riley Agent",
    email: "agent@brokerflow.example",
    officeId: "o-1",
    license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" },
  };
}
```

Add to `FakeClients`:

```ts
  backoffice: jest.Mocked<ServiceClients["backoffice"]>;
```

and to the object `fakeClients()` returns, after `compliance: {...},`:

```ts
    backoffice: {
      listOffices: jest.fn(async () => [
        new backoffice.Office({ id: "o-1", name: "Downtown", region: "Central" }),
        new backoffice.Office({ id: "o-2", name: "Uptown", region: "North" }),
      ]),
      onboardAgent: jest.fn(async () => sampleAgent()),
      listAgents: jest.fn(
        async () => new backoffice.AgentPage({ items: [sampleAgent()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      getAgent: jest.fn(async () => sampleAgent()),
      findAgentByEmail: jest.fn(async () => sampleAgent()),
      verifyLicense: jest.fn(async () => sampleAgent({ status: backoffice.AgentStatus.ACTIVE, mayList: true })),
      rejectLicense: jest.fn(async () => sampleAgent()),
      updateLicense: jest.fn(async () => sampleAgent()),
    },
```

- [ ] **Step 4: Write the failing route tests**

Create `platform/gateway/src/agents.test.ts`:

```ts
import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { backoffice, common } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { authFor, makeApp, onboardBody, sampleAgent } from "./test-helpers.js";

describe("offices and agents", () => {
  test("GET /offices lists the offices", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/api/v3/offices").set(await authFor("office_manager"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        { id: "o-1", name: "Downtown", region: "Central" },
        { id: "o-2", name: "Uptown", region: "North" },
      ],
    });
  });

  test("GET /agents maps the filter and the agents", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/agents?status=onboarding&q=riley&page=2&pageSize=5").set(await authFor("managing_broker"));
    expect(res.status).toBe(200);
    const [rc, filter, page] = clients.backoffice.listAgents.mock.calls[0]!;
    expect(rc).toMatchObject({ role: "managing_broker", scope: "all" });
    expect(filter).toMatchObject({ status: backoffice.AgentStatus.ONBOARDING, query: "riley" });
    expect(page).toMatchObject({ page: 2, pageSize: 5 });
    expect(res.body).toEqual({
      items: [
        {
          id: "a-1",
          name: "Riley Agent",
          email: "agent@brokerflow.example",
          office: { id: "o-1", name: "Downtown", region: "Central" },
          status: "onboarding",
          license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30", status: "pending" },
          createdAt: "2027-01-05T09:00:00Z",
          mayList: false,
        },
      ],
      page: { page: 1, pageSize: 20, total: 1 },
    });
  });

  test("a bad filter → 400 before calling the service", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/agents?status=retired").set(await authFor("office_manager"));
    expect(res.status).toBe(400);
    expect(clients.backoffice.listAgents).not.toHaveBeenCalled();
  });

  test("GET /agents/:id and GET /agents/me", async () => {
    const { app, clients } = makeApp();
    expect((await request(app).get("/api/v3/agents/a-1").set(await authFor("admin"))).status).toBe(200);
    expect(clients.backoffice.getAgent.mock.calls[0]![1]).toBe("a-1");

    const me = await request(app).get("/api/v3/agents/me").set(await authFor("agent"));
    expect(me.status).toBe(200);
    expect(clients.backoffice.findAgentByEmail.mock.calls[0]![1]).toBe("agent@brokerflow.example");
    expect(clients.backoffice.getAgent).toHaveBeenCalledTimes(1);

    clients.backoffice.findAgentByEmail.mockRejectedValueOnce(new common.NotFound({ message: "agent not found" }));
    expect((await request(app).get("/api/v3/agents/me").set(await authFor("agent"))).status).toBe(404);
  });
});

describe("onboarding", () => {
  test("validates and maps the request; 201 with the agent", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app).post("/api/v3/agents").set(await authFor("office_manager")).send({ ...onboardBody(), name: " Riley Agent " });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: "a-1", status: "onboarding", license: { status: "pending" } });
    const [, req] = clients.backoffice.onboardAgent.mock.calls[0]!;
    expect(req).toMatchObject({ name: "Riley Agent", email: "agent@brokerflow.example", officeId: "o-1" });
    expect(req.license).toMatchObject({ state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" });
    // backoffice-go records the success in the same database transaction.
    expect(audits()).toEqual([]);
  });

  test("a malformed body → 400 with dotted fields, recorded as a failure", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/agents")
      .set(await authFor("office_manager"))
      .send({ ...onboardBody(), license: { state: "Texas", number: "TX-1", expiresOn: "2028-06-30" } });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "license.state", message: "Use the two-letter state code, e.g. TX." }]);
    expect(clients.backoffice.onboardAgent).not.toHaveBeenCalled();
    expect(audits()).toEqual([expect.objectContaining({ action: "agent.onboard", outcome: "failure", details: { status: "400" } })]);
  });

  test("the service's field errors reach the form", async () => {
    const { app, clients } = makeApp();
    clients.backoffice.onboardAgent.mockRejectedValueOnce(
      new common.ValidationError({
        message: "agent is invalid",
        fields: [new common.FieldError({ field: "email", message: "An agent with this email is already onboarded." })],
      }),
    );
    const res = await request(app).post("/api/v3/agents").set(await authFor("office_manager")).send(onboardBody());
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "email", message: "An agent with this email is already onboarded." }]);
  });

  test("backoffice-go unreachable → 503", async () => {
    const { app, clients } = makeApp();
    clients.backoffice.onboardAgent.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    const res = await request(app).post("/api/v3/agents").set(await authFor("office_manager")).send(onboardBody());
    expect(res.status).toBe(503);
  });
});

describe("license decisions", () => {
  test("the broker verifies; the agent comes back active", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).post("/api/v3/agents/a-1/license/verify").set(await authFor("managing_broker")).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "active", mayList: true });
    expect(clients.backoffice.verifyLicense.mock.calls[0]![1]).toBe("a-1");
  });

  test("a refused decision answers 409 with the reason and is recorded", async () => {
    const { app, clients, audits } = makeApp();
    clients.backoffice.verifyLicense.mockRejectedValueOnce(new common.Conflict({ message: "Only a pending license can be verified or rejected." }));
    const res = await request(app).post("/api/v3/agents/a-1/license/verify").set(await authFor("managing_broker")).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("Only a pending license can be verified or rejected.");
    expect(audits()).toEqual([
      expect.objectContaining({ action: "license.verify", outcome: "failure", resourceType: "agent", resourceId: "a-1", details: { status: "409" } }),
    ]);
  });

  test("rejecting needs a reason", async () => {
    const { app, clients } = makeApp();
    const blank = await request(app).post("/api/v3/agents/a-1/license/reject").set(await authFor("managing_broker")).send({ reason: " " });
    expect(blank.status).toBe(400);
    expect(blank.body.error.fields).toEqual([{ field: "reason", message: "Give a reason." }]);
    const ok = await request(app).post("/api/v3/agents/a-1/license/reject").set(await authFor("managing_broker")).send({ reason: " Wrong number " });
    expect(ok.status).toBe(200);
    expect(clients.backoffice.rejectLicense.mock.calls[0]!.slice(1)).toEqual(["a-1", "Wrong number"]);
  });

  test("the office manager corrects a rejected license", async () => {
    const { app, clients } = makeApp();
    clients.backoffice.updateLicense.mockResolvedValueOnce(sampleAgent());
    const res = await request(app)
      .put("/api/v3/agents/a-1/license")
      .set(await authFor("office_manager"))
      .send({ state: "tx", number: "TX-0612346", expiresOn: "2028-06-30" });
    expect(res.status).toBe(200);
    const [, id, license] = clients.backoffice.updateLicense.mock.calls[0]!;
    expect(id).toBe("a-1");
    expect(license).toMatchObject({ state: "TX", number: "TX-0612346", expiresOn: "2028-06-30" });
  });

  test("the office manager may not verify, and the refusal names the permission", async () => {
    const { app, audits } = makeApp();
    const res = await request(app).post("/api/v3/agents/a-1/license/verify").set(await authFor("office_manager")).send({});
    expect(res.status).toBe(403);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "license.verify", outcome: "denied", resourceType: "agent", resourceId: "a-1" }),
    ]);
  });
});
```

In `platform/gateway/src/permissions.test.ts`:
- Change `type Method = "get" | "post";` to `type Method = "get" | "post" | "put";`.
- Import `onboardBody` from `./test-helpers.js`.
- Add to `ROUTES`:

```ts
  { method: "get", path: "/api/v3/offices", permission: "agent:read" },
  { method: "get", path: "/api/v3/agents", permission: "agent:read" },
  { method: "post", path: "/api/v3/agents", permission: "agent:onboard", body: onboardBody },
  { method: "get", path: "/api/v3/agents/me", permission: "listing:write" },
  { method: "get", path: "/api/v3/agents/a-1", permission: "agent:read" },
  { method: "post", path: "/api/v3/agents/a-1/license/verify", permission: "license:verify", body: () => ({}) },
  { method: "post", path: "/api/v3/agents/a-1/license/reject", permission: "license:verify", body: () => ({ reason: "Wrong number" }) },
  { method: "put", path: "/api/v3/agents/a-1/license", permission: "agent:onboard", body: () => onboardBody().license },
```

Run: `npm test -w @brokerflow/gateway -- src/agents.test.ts src/permissions.test.ts`
Expected: FAIL. The new routes answer 404 `Route not found`.

- [ ] **Step 5: Write the agent mappers**

Create `platform/gateway/src/mappers/agents.ts`:

```ts
import type { AgentFilter, Agent as AgentDto, LicenseInput, OnboardAgentRequest, Office as OfficeDto } from "@brokerflow/api-contracts";
import { backoffice } from "@brokerflow/contracts";
import { enumName, enumValue, optional } from "./common.js";

export function toOfficeDto(o: InstanceType<typeof backoffice.Office>): OfficeDto {
  return { id: o.id, name: o.name, region: o.region };
}

export function toAgentDto(a: InstanceType<typeof backoffice.Agent>): AgentDto {
  const l = a.license;
  return {
    id: a.id,
    name: a.name,
    email: a.email,
    office: toOfficeDto(a.office),
    status: enumName(backoffice.AgentStatus, a.status),
    license: optional({
      state: l.state,
      number: l.number,
      expiresOn: l.expiresOn,
      status: enumName(backoffice.LicenseStatus, l.status),
      decidedBy: l.decidedBy,
      decidedAt: l.decidedAt,
      rejectionReason: l.rejectionReason,
    }) as AgentDto["license"],
    createdAt: a.createdAt,
    mayList: a.mayList,
  };
}

export function toThriftLicense(l: LicenseInput): InstanceType<typeof backoffice.LicenseInput> {
  return new backoffice.LicenseInput({ state: l.state, number: l.number, expiresOn: l.expiresOn });
}

export function toThriftOnboard(body: OnboardAgentRequest): InstanceType<typeof backoffice.OnboardAgentRequest> {
  return new backoffice.OnboardAgentRequest({
    name: body.name,
    email: body.email,
    officeId: body.officeId,
    license: toThriftLicense(body.license),
  });
}

export function toThriftAgentFilter(f: AgentFilter): InstanceType<typeof backoffice.AgentFilter> {
  const filter = new backoffice.AgentFilter();
  if (f.status) filter.status = enumValue(backoffice.AgentStatus, f.status);
  if (f.q) filter.query = f.q;
  return filter;
}
```

- [ ] **Step 6: Write the agent routes**

Create `platform/gateway/src/routes/agents.ts`:

```ts
import Router from "@koa/router";
import { AgentFilter, LicenseInput, OnboardAgentRequest, RejectLicenseRequest } from "@brokerflow/api-contracts";
import { audited, type Audit } from "../audit.js";
import type { User } from "../auth/users.js";
import type { ServiceClients } from "../clients.js";
import { parseOr400 } from "../errors.js";
import { toAgentDto, toOfficeDto, toThriftAgentFilter, toThriftLicense, toThriftOnboard } from "../mappers/agents.js";
import { toPageInfo, toThriftPage } from "../mappers/common.js";
import { requirePermission, type ResourceOf } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

/** Routes about an agent: the agent, when the path names one. */
const agentResource: ResourceOf = (ctx) => ({
  resourceType: "agent",
  resourceId: (ctx.params as Record<string, string | undefined> | undefined)?.id,
});

/** Demo steps 1-2: the office manager onboards agents, the managing broker decides their licenses. */
export function agentRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router();
  const canRead = requirePermission("agent:read", audit, agentResource);
  const canOnboard = requirePermission("agent:onboard", audit, agentResource);
  const canVerify = requirePermission("license:verify", audit, agentResource);

  router.get("/offices", canRead, async (ctx) => {
    ctx.body = { items: (await clients.backoffice.listOffices(requestContext(ctx))).map(toOfficeDto) };
  });

  router.get("/agents", canRead, async (ctx) => {
    const filter = parseOr400(AgentFilter, ctx.query, "Query is invalid");
    const page = await clients.backoffice.listAgents(requestContext(ctx), toThriftAgentFilter(filter), toThriftPage(filter));
    ctx.body = { items: page.items.map(toAgentDto), page: toPageInfo(page.page) };
  });

  router.post("/agents", canOnboard, async (ctx) => {
    await audited(ctx, audit, { action: "agent.onboard", resourceType: "agent" }, async () => {
      const body = parseOr400(OnboardAgentRequest, ctx.request.body);
      ctx.status = 201;
      ctx.body = toAgentDto(await clients.backoffice.onboardAgent(requestContext(ctx), toThriftOnboard(body)));
    });
  });

  // Before "/agents/:id", so "me" is not taken for an id. The caller's own agent record, linked by email.
  router.get("/agents/me", requirePermission("listing:write", audit, agentResource), async (ctx) => {
    const user = ctx.state.user as User;
    ctx.body = toAgentDto(await clients.backoffice.findAgentByEmail(requestContext(ctx), user.email));
  });

  router.get("/agents/:id", canRead, async (ctx) => {
    ctx.body = toAgentDto(await clients.backoffice.getAgent(requestContext(ctx), ctx.params.id!));
  });

  router.post("/agents/:id/license/verify", canVerify, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "license.verify", resourceType: "agent", resourceId: id }, async () => {
      ctx.body = toAgentDto(await clients.backoffice.verifyLicense(requestContext(ctx), id));
    });
  });

  router.post("/agents/:id/license/reject", canVerify, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "license.reject", resourceType: "agent", resourceId: id }, async () => {
      const { reason } = parseOr400(RejectLicenseRequest, ctx.request.body ?? {});
      ctx.body = toAgentDto(await clients.backoffice.rejectLicense(requestContext(ctx), id, reason));
    });
  });

  router.put("/agents/:id/license", canOnboard, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "license.update", resourceType: "agent", resourceId: id }, async () => {
      const license = parseOr400(LicenseInput, ctx.request.body);
      ctx.body = toAgentDto(await clients.backoffice.updateLicense(requestContext(ctx), id, toThriftLicense(license)));
    });
  });

  return router;
}
```

In `platform/gateway/src/app.ts`, import `agentRoutes` from `./routes/agents.js`, and add `agentRoutes(clients, audit)` to the list of routers mounted on `api`, after `transactionRoutes(clients, audit)`.

- [ ] **Step 7: Run the tests and lint**

Run: `npm test -w @brokerflow/gateway && npm run lint -w @brokerflow/gateway`
Expected: PASS, including the permission matrix for all seven roles on the eight new routes. Coverage holds.

- [ ] **Step 8: Commit**

```bash
git add platform/gateway/src
git commit -m "feat(gateway): offices, agents and license decisions over REST

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Gateway — listings, offers and opening a transaction

**Files:**
- Create: `platform/gateway/src/mappers/listings.ts`, `routes/listings.ts`, `routes/offers.ts`, `listings.test.ts`, `offers.test.ts`
- Modify: `platform/gateway/src/clients.ts`, `app.ts`, `test-helpers.ts`, `permissions.test.ts`

**Interfaces:**
- Consumes: the `property` Thrift types (Task 7), `CreateFromOfferRequest`/`OpenedTransaction`/`transactionsForOffers` (Task 8), the listing schemas (Task 9), and `mappers/common.ts` (Task 10).
- Produces:
  - `ServiceClients.property`: `registerProperty`, `listListings`, `getListing`, `publishListing`, `recordOffer`, `acceptOffer`, `rejectOffer`, `listAcceptedOffers` and `getOffer`.
  - `ServiceClients.transaction` gains `createTransactionFromOffer` and `transactionsForOffers`.
  - `mappers/listings.ts`: `int64`, `toDollars`, `toMoney`, `toListingDto`, `toOfferDto`, `toOfferWithListingDto`, `toThriftRegister`, `toThriftRecordOffer` and `toThriftListingFilter`.
  - `listingRoutes(clients, audit)` (prefix `/listings`) and `offerRoutes(clients, audit)`.
  - `test-helpers.ts`: `sampleListing(over?)`, `sampleOffer(over?)`, `sampleOfferWithListing(offerOver?)` and `registerBody()`; `fakeClients()` gains `property` and the two transaction calls.

| Method and path | Permission | Answer |
|---|---|---|
| `GET /listings` | `listing:read` | `ListingPage` |
| `POST /listings` | `listing:write` | 201 `Listing` (Draft). With own scope, `agentEmail` must be the caller's, else 400 |
| `GET /listings/:id` | `listing:read` | `Listing` with offers |
| `POST /listings/:id/publish` | `listing:write` | `Listing` |
| `POST /listings/:id/offers` | `listing:write` | `Listing` |
| `POST /offers/:id/accept` | `listing:write` | `Listing` |
| `POST /offers/:id/reject` | `listing:write` | `Listing`; the reason defaults to "Rejected" |
| `GET /offers/ready-to-open` | `transaction:create` | `ReadyToOpen` |
| `GET /offers/:id` | `transaction:create` | `OfferWithListing` |
| `POST /transactions/from-offer` | `transaction:create` | 201 `Transaction` when created, 200 when the offer was already open |

- [ ] **Step 1: Add the property-go client and the new transaction-go calls**

In `platform/gateway/src/clients.ts`:

Add `property` to the `@brokerflow/contracts` import, and these types:

```ts
type Listing = InstanceType<typeof property.Listing>;
type PropertyClient = InstanceType<typeof PropertyService.Client>;
```

Add to `ServiceClients.transaction`:

```ts
    createTransactionFromOffer(
      rc: RequestContext,
      req: InstanceType<typeof transaction.CreateFromOfferRequest>,
    ): Promise<InstanceType<typeof transaction.OpenedTransaction>>;
    /** offerId -> transactionId, for the offers that already have a transaction. */
    transactionsForOffers(rc: RequestContext, offerIds: string[]): Promise<Record<string, string>>;
```

Add to `ServiceClients`, after `backoffice: {...};`:

```ts
  property: {
    registerProperty(rc: RequestContext, req: InstanceType<typeof property.RegisterPropertyRequest>): Promise<Listing>;
    listListings(
      rc: RequestContext,
      filter: InstanceType<typeof property.ListingFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof property.ListingPage>>;
    getListing(rc: RequestContext, listingId: string): Promise<Listing>;
    publishListing(rc: RequestContext, listingId: string): Promise<Listing>;
    recordOffer(rc: RequestContext, req: InstanceType<typeof property.RecordOfferRequest>): Promise<Listing>;
    acceptOffer(rc: RequestContext, offerId: string): Promise<Listing>;
    rejectOffer(rc: RequestContext, offerId: string, reason: string): Promise<Listing>;
    listAcceptedOffers(rc: RequestContext, page: InstanceType<typeof common.PageRequest>): Promise<InstanceType<typeof property.OfferPage>>;
    getOffer(rc: RequestContext, offerId: string): Promise<InstanceType<typeof property.OfferWithListing>>;
  };
```

In `createThriftClients`, add after `onBackoffice`:

```ts
  const propertyUrl = config.serviceUrls["property-go"];
  const onProperty = <T>(rc: RequestContext, call: (c: PropertyClient) => Promise<T>) =>
    callThrift(PropertyService as ServiceModule<PropertyClient>, propertyUrl, call, options(rc));
```

Add to the returned `transaction` object:

```ts
      createTransactionFromOffer: (rc, req) => onTransaction(rc, (c) => c.createTransactionFromOffer(rc, req)),
      transactionsForOffers: (rc, ids) => onTransaction(rc, (c) => c.transactionsForOffers(rc, ids)),
```

and, after `backoffice: {...},`:

```ts
    property: {
      registerProperty: (rc, req) => onProperty(rc, (c) => c.registerProperty(rc, req)),
      listListings: (rc, filter, page) => onProperty(rc, (c) => c.listListings(rc, filter, page)),
      getListing: (rc, id) => onProperty(rc, (c) => c.getListing(rc, id)),
      publishListing: (rc, id) => onProperty(rc, (c) => c.publishListing(rc, id)),
      recordOffer: (rc, req) => onProperty(rc, (c) => c.recordOffer(rc, req)),
      acceptOffer: (rc, id) => onProperty(rc, (c) => c.acceptOffer(rc, id)),
      rejectOffer: (rc, id, reason) => onProperty(rc, (c) => c.rejectOffer(rc, id, reason)),
      listAcceptedOffers: (rc, page) => onProperty(rc, (c) => c.listAcceptedOffers(rc, page)),
      getOffer: (rc, id) => onProperty(rc, (c) => c.getOffer(rc, id)),
    },
```

- [ ] **Step 2: Fake them in the test helpers**

In `platform/gateway/src/test-helpers.ts`, add `property` to the `@brokerflow/contracts` import and these helpers after `onboardBody`:

```ts
/** Cents as a Thrift Money; writeI64 accepts a plain number. */
const usdCents = (cents: number) => new common.Money({ amountMinor: cents as never, currency: "USD" });

export function sampleOffer(over: Record<string, unknown> = {}): InstanceType<typeof property.Offer> {
  return new property.Offer({
    id: "o-1",
    listingId: "l-1",
    buyer: new property.Party({ name: "Alex Buyer", email: "alex@example.com" }),
    amount: usdCents(50_000_000),
    status: property.OfferStatus.RECEIVED,
    receivedAt: "2027-01-05T11:00:00Z",
    ...over,
  } as never);
}

export function sampleListing(over: Record<string, unknown> = {}): InstanceType<typeof property.Listing> {
  return new property.Listing({
    id: "l-1",
    property: new property.Property({
      id: "p-1",
      address: "12 Harbour St",
      city: "Austin",
      state: "TX",
      postalCode: "78701",
      type: property.PropertyType.SINGLE_FAMILY,
      bedrooms: 3,
      bathrooms: 2.5,
    } as never),
    agent: new property.ListingAgent({ agentId: "a-1", name: "Riley Agent", email: "agent@brokerflow.example", office: "Downtown" }),
    seller: new property.Party({ name: "Sam Seller" } as never),
    listPrice: usdCents(51_200_000),
    status: property.ListingStatus.ACTIVE,
    offerCount: 1,
    createdAt: "2027-01-05T09:00:00Z",
    publishedAt: "2027-01-05T10:00:00Z",
    offers: [sampleOffer()],
    ...over,
  } as never);
}

/** An accepted offer and its listing, under contract. */
export function sampleOfferWithListing(offerOver: Record<string, unknown> = {}): InstanceType<typeof property.OfferWithListing> {
  return new property.OfferWithListing({
    offer: sampleOffer({ status: property.OfferStatus.ACCEPTED, decidedAt: "2027-01-05T15:00:00Z", ...offerOver }),
    listing: sampleListing({ status: property.ListingStatus.UNDER_CONTRACT, offers: [] }),
  });
}

/** A valid POST /listings body; the listing agent is the demo agent, so the agent role may send it too. */
export function registerBody() {
  return {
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
  };
}
```

Add to `FakeClients`:

```ts
  property: jest.Mocked<ServiceClients["property"]>;
```

Add to `fakeClients()`'s `transaction` object:

```ts
      createTransactionFromOffer: jest.fn(async () => new transaction.OpenedTransaction({ transaction: sampleTransaction(), created: true })),
      transactionsForOffers: jest.fn(async () => ({})),
```

and, after `backoffice: {...},`:

```ts
    property: {
      registerProperty: jest.fn(async () => sampleListing({ status: property.ListingStatus.DRAFT, offerCount: 0, offers: [], publishedAt: null })),
      listListings: jest.fn(
        async () => new property.ListingPage({ items: [sampleListing({ offers: [] })], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      getListing: jest.fn(async () => sampleListing()),
      publishListing: jest.fn(async () => sampleListing()),
      recordOffer: jest.fn(async () => sampleListing()),
      acceptOffer: jest.fn(async () => sampleListing({ status: property.ListingStatus.UNDER_CONTRACT })),
      rejectOffer: jest.fn(async () => sampleListing()),
      listAcceptedOffers: jest.fn(
        async () => new property.OfferPage({ items: [sampleOfferWithListing()], page: new common.PageInfo({ page: 1, pageSize: 100, total: 1 }) }),
      ),
      getOffer: jest.fn(async () => sampleOfferWithListing()),
    },
```

- [ ] **Step 3: Write the failing route tests**

Create `platform/gateway/src/listings.test.ts`:

```ts
import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common, property } from "@brokerflow/contracts";
import { int64, toMoney } from "./mappers/listings.js";
import { authFor, makeApp, registerBody } from "./test-helpers.js";

describe("money", () => {
  test("dollars cross REST, cents cross Thrift", () => {
    expect(int64(51_200_000)).toBe(51_200_000);
    expect(int64({ toNumber: () => 42 })).toBe(42);
    expect(int64(7n)).toBe(7);
    expect(toMoney(512000)).toMatchObject({ amountMinor: 51_200_000, currency: "USD" });
  });
});

describe("listings", () => {
  test("GET /listings maps the filter, the scope and the listings in dollars", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/listings?status=under_contract&q=harbour").set(await authFor("agent"));
    expect(res.status).toBe(200);
    const [rc, filter] = clients.property.listListings.mock.calls[0]!;
    expect(rc).toMatchObject({ role: "agent", scope: "own", email: "agent@brokerflow.example" });
    expect(filter).toMatchObject({ status: property.ListingStatus.UNDER_CONTRACT, query: "harbour" });
    expect(res.body.items[0]).toEqual({
      id: "l-1",
      property: { id: "p-1", address: "12 Harbour St", city: "Austin", state: "TX", postalCode: "78701", type: "single_family", bedrooms: 3, bathrooms: 2.5 },
      agent: { agentId: "a-1", name: "Riley Agent", email: "agent@brokerflow.example", office: "Downtown" },
      seller: { name: "Sam Seller" },
      listPrice: 512000,
      status: "active",
      offerCount: 1,
      createdAt: "2027-01-05T09:00:00Z",
      publishedAt: "2027-01-05T10:00:00Z",
      offers: [],
    });
  });

  test("POST /listings converts dollars to cents; 201 with the draft", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app).post("/api/v3/listings").set(await authFor("agent")).send(registerBody());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "draft", offerCount: 0, offers: [] });
    const [, req] = clients.property.registerProperty.mock.calls[0]!;
    expect(req).toMatchObject({ address: "12 Harbour St", type: property.PropertyType.SINGLE_FAMILY, bedrooms: 3, agentEmail: "agent@brokerflow.example" });
    expect(req.listPrice).toMatchObject({ amountMinor: 51_200_000, currency: "USD" });
    expect(req.seller).toMatchObject({ name: "Sam Seller" });
    expect(audits()).toEqual([]);
  });

  test("an agent lists only as themselves", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/listings")
      .set(await authFor("agent"))
      .send({ ...registerBody(), agentEmail: "casey@brokerflow.example" });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "agentEmail", message: "You can only list your own properties." }]);
    expect(clients.property.registerProperty).not.toHaveBeenCalled();
    expect(audits()).toEqual([expect.objectContaining({ action: "listing.register", outcome: "failure", details: { status: "400" } })]);

    const staff = await request(app)
      .post("/api/v3/listings")
      .set(await authFor("office_manager"))
      .send({ ...registerBody(), agentEmail: "casey@brokerflow.example" });
    expect(staff.status).toBe(201);
  });

  test("GET /listings/:id carries the offers", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/listings/l-1").set(await authFor("coordinator"));
    expect(res.status).toBe(200);
    expect(clients.property.getListing.mock.calls[0]![1]).toBe("l-1");
    expect(res.body.offers).toEqual([
      { id: "o-1", listingId: "l-1", buyer: { name: "Alex Buyer", email: "alex@example.com" }, amount: 500000, status: "received", receivedAt: "2027-01-05T11:00:00Z" },
    ]);
  });

  test("a refused publish answers 409 with the reason and is recorded", async () => {
    const { app, clients, audits } = makeApp();
    clients.property.publishListing.mockRejectedValueOnce(new common.Conflict({ message: "Riley Agent's license is not verified." }));
    const res = await request(app).post("/api/v3/listings/l-1/publish").set(await authFor("agent")).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("Riley Agent's license is not verified.");
    expect(audits()).toEqual([
      expect.objectContaining({ action: "listing.publish", outcome: "failure", resourceType: "listing", resourceId: "l-1", details: { status: "409" } }),
    ]);
  });

  test("publishing while backoffice-go is down answers 503 naming it", async () => {
    const { app, clients } = makeApp();
    clients.property.publishListing.mockRejectedValueOnce(new common.Unavailable({ message: "backoffice-go did not answer", dependency: "backoffice-go" }));
    const res = await request(app).post("/api/v3/listings/l-1/publish").set(await authFor("office_manager")).send({});
    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({ code: "service_unavailable", message: "Can't reach backoffice-go right now. Try again." });
  });

  test("POST /listings/:id/offers records an offer in cents", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/listings/l-1/offers")
      .set(await authFor("agent"))
      .send({ buyerName: "Alex Buyer", buyerEmail: "", amount: 500000 });
    expect(res.status).toBe(200);
    const [, req] = clients.property.recordOffer.mock.calls[0]!;
    expect(req).toMatchObject({ listingId: "l-1", buyer: { name: "Alex Buyer", email: null } });
    expect(req.amount).toMatchObject({ amountMinor: 50_000_000, currency: "USD" });
  });

  test("an offer on another agent's listing is not found", async () => {
    const { app, clients } = makeApp();
    clients.property.recordOffer.mockRejectedValueOnce(new common.NotFound({ message: "listing not found" }));
    const res = await request(app).post("/api/v3/listings/l-9/offers").set(await authFor("agent")).send({ buyerName: "Alex", amount: 1 });
    expect(res.status).toBe(404);
  });
});
```

Create `platform/gateway/src/offers.test.ts`:

```ts
import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common, property, transaction } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { authFor, makeApp, sampleOfferWithListing, sampleTransaction } from "./test-helpers.js";

describe("deciding offers", () => {
  test("accepting answers the listing under contract", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).post("/api/v3/offers/o-1/accept").set(await authFor("agent")).send({});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("under_contract");
    expect(clients.property.acceptOffer.mock.calls[0]![0]).toMatchObject({ scope: "own" });
    expect(clients.property.acceptOffer.mock.calls[0]![1]).toBe("o-1");
  });

  test("rejecting without a reason sends 'Rejected'", async () => {
    const { app, clients } = makeApp();
    expect((await request(app).post("/api/v3/offers/o-1/reject").set(await authFor("agent")).send({})).status).toBe(200);
    expect((await request(app).post("/api/v3/offers/o-1/reject").set(await authFor("agent")).send({ reason: " Too low " })).status).toBe(200);
    expect(clients.property.rejectOffer.mock.calls.map((call) => call.slice(1))).toEqual([
      ["o-1", "Rejected"],
      ["o-1", "Too low"],
    ]);
  });

  test("a decided offer answers 409, recorded against the offer", async () => {
    const { app, clients, audits } = makeApp();
    clients.property.acceptOffer.mockRejectedValueOnce(new common.Conflict({ message: "This listing is not active." }));
    const res = await request(app).post("/api/v3/offers/o-2/accept").set(await authFor("agent")).send({});
    expect(res.status).toBe(409);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "offer.accept", outcome: "failure", resourceType: "offer", resourceId: "o-2", details: { status: "409" } }),
    ]);
  });
});

describe("ready to open", () => {
  test("lists accepted offers that have no transaction yet", async () => {
    const { app, clients } = makeApp();
    clients.property.listAcceptedOffers.mockResolvedValueOnce(
      new property.OfferPage({
        items: [sampleOfferWithListing({ id: "o-1" }), sampleOfferWithListing({ id: "o-2" })],
        page: new common.PageInfo({ page: 1, pageSize: 100, total: 2 }),
      }),
    );
    clients.transaction.transactionsForOffers.mockResolvedValueOnce({ "o-1": "t-1" });
    const res = await request(app).get("/api/v3/offers/ready-to-open").set(await authFor("coordinator"));
    expect(res.status).toBe(200);
    expect(clients.property.listAcceptedOffers.mock.calls[0]![1]).toMatchObject({ page: 1, pageSize: 100 });
    expect(clients.transaction.transactionsForOffers.mock.calls[0]![1]).toEqual(["o-1", "o-2"]);
    expect(res.body.items.map((i: { offer: { id: string } }) => i.offer.id)).toEqual(["o-2"]);
    expect(res.body.items[0]).toMatchObject({
      offer: { status: "accepted", amount: 500000, decidedAt: "2027-01-05T15:00:00Z" },
      listing: { status: "under_contract", property: { address: "12 Harbour St" }, offers: [] },
    });
  });

  test("with no accepted offers, transaction-go is not asked", async () => {
    const { app, clients } = makeApp();
    clients.property.listAcceptedOffers.mockResolvedValueOnce(
      new property.OfferPage({ items: [], page: new common.PageInfo({ page: 1, pageSize: 100, total: 0 }) }),
    );
    const res = await request(app).get("/api/v3/offers/ready-to-open").set(await authFor("coordinator"));
    expect(res.body).toEqual({ items: [] });
    expect(clients.transaction.transactionsForOffers).not.toHaveBeenCalled();
  });

  test("either service down → 503", async () => {
    const { app, clients } = makeApp();
    clients.transaction.transactionsForOffers.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    expect((await request(app).get("/api/v3/offers/ready-to-open").set(await authFor("coordinator"))).status).toBe(503);
  });

  test("GET /offers/:id reads one offer with its listing", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/offers/o-1").set(await authFor("coordinator"));
    expect(res.status).toBe(200);
    expect(clients.property.getOffer.mock.calls[0]![1]).toBe("o-1");
    expect(res.body.listing.agent.office).toBe("Downtown");
  });
});

describe("opening a transaction from an offer", () => {
  test("201 when it is created, with the idempotency key", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions/from-offer")
      .set(await authFor("coordinator"))
      .set("Idempotency-Key", "open-o-1")
      .send({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: "t-1", status: "active" });
    const [rc, req] = clients.transaction.createTransactionFromOffer.mock.calls[0]!;
    expect(rc).toMatchObject({ requestId: "open-o-1", scope: "all" });
    expect(req).toMatchObject({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(audits()).toEqual([]);
  });

  test("200 with the same transaction when the offer was already open", async () => {
    const { app, clients } = makeApp();
    clients.transaction.createTransactionFromOffer.mockResolvedValueOnce(
      new transaction.OpenedTransaction({ transaction: sampleTransaction(), created: false }),
    );
    const res = await request(app).post("/api/v3/transactions/from-offer").set(await authFor("coordinator")).send({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("t-1");
  });

  test("a bad body → 400; a refusal is recorded with the offer", async () => {
    const { app, clients, audits } = makeApp();
    const bad = await request(app).post("/api/v3/transactions/from-offer").set(await authFor("coordinator")).send({ offerId: "o-1", closingDate: "soon" });
    expect(bad.status).toBe(400);
    clients.transaction.createTransactionFromOffer.mockRejectedValueOnce(new common.Unavailable({ message: "property-go did not answer", dependency: "property-go" }));
    const down = await request(app).post("/api/v3/transactions/from-offer").set(await authFor("coordinator")).send({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(down.status).toBe(503);
    expect(down.body.error.message).toBe("Can't reach property-go right now. Try again.");
    expect(audits()).toEqual([
      expect.objectContaining({ action: "transaction.create", outcome: "failure", details: { offerId: "o-1", status: "400" } }),
      expect.objectContaining({ action: "transaction.create", outcome: "failure", details: { offerId: "o-1", status: "503" } }),
    ]);
  });
});
```

In `platform/gateway/src/permissions.test.ts`, import `registerBody` from `./test-helpers.js` and add to `ROUTES`:

```ts
  { method: "get", path: "/api/v3/listings", permission: "listing:read" },
  { method: "post", path: "/api/v3/listings", permission: "listing:write", body: registerBody },
  { method: "get", path: "/api/v3/listings/l-1", permission: "listing:read" },
  { method: "post", path: "/api/v3/listings/l-1/publish", permission: "listing:write", body: () => ({}) },
  { method: "post", path: "/api/v3/listings/l-1/offers", permission: "listing:write", body: () => ({ buyerName: "Alex Buyer", amount: 500000 }) },
  { method: "post", path: "/api/v3/offers/o-1/accept", permission: "listing:write", body: () => ({}) },
  { method: "post", path: "/api/v3/offers/o-1/reject", permission: "listing:write", body: () => ({}) },
  { method: "get", path: "/api/v3/offers/ready-to-open", permission: "transaction:create" },
  { method: "get", path: "/api/v3/offers/o-1", permission: "transaction:create" },
  { method: "post", path: "/api/v3/transactions/from-offer", permission: "transaction:create", body: () => ({ offerId: "o-1", closingDate: "2027-02-15" }) },
```

Run: `npm test -w @brokerflow/gateway -- src/listings.test.ts src/offers.test.ts src/permissions.test.ts`
Expected: FAIL: `Cannot find module './mappers/listings.js'`.

- [ ] **Step 4: Write the listing mappers**

Create `platform/gateway/src/mappers/listings.ts`:

```ts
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
```

- [ ] **Step 5: Write the listing routes**

Create `platform/gateway/src/routes/listings.ts`:

```ts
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
```

- [ ] **Step 6: Write the offer routes**

Create `platform/gateway/src/routes/offers.ts`:

```ts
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
```

In `platform/gateway/src/app.ts`, import `listingRoutes` and `offerRoutes`, and mount them on `api`: `offerRoutes(clients, audit)` before `transactionRoutes(clients, audit)`, and `listingRoutes(clients, audit)` after `agentRoutes(clients, audit)`. The list becomes:

```ts
  const routers = [
    meRoutes(),
    offerRoutes(clients, audit),
    transactionRoutes(clients, audit),
    agentRoutes(clients, audit),
    listingRoutes(clients, audit),
    auditRoutes(clients, users, audit),
    systemRoutes(clients, config.version, audit),
  ];
  for (const router of routers) {
    api.use(router.routes(), router.allowedMethods());
  }
```

- [ ] **Step 7: Run the tests and lint**

Run: `npm test -w @brokerflow/gateway && npm run lint -w @brokerflow/gateway`
Expected: PASS. The permission matrix covers all seven roles on the ten new routes; coverage holds.

- [ ] **Step 8: Commit**

```bash
git add platform/gateway/src
git commit -m "feat(gateway): listings, offers, Ready to open and opening a transaction from an offer

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: web-hydra — shared pieces, the Agents list and onboarding

**Files:**
- Create: `apps/web-hydra/src/useLoad.ts`
- Create: `apps/web-hydra/src/components/form.tsx`, `StatusChip.tsx`, `Pager.tsx`, `ListFilters.tsx`
- Create: `apps/web-hydra/src/pages/AgentsPage.tsx`, `AgentsPage.test.tsx`, `OnboardAgentPage.tsx`, `OnboardAgentPage.test.tsx`
- Modify: `apps/web-hydra/src/api.ts`, `format.ts`, `test-utils.tsx`, `App.tsx`
- Modify: `apps/web-hydra/src/components/icons.tsx`, `Layout.tsx`, `Layout.test.tsx`
- Modify: `apps/web-hydra/src/pages/NewTransactionPage.tsx` (imports the form helpers), `TransactionsPage.test.tsx` (one assertion)

**Interfaces:**
- Consumes: the schemas from Task 9 and the REST routes from Tasks 10–11, through the BFF's `/bff/api/*` pass-through.
- Produces:
  - **`useLoad(key, load)`** returns `{ data?, error?: unknown, loading, reload(), replace(data) }`.
  - **`components/form.tsx`:** `fieldId`, `flattenErrors`, `Field`, `ErrorSummary` and `applyServerErrors`.
  - **`StatusChip({ status })`**, **`Pager({ page, loading, onPage })`**, and **`ListFilters({ name, statuses, params, onApply })`** with `listQuery(params)`.
  - **Icons:** `ClockIcon`, `UserIcon`, `HomeIcon`, `PencilIcon` and `DotIcon`.
  - **`format.ts`:** `AGENT_STATUSES`, `LICENSE_STATUSES`, `LISTING_STATUSES`, `OFFER_STATUSES`, `PROPERTY_TYPES`, `formatDollars`, `addressLine` and `personName`.
  - **`api.ts` calls:**
    - Agents: `offices`, `listAgents`, `onboardAgent`, `agent`, `myAgent`, `verifyLicense`, `rejectLicense` and `updateLicense`.
    - Listings and offers: `listListings`, `registerProperty`, `listing`, `publishListing`, `recordOffer`, `acceptOffer`, `rejectOffer`, `readyToOpen`, `offer` and `openTransaction`.
  - **`test-utils.tsx`:** `officeManager`, `broker`, `sampleAgent`, `sampleListing` and `sampleOffer`. `mockFetch` answers `GET /bff/api/offers/ready-to-open` with no items unless a test says otherwise.
  - **Routes:** `/agents` and `/agents/new`.

- [ ] **Step 1: Add the API calls and types**

In `apps/web-hydra/src/api.ts`, add to the `@brokerflow/api-contracts` type import and to the `export type { ... }` list:

```ts
  Agent,
  AgentPage,
  CreateFromOfferRequest,
  LicenseInput,
  Listing,
  ListingPage,
  Offer,
  OfferWithListing,
  OfficeList,
  OnboardAgentRequest,
  ReadyToOpen,
  RecordOfferRequest,
  RegisterPropertyRequest,
```

Add after `TransactionQuery`:

```ts
/** A list page's query: search text, status, page. */
export interface ListQuery {
  q?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

function listParams({ q, status, page = 1, pageSize = 20 }: ListQuery): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  return params.toString();
}

const enc = encodeURIComponent;
```

Add to the `api` object:

```ts
  offices: () => request<OfficeList>("/bff/api/offices"),
  listAgents: (query: ListQuery) => request<AgentPage>(`/bff/api/agents?${listParams(query)}`),
  onboardAgent: (body: OnboardAgentRequest) => request<Agent>("/bff/api/agents", { method: "POST", body }),
  agent: (id: string) => request<Agent>(`/bff/api/agents/${enc(id)}`),
  /** The signed-in agent's own record; 404 when they have not been onboarded. */
  myAgent: () => request<Agent>("/bff/api/agents/me"),
  verifyLicense: (id: string) => request<Agent>(`/bff/api/agents/${enc(id)}/license/verify`, { method: "POST", body: {} }),
  rejectLicense: (id: string, reason: string) =>
    request<Agent>(`/bff/api/agents/${enc(id)}/license/reject`, { method: "POST", body: { reason } }),
  updateLicense: (id: string, license: LicenseInput) => request<Agent>(`/bff/api/agents/${enc(id)}/license`, { method: "PUT", body: license }),
  listListings: (query: ListQuery) => request<ListingPage>(`/bff/api/listings?${listParams(query)}`),
  registerProperty: (body: RegisterPropertyRequest) => request<Listing>("/bff/api/listings", { method: "POST", body }),
  listing: (id: string) => request<Listing>(`/bff/api/listings/${enc(id)}`),
  publishListing: (id: string) => request<Listing>(`/bff/api/listings/${enc(id)}/publish`, { method: "POST", body: {} }),
  recordOffer: (listingId: string, body: RecordOfferRequest) =>
    request<Listing>(`/bff/api/listings/${enc(listingId)}/offers`, { method: "POST", body }),
  acceptOffer: (id: string) => request<Listing>(`/bff/api/offers/${enc(id)}/accept`, { method: "POST", body: {} }),
  rejectOffer: (id: string, reason?: string) =>
    request<Listing>(`/bff/api/offers/${enc(id)}/reject`, { method: "POST", body: reason ? { reason } : {} }),
  readyToOpen: () => request<ReadyToOpen>("/bff/api/offers/ready-to-open"),
  offer: (id: string) => request<OfferWithListing>(`/bff/api/offers/${enc(id)}`),
  openTransaction: (body: CreateFromOfferRequest, idempotencyKey: string) =>
    request<Transaction>("/bff/api/transactions/from-offer", { method: "POST", body, idempotencyKey }),
```

- [ ] **Step 2: Add the labels and formats**

Append to `apps/web-hydra/src/format.ts`:

```ts
export const AGENT_STATUSES: Record<string, string> = { onboarding: "Onboarding", active: "Active" };
export const LICENSE_STATUSES: Record<string, string> = { pending: "Pending", verified: "Verified", rejected: "Rejected" };
export const LISTING_STATUSES: Record<string, string> = { draft: "Draft", active: "Active", under_contract: "Under contract" };
export const OFFER_STATUSES: Record<string, string> = { received: "Received", accepted: "Accepted", rejected: "Rejected" };
export const PROPERTY_TYPES: Record<string, string> = {
  single_family: "Single family",
  condo: "Condo",
  townhouse: "Townhouse",
  multi_family: "Multi-family",
  land: "Land",
};

const DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** 512000 -> "$512,000". */
export function formatDollars(amount: number): string {
  return DOLLARS.format(amount);
}

/** "12 Harbour St, Austin, TX 78701". */
export function addressLine(p: { address: string; city: string; state: string; postalCode: string }): string {
  return `${p.address}, ${p.city}, ${p.state} ${p.postalCode}`;
}

/** A demo user's name from their id ("u-broker" -> "Taylor Broker"), or the id when unknown. */
export function personName(id: string | undefined): string {
  if (!id) return "";
  return DEMO_DIRECTORY.find((u) => `u-${u.username}` === id)?.name ?? id;
}
```

and add at the top of the file:

```ts
import { DEMO_DIRECTORY } from "@brokerflow/api-contracts";
```

- [ ] **Step 3: Add the icons**

Append to `apps/web-hydra/src/components/icons.tsx`:

```tsx
export const ClockIcon = ({ size }: SizedIcon) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Icon>
);

export const PencilIcon = ({ size }: SizedIcon) => (
  <Icon size={size}>
    <path d="M4 20h4L19 9l-4-4L4 16z" />
  </Icon>
);

export const DotIcon = ({ size }: SizedIcon) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="4" fill="currentColor" />
  </Icon>
);

export const UserIcon = () => (
  <Icon>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
  </Icon>
);

export const HomeIcon = () => (
  <Icon>
    <path d="M3 11 12 4l9 7" />
    <path d="M5 10v10h14V10" />
    <path d="M10 20v-6h4v6" />
  </Icon>
);
```

- [ ] **Step 4: Write the shared components and the loader**

Create `apps/web-hydra/src/useLoad.ts`:

```ts
import { useCallback, useEffect, useRef, useState } from "react";

interface LoadState<T> {
  data?: T;
  error?: unknown;
  loading: boolean;
}

/**
 * Loads data for a key (a URL query or an id). It loads again when the key changes or on reload(),
 * and ignores answers that arrive after the key has changed. replace() shows data a change returned.
 */
export function useLoad<T>(key: string, load: () => Promise<T>) {
  const loader = useRef(load);
  const [state, setState] = useState<LoadState<T>>({ loading: true });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    loader.current = load;
  });

  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, loading: true, error: undefined }));
    loader.current().then(
      (data) => !cancelled && setState({ data, loading: false }),
      (error: unknown) => !cancelled && setState((current) => ({ ...current, error, loading: false })),
    );
    return () => {
      cancelled = true;
    };
  }, [key, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const replace = useCallback((data: T) => setState({ data, loading: false }), []);
  return { ...state, reload, replace };
}
```

Create `apps/web-hydra/src/components/form.tsx`:

```tsx
import { useEffect, useRef, type ReactNode } from "react";
import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { ApiError, errorMessage, type FieldError } from "../api";
import { errorTextClass, hintClass, inputClass, labelClass, noticeClass } from "./ui";

/** "license.state" -> "f-license-state" */
export function fieldId(field: string): string {
  return `f-${field.replaceAll(".", "-")}`;
}

/** React Hook Form's nested errors as a flat list, in form order. */
export function flattenErrors(node: unknown, path = "", out: FieldError[] = []): FieldError[] {
  if (!node || typeof node !== "object") return out;
  const entry = node as Record<string, unknown>;
  if (path && typeof entry.message === "string" && entry.message) out.push({ field: path, message: entry.message });
  for (const [key, child] of Object.entries(entry)) {
    if (key === "message" || key === "type" || key === "types" || key === "ref") continue;
    flattenErrors(child, key === "root" ? path : path ? `${path}.${key}` : key, out);
  }
  return out;
}

/** What a form control needs: its id, the invalid state and the ids of its hint and error. */
export interface ControlProps {
  id: string;
  className: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

interface FieldProps {
  field: string;
  label: string;
  error?: string;
  hint?: string;
  className?: string;
  children: (control: ControlProps) => ReactNode;
}

/** A labelled control with its hint and its error, wired for screen readers. */
export function Field({ field, label, error, hint, className, children }: FieldProps) {
  const id = fieldId(field);
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const control: ControlProps = {
    id,
    className: inputClass(!!error),
    "aria-invalid": error ? true : undefined,
    "aria-describedby": [hintId, errorId].filter(Boolean).join(" ") || undefined,
  };
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children(control)}
      {hint && (
        <p id={hintId} className={hintClass}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={errorTextClass}>
          {error}
        </p>
      )}
    </div>
  );
}

interface ErrorSummaryProps {
  problems: FieldError[];
  formError?: string;
  /** Field -> label, for the links. */
  labels: Record<string, string>;
  /** Completes "Fix 2 problems to …". */
  action: string;
  /** Takes focus each time this grows (a submit found problems). */
  focusKey: number;
}

/** The summary above a form: the form's own error and a link to each field's problem. */
export function ErrorSummary({ problems, formError, labels, action, focusKey }: ErrorSummaryProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusKey > 0) ref.current?.focus();
  }, [focusKey]);
  if (problems.length === 0 && !formError) return null;
  return (
    <div role="alert" tabIndex={-1} ref={ref} className={`${noticeClass("danger")} mb-5 focus:outline-none`}>
      {formError && <p className={problems.length > 0 ? "mb-2" : ""}>{formError}</p>}
      {problems.length > 0 && (
        <>
          <p className="font-semibold">
            Fix {problems.length} {problems.length === 1 ? "problem" : "problems"} to {action}
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {problems.map((p) => (
              <li key={`${p.field}:${p.message}`}>
                <a href={`#${fieldId(p.field)}`} className="text-danger-700 underline">
                  {labels[p.field] ?? p.field}: {p.message}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * Puts the server's field errors on the fields this form shows. Returns the message to show for the whole
 * form when the server named no field, or a field the form does not have.
 */
export function applyServerErrors<T extends FieldValues>(err: unknown, fields: readonly string[], setError: UseFormSetError<T>): string | undefined {
  const reported = err instanceof ApiError ? err.fields : [];
  const known = reported.filter((f) => fields.includes(f.field));
  for (const f of known) setError(f.field as Path<T>, { type: "server", message: f.message });
  return known.length === 0 || known.length < reported.length ? errorMessage(err) : undefined;
}
```

In `apps/web-hydra/src/pages/NewTransactionPage.tsx`, delete the local `fieldId` and `flattenErrors` functions and add:

```ts
import { fieldId, flattenErrors } from "../components/form";
```

Create `apps/web-hydra/src/components/StatusChip.tsx`:

```tsx
import type { ReactNode } from "react";
import { BlockIcon, CheckIcon, ClockIcon, DotIcon, PencilIcon } from "./icons";
import { Chip } from "./ui";

const STATUSES: Record<string, { label: string; kind: string; icon: ReactNode }> = {
  onboarding: { label: "Onboarding", kind: "degraded", icon: <ClockIcon size={14} /> },
  pending: { label: "Pending", kind: "degraded", icon: <ClockIcon size={14} /> },
  received: { label: "Received", kind: "degraded", icon: <ClockIcon size={14} /> },
  draft: { label: "Draft", kind: "cancelled", icon: <PencilIcon size={14} /> },
  active: { label: "Active", kind: "active", icon: <DotIcon size={14} /> },
  verified: { label: "Verified", kind: "ok", icon: <CheckIcon size={14} /> },
  accepted: { label: "Accepted", kind: "ok", icon: <CheckIcon size={14} /> },
  under_contract: { label: "Under contract", kind: "ok", icon: <CheckIcon size={14} /> },
  rejected: { label: "Rejected", kind: "down", icon: <BlockIcon size={14} /> },
};

/** An agent, license, listing or offer status as an icon and a word, never colour alone. */
export function StatusChip({ status }: { status: string }) {
  const known = STATUSES[status];
  return (
    <Chip kind={known?.kind ?? "cancelled"}>
      <span className="inline-flex items-center gap-1">
        {known?.icon}
        {known?.label ?? status}
      </span>
    </Chip>
  );
}
```

Create `apps/web-hydra/src/components/Pager.tsx`:

```tsx
import type { PageInfo } from "@brokerflow/api-contracts";
import { Button } from "./ui";

/** "Page 2 of 5" with Previous and Next, under a table. */
export function Pager({ page, loading, onPage }: { page: PageInfo; loading: boolean; onPage: (page: number) => void }) {
  const totalPages = Math.max(1, Math.ceil(page.total / Math.max(1, page.pageSize)));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
      <span className="text-muted">{`Page ${page.page} of ${totalPages}`}</span>
      <div className="flex gap-2">
        <Button size="sm" disabled={page.page <= 1 || loading} onClick={() => onPage(page.page - 1)} aria-label="Previous page">
          Previous
        </Button>
        <Button size="sm" disabled={page.page >= totalPages || loading} onClick={() => onPage(page.page + 1)} aria-label="Next page">
          Next
        </Button>
      </div>
    </div>
  );
}
```

Create `apps/web-hydra/src/components/ListFilters.tsx`:

```tsx
import { useState, type FormEvent } from "react";
import type { ListQuery } from "../api";
import { Button, inputClass, labelClass } from "./ui";

/** The list query a page keeps in its URL. */
export function listQuery(params: URLSearchParams): ListQuery {
  return { q: params.get("q") ?? undefined, status: params.get("status") ?? undefined, page: Number(params.get("page")) || 1 };
}

interface ListFiltersProps {
  /** "agents" or "listings": names the form and its fields. */
  name: string;
  statuses: Record<string, string>;
  params: URLSearchParams;
  onApply: (next: URLSearchParams) => void;
}

/** Search and status filters. Key it by the URL, so going back and forward shows the filters in use. */
export function ListFilters({ name, statuses, params, onApply }: ListFiltersProps) {
  const [q, setQ] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams();
    if (q.trim()) next.set("q", q.trim());
    if (status) next.set("status", status);
    onApply(next);
  };
  return (
    <form role="search" aria-label={`Filter ${name}`} onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-64">
        <label htmlFor={`${name}-q`} className={labelClass}>
          Search
        </label>
        <input id={`${name}-q`} type="search" className={inputClass()} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="w-44">
        <label htmlFor={`${name}-status`} className={labelClass}>
          Status
        </label>
        <select id={`${name}-status`} className={inputClass()} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(statuses).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit">Apply</Button>
    </form>
  );
}
```

- [ ] **Step 5: Extend the test helpers**

In `apps/web-hydra/src/test-utils.tsx`:

Add `Agent`, `Listing` and `Offer` to the `./api` type import.

In `mockFetch`, look handlers up in the test's routes merged over a default for the Ready to open card:

```ts
/** Routes most pages trigger without a test asking about them. */
const DEFAULT_ROUTES: Record<string, Handler> = {
  "GET /bff/api/offers/ready-to-open": { body: { items: [] } },
};
```

and in `mockFetch`, replace `const handler = routes[key];` with:

```ts
    const handler = routes[key] ?? DEFAULT_ROUTES[key];
```

Replace `PERMISSIONS` with:

```ts
// Mirrors platform/security/src/permissions.json for the roles the tests use.
const PERMISSIONS: Record<string, Permissions> = {
  coordinator: { "transaction:read": "all", "transaction:create": "all", "milestone:complete": "all", "listing:read": "all" },
  compliance: { "transaction:read": "all", "audit:read": "all" },
  finance: { "transaction:read": "all" },
  office_manager: {
    "transaction:read": "all",
    "system:health": "all",
    "agent:read": "all",
    "agent:onboard": "all",
    "listing:read": "all",
    "listing:write": "all",
  },
  managing_broker: {
    "transaction:read": "all",
    "system:health": "all",
    "audit:read": "all",
    "agent:read": "all",
    "license:verify": "all",
    "listing:read": "all",
    "listing:write": "all",
  },
  agent: { "transaction:read": "own", "transaction:create": "own", "listing:read": "own", "listing:write": "own" },
  admin: { "transaction:read": "all", "system:health": "all", "audit:read": "all", "agent:read": "all", "listing:read": "all" },
};
```

Add after `compliance`:

```ts
export const officeManager = person("office", "Jordan Office", "office_manager");
export const broker = person("broker", "Taylor Broker", "managing_broker");

export function sampleAgent(over: Partial<Agent> = {}): Agent {
  return {
    id: "a-1",
    name: "Riley Agent",
    email: "agent@brokerflow.example",
    office: { id: "o-1", name: "Downtown", region: "Central" },
    status: "onboarding",
    license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30", status: "pending" },
    createdAt: "2027-01-05T09:00:00Z",
    mayList: false,
    ...over,
  };
}

export function sampleOffer(over: Partial<Offer> = {}): Offer {
  return {
    id: "o-1",
    listingId: "l-1",
    buyer: { name: "Alex Buyer", email: "alex@example.com" },
    amount: 500000,
    status: "received",
    receivedAt: "2027-01-05T11:00:00Z",
    ...over,
  };
}

export function sampleListing(over: Partial<Listing> = {}): Listing {
  return {
    id: "l-1",
    property: { id: "p-1", address: "12 Harbour St", city: "Austin", state: "TX", postalCode: "78701", type: "single_family", bedrooms: 3, bathrooms: 2.5 },
    agent: { agentId: "a-1", name: "Riley Agent", email: "agent@brokerflow.example", office: "Downtown" },
    seller: { name: "Sam Seller", email: "sam@example.com" },
    listPrice: 512000,
    status: "draft",
    offerCount: 0,
    createdAt: "2027-01-05T09:00:00Z",
    offers: [],
    ...over,
  };
}
```

In `apps/web-hydra/src/pages/TransactionsPage.test.tsx`, the Ready to open card now loads too (Task 16), and React runs a child's effect first. In "keeps the filters and page in the URL", read the transaction calls by URL. After `const fetch = mockFetch({...});` add:

```ts
    const listCalls = () => fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/bff/api/transactions"));
```

and replace `String(fetch.mock.calls[0]![0])` with `listCalls()[0]`, and each `String(fetch.mock.calls.at(-1)![0])` with `listCalls().at(-1)`.

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS: a refactor so far.

- [ ] **Step 6: Write the failing page tests**

Create `apps/web-hydra/src/pages/AgentsPage.test.tsx`:

```tsx
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { broker, mockFetch, officeManager, renderAt, sampleAgent, signIn } from "../test-utils";
import { AgentsPage } from "./AgentsPage";

const page = (items = [sampleAgent()], extra = {}) => ({ body: { items, page: { page: 1, pageSize: 20, total: items.length, ...extra } } });

function renderPage(user: User = officeManager, path = "/agents") {
  signIn(user);
  return renderAt(<AgentsPage />, path);
}

describe("AgentsPage", () => {
  it("lists agents with their office, license and both statuses as words", async () => {
    mockFetch({ "GET /bff/api/agents": page([sampleAgent(), sampleAgent({ id: "a-2", name: "Casey Lister", status: "active", license: { ...sampleAgent().license, status: "verified" } })]) });
    renderPage();
    const riley = await screen.findByRole("link", { name: "Riley Agent" });
    expect(riley).toHaveAttribute("href", "/agents/a-1");
    const row = riley.closest("tr")!;
    expect(within(row).getByText("Downtown")).toBeInTheDocument();
    expect(within(row).getByText("TX TX-0612345")).toBeInTheDocument();
    expect(within(row).getByText("Expires Jun 30, 2028")).toBeInTheDocument();
    expect(within(row).getByText("Onboarding")).toBeInTheDocument();
    expect(within(row).getByText("Pending")).toBeInTheDocument();
    const casey = screen.getByRole("link", { name: "Casey Lister" }).closest("tr")!;
    expect(within(casey).getByText("Active")).toBeInTheDocument();
    expect(within(casey).getByText("Verified")).toBeInTheDocument();
  });

  it("offers onboarding only to roles that may onboard", async () => {
    mockFetch({ "GET /bff/api/agents": page() });
    renderPage(officeManager);
    expect(await screen.findByRole("link", { name: "Onboard agent" })).toHaveAttribute("href", "/agents/new");
  });

  it("brokers read the list without the onboard button", async () => {
    mockFetch({ "GET /bff/api/agents": page() });
    renderPage(broker);
    await screen.findByRole("link", { name: "Riley Agent" });
    expect(screen.queryByRole("link", { name: "Onboard agent" })).not.toBeInTheDocument();
  });

  it("keeps the search and status in the URL and pages on the server", async () => {
    const fetch = mockFetch({
      "GET /bff/api/agents": ({ url }) => page([sampleAgent()], { page: url.includes("page=2") ? 2 : 1, total: 30 }),
    });
    renderPage(officeManager, "/agents?q=riley");
    expect(await screen.findByLabelText("Search")).toHaveValue("riley");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "active");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Page 1 of 2");
    expect(String(fetch.mock.calls.at(-1)![0])).toBe("/bff/api/agents?q=riley&status=active&page=1&pageSize=20");
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
  });

  it("says so when there are no agents", async () => {
    mockFetch({ "GET /bff/api/agents": page([]) });
    renderPage();
    expect(await screen.findByText("No agents yet.")).toBeInTheDocument();
  });

  it("shows a failure as an alert", async () => {
    mockFetch({ "GET /bff/api/agents": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load agents: A backing service is unavailable");
  });
});
```

Create `apps/web-hydra/src/pages/OnboardAgentPage.test.tsx`:

```tsx
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { mockFetch, officeManager, renderAt, sampleAgent, signIn } from "../test-utils";
import { OnboardAgentPage } from "./OnboardAgentPage";

const offices = { body: { items: [{ id: "o-1", name: "Downtown", region: "Central" }, { id: "o-2", name: "Uptown", region: "North" }] } };

function renderPage() {
  signIn(officeManager);
  return renderAt(
    <Routes>
      <Route path="/agents/new" element={<OnboardAgentPage />} />
      <Route path="/agents/:id" element={<p>agent page</p>} />
    </Routes>,
    "/agents/new",
  );
}

async function fill() {
  await userEvent.type(screen.getByLabelText("Name"), "Riley Agent");
  await userEvent.type(screen.getByLabelText("Email"), "agent@brokerflow.example");
  await screen.findByRole("option", { name: "Downtown (Central)" });
  await userEvent.selectOptions(screen.getByLabelText("Office"), "o-1");
  await userEvent.type(screen.getByLabelText("License state"), "tx");
  await userEvent.type(screen.getByLabelText("License number"), "TX-0612345");
  await userEvent.type(screen.getByLabelText("License expiry"), "2028-06-30");
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Onboard agent" }));

describe("OnboardAgentPage", () => {
  it("checks the form before sending", async () => {
    const fetch = mockFetch({ "GET /bff/api/offices": offices });
    renderPage();
    await screen.findByRole("option", { name: "Downtown (Central)" });
    await submit();
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveFocus();
    expect(summary).toHaveTextContent("Name: Enter the agent's name.");
    expect(summary).toHaveTextContent("Office: Choose one of the offices.");
    expect(summary).toHaveTextContent("License number: Use up to 30 letters, digits and dashes.");
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("onboards the agent and opens their page", async () => {
    let sent: unknown;
    mockFetch({
      "GET /bff/api/offices": offices,
      "POST /bff/api/agents": ({ body }) => {
        sent = JSON.parse(String(body));
        return { status: 201, body: sampleAgent() };
      },
    });
    renderPage();
    await fill();
    await submit();
    expect(await screen.findByText("agent page")).toBeInTheDocument();
    expect(sent).toEqual({
      name: "Riley Agent",
      email: "agent@brokerflow.example",
      officeId: "o-1",
      license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" },
    });
  });

  it("puts the service's refusal on the email field", async () => {
    mockFetch({
      "GET /bff/api/offices": offices,
      "POST /bff/api/agents": {
        status: 400,
        body: { error: { code: "validation_failed", message: "agent is invalid", fields: [{ field: "email", message: "An agent with this email is already onboarded." }] } },
      },
    });
    renderPage();
    await fill();
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Email: An agent with this email is already onboarded.");
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription(/already onboarded/);
  });
});
```

Run: `npm test -w @brokerflow/web-hydra -- src/pages/AgentsPage.test.tsx src/pages/OnboardAgentPage.test.tsx`
Expected: FAIL: `Failed to resolve import "./AgentsPage"`.

- [ ] **Step 7: Write the Agents page**

Create `apps/web-hydra/src/pages/AgentsPage.tsx`:

```tsx
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type Agent } from "../api";
import { ListFilters, listQuery } from "../components/ListFilters";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { ButtonLink, Card, noticeClass, PageHeader } from "../components/ui";
import { AGENT_STATUSES, formatDate } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, Agent>();
const NO_ROWS: Agent[] = [];

const columns = column.columns([
  column.accessor("name", {
    header: "Name",
    cell: ({ row, getValue }) => (
      <Link to={`/agents/${row.original.id}`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("email", { header: "Email" }),
  column.accessor((a) => a.office.name, { id: "office", header: "Office" }),
  column.accessor((a) => a.license, {
    id: "license",
    header: "License",
    cell: ({ getValue }) => {
      const l = getValue();
      return (
        <span className="flex flex-col">
          <span>{`${l.state} ${l.number}`}</span>
          <span className="text-xs text-muted">{`Expires ${formatDate(l.expiresOn)}`}</span>
        </span>
      );
    },
  }),
  column.accessor("status", { header: "Agent status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor((a) => a.license.status, { id: "licenseStatus", header: "License status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

export function AgentsPage() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const canOnboard = useSession((s) => s.permissions["agent:onboard"] !== undefined);
  const { data, error, loading } = useLoad(query, () => api.listAgents(listQuery(new URLSearchParams(query))));
  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });
  const filtered = params.has("q") || params.has("status");

  function goTo(page: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(page));
    setParams(next);
  }

  return (
    <>
      <PageHeader
        title="Agents"
        description="Onboarded agents and their licenses."
        actions={
          canOnboard && (
            <ButtonLink to="/agents/new" variant="primary">
              Onboard agent
            </ButtonLink>
          )
        }
      />
      <ListFilters key={query} name="agents" statuses={AGENT_STATUSES} params={params} onApply={setParams} />

      {error !== undefined && <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load agents: ${errorMessage(error)}`}</p>}
      {loading && !data && <p className="text-muted">Loading agents…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{filtered ? "No agents match these filters." : "No agents yet."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-sm">
              <caption className="sr-only">{`Agents, newest first, page ${data.page.page}.`}</caption>
              <thead className="border-b border-line bg-canvas">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => (
                      <th key={header.id} scope="col" className={th}>
                        <table.FlexRender header={header} />
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-line">
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/60">
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-top">
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} loading={loading} onPage={goTo} />
        </Card>
      )}
    </>
  );
}
```

- [ ] **Step 8: Write the onboarding page**

Create `apps/web-hydra/src/pages/OnboardAgentPage.tsx`:

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { OnboardAgentRequest, type OnboardAgentInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { api, errorMessage } from "../api";
import { applyServerErrors, ErrorSummary, Field, flattenErrors } from "../components/form";
import { Button, ButtonLink, Card, noticeClass, PageHeader } from "../components/ui";
import { useLoad } from "../useLoad";

const LABELS: Record<string, string> = {
  name: "Name",
  email: "Email",
  officeId: "Office",
  "license.state": "License state",
  "license.number": "License number",
  "license.expiresOn": "License expiry",
};
const FIELDS = Object.keys(LABELS);

/** Demo step 1: the office manager onboards an agent with their license, pending a broker's decision. */
export function OnboardAgentPage() {
  const navigate = useNavigate();
  const offices = useLoad("offices", api.offices);
  const [formError, setFormError] = useState<string>();
  const [focusKey, setFocusKey] = useState(0);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<OnboardAgentInput, unknown, OnboardAgentRequest>({
    resolver: zodResolver(OnboardAgentRequest),
    shouldFocusError: false,
    defaultValues: { name: "", email: "", officeId: "", license: { state: "", number: "", expiresOn: "" } },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;

  const onValid = async (values: OnboardAgentRequest) => {
    setFormError(undefined);
    try {
      const agent = await api.onboardAgent(values);
      navigate(`/agents/${agent.id}`);
    } catch (err) {
      setFormError(applyServerErrors(err, FIELDS, setError));
      setFocusKey((n) => n + 1);
    }
  };
  const onInvalid = () => {
    setFormError(undefined);
    setFocusKey((n) => n + 1);
  };

  return (
    <>
      <PageHeader
        back={{ to: "/agents", label: "Agents" }}
        title="Onboard agent"
        description="The agent starts as Onboarding. A managing broker then verifies or rejects the license."
      />
      <ErrorSummary problems={problems} formError={formError} labels={LABELS} action="onboard the agent" focusKey={focusKey} />

      <form onSubmit={handleSubmit(onValid, onInvalid)} noValidate>
        <Card className="mb-5">
          <section aria-labelledby="agent-heading">
            <h2 id="agent-heading" className="mb-4 text-lg font-semibold">
              Agent
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field field="name" label="Name" error={errorFor("name")}>
                {(control) => <input {...register("name")} {...control} maxLength={100} autoComplete="off" />}
              </Field>
              <Field field="email" label="Email" error={errorFor("email")} hint="The email they sign in with.">
                {(control) => <input {...register("email")} {...control} type="email" autoComplete="off" />}
              </Field>
              <Field field="officeId" label="Office" error={errorFor("officeId")}>
                {(control) => (
                  <select {...register("officeId")} {...control}>
                    <option value="">Choose an office</option>
                    {offices.data?.items.map((o) => (
                      <option key={o.id} value={o.id}>
                        {`${o.name} (${o.region})`}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            {offices.error !== undefined && (
              <p className={`${noticeClass("warning")} mt-4`}>{`Couldn't load the offices: ${errorMessage(offices.error)}`}</p>
            )}
          </section>
        </Card>

        <Card className="mb-5">
          <section aria-labelledby="license-heading">
            <h2 id="license-heading" className="mb-4 text-lg font-semibold">
              License
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field field="license.state" label="License state" error={errorFor("license.state")} hint="Two letters, e.g. TX.">
                {(control) => <input {...register("license.state")} {...control} maxLength={2} autoCapitalize="characters" />}
              </Field>
              <Field field="license.number" label="License number" error={errorFor("license.number")}>
                {(control) => <input {...register("license.number")} {...control} maxLength={30} />}
              </Field>
              <Field field="license.expiresOn" label="License expiry" error={errorFor("license.expiresOn")}>
                {(control) => <input {...register("license.expiresOn")} {...control} type="date" />}
              </Field>
            </div>
          </section>
        </Card>

        <div className="flex justify-end gap-2">
          <ButtonLink to="/agents" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Onboarding…" : "Onboard agent"}
          </Button>
        </div>
      </form>
    </>
  );
}
```

- [ ] **Step 9: Route to them and add Agents and Listings to the navigation**

In `apps/web-hydra/src/App.tsx`, import `AgentsPage` and `OnboardAgentPage`, and add after the `/transactions/:id` route:

```tsx
        <Route
          path="/agents"
          element={
            <RequirePermission permission="agent:read" message="Your role can't see agents.">
              <AgentsPage />
            </RequirePermission>
          }
        />
        <Route
          path="/agents/new"
          element={
            <RequirePermission permission="agent:onboard" message="Your role can't onboard agents.">
              <OnboardAgentPage />
            </RequirePermission>
          }
        />
```

In `apps/web-hydra/src/components/Layout.tsx`, import `HomeIcon` and `UserIcon`, and add to `links` after the Dashboard entry:

```tsx
    { to: "/agents", label: "Agents", icon: <UserIcon />, show: can("agent:read") },
    { to: "/listings", label: "Listings", icon: <HomeIcon />, show: can("listing:read") },
```

In `apps/web-hydra/src/components/Layout.test.tsx`, import `officeManager` from `../test-utils`, and change the expectations:

```tsx
  it("follows each role's permissions", () => {
    expect(navLinks(coordinator)).toEqual(["Transactions", "Dashboard", "Listings", "New transaction"]);
  });
```

```tsx
  it("agents can open their own transactions and list their own properties", () => {
    expect(navLinks(agent)).toEqual(["Transactions", "Dashboard", "Listings", "New transaction"]);
  });

  it("office managers see agents and listings", () => {
    expect(navLinks(officeManager)).toEqual(["Transactions", "Dashboard", "Agents", "Listings", "System"]);
  });

  it("admins see System while its flag is on", () => {
    expect(navLinks(admin)).toEqual(["Transactions", "Dashboard", "Agents", "Listings", "Audit log", "System"]);
  });

  it("hides System when its flag is off", () => {
    expect(navLinks(admin, { systemStatusPage: false })).toEqual(["Transactions", "Dashboard", "Agents", "Listings", "Audit log"]);
  });
```

(Replace the existing "agents can open their own transactions" test with the one above.)

- [ ] **Step 10: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS; line coverage stays at 80% or more.

- [ ] **Step 11: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web-hydra): Agents list and onboarding, with shared form, status and paging pieces

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: web-hydra — the agent page and license decisions

**Files:**
- Create: `apps/web-hydra/src/components/ReasonForm.tsx`
- Create: `apps/web-hydra/src/pages/AgentPage.tsx`, `AgentPage.test.tsx`
- Modify: `apps/web-hydra/src/App.tsx`

**Interfaces:**
- Consumes: `useLoad`, `Field`, `flattenErrors`, `applyServerErrors`, `StatusChip`, `personName` and the agent API calls (Task 12). Also `LicenseInput` and `LicenseFormInput` (Task 9).
- Produces:
  - `ReasonForm({ label, required?, submitLabel, pending, onSubmit(reason), onCancel })`, an inline reason form. Task 15 uses it for rejecting offers.
  - The route `/agents/:id`.

- [ ] **Step 1: Write the failing tests**

Create `apps/web-hydra/src/pages/AgentPage.test.tsx`:

```tsx
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { broker, mockFetch, officeManager, renderAt, sampleAgent, signIn } from "../test-utils";
import { AgentPage } from "./AgentPage";

function renderPage(user: User) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/agents/:id" element={<AgentPage />} />
    </Routes>,
    "/agents/a-1",
  );
}

const licenseCard = () => screen.getByRole("region", { name: "License" });
const posts = (fetch: ReturnType<typeof mockFetch>) =>
  fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST").map(([url, init]) => [String(url), String((init as RequestInit).body)]);

describe("AgentPage", () => {
  it("shows the agent and a pending license the broker can verify", async () => {
    const verified = sampleAgent({
      status: "active",
      mayList: true,
      license: { ...sampleAgent().license, status: "verified", decidedBy: "u-broker", decidedAt: "2027-01-06T10:00:00Z" },
    });
    const fetch = mockFetch({ "GET /bff/api/agents/a-1": { body: sampleAgent() }, "POST /bff/api/agents/a-1/license/verify": { body: verified } });
    renderPage(broker);
    expect(await screen.findByRole("heading", { name: "Riley Agent" })).toBeInTheDocument();
    expect(screen.getByText("agent@brokerflow.example")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("Pending")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("TX TX-0612345")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await within(licenseCard()).findByText("Verified")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("Jan 6, 2027 by Taylor Broker")).toBeInTheDocument();
    expect(screen.getByText("Yes")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Verify" })).not.toBeInTheDocument();
    expect(posts(fetch)).toEqual([["/bff/api/agents/a-1/license/verify", "{}"]]);
  });

  it("asks for a reason before rejecting", async () => {
    const rejected = sampleAgent({
      license: { ...sampleAgent().license, status: "rejected", decidedBy: "u-broker", decidedAt: "2027-01-06T10:00:00Z", rejectionReason: "Number does not match" },
    });
    const fetch = mockFetch({ "GET /bff/api/agents/a-1": { body: sampleAgent() }, "POST /bff/api/agents/a-1/license/reject": { body: rejected } });
    renderPage(broker);
    await userEvent.click(await screen.findByRole("button", { name: "Reject" }));
    await userEvent.click(screen.getByRole("button", { name: "Reject license" }));
    expect(screen.getByText("Give a reason.")).toBeInTheDocument();
    expect(screen.getByLabelText("Reason for rejecting")).toHaveAttribute("aria-invalid", "true");
    expect(posts(fetch)).toEqual([]);

    await userEvent.type(screen.getByLabelText("Reason for rejecting"), " Number does not match ");
    await userEvent.click(screen.getByRole("button", { name: "Reject license" }));
    expect(await within(licenseCard()).findByText("Rejected")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("Number does not match")).toBeInTheDocument();
    expect(posts(fetch)).toEqual([["/bff/api/agents/a-1/license/reject", JSON.stringify({ reason: "Number does not match" })]]);
  });

  it("shows a refused decision with its reason", async () => {
    mockFetch({
      "GET /bff/api/agents/a-1": { body: sampleAgent() },
      "POST /bff/api/agents/a-1/license/verify": { status: 409, body: { error: { code: "conflict", message: "Only a pending license can be verified or rejected." } } },
    });
    renderPage(broker);
    await userEvent.click(await screen.findByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only a pending license can be verified or rejected.");
  });

  it("lets the office manager correct a rejected license, but not decide one", async () => {
    const rejected = sampleAgent({ license: { ...sampleAgent().license, status: "rejected", rejectionReason: "Number does not match" } });
    let sent: unknown;
    mockFetch({
      "GET /bff/api/agents/a-1": { body: rejected },
      "PUT /bff/api/agents/a-1/license": ({ body }) => {
        sent = JSON.parse(String(body));
        return { body: sampleAgent({ license: { ...sampleAgent().license, number: "TX-0612346" } }) };
      },
    });
    renderPage(officeManager);
    await userEvent.click(await screen.findByRole("button", { name: "Correct license" }));
    const number = screen.getByLabelText("Number");
    await userEvent.clear(number);
    await userEvent.type(number, "TX-0612346");
    await userEvent.click(screen.getByRole("button", { name: "Save and send for verification" }));
    expect(await within(licenseCard()).findByText("Pending")).toBeInTheDocument();
    expect(sent).toEqual({ state: "TX", number: "TX-0612346", expiresOn: "2028-06-30" });
    // Pending again, but deciding is the broker's.
    expect(screen.queryByRole("button", { name: "Verify" })).not.toBeInTheDocument();
  });

  it("says when the agent does not exist", async () => {
    mockFetch({ "GET /bff/api/agents/a-1": { status: 404, body: { error: { code: "not_found", message: "agent not found" } } } });
    renderPage(broker);
    expect(await screen.findByRole("heading", { name: "Agent not found" })).toBeInTheDocument();
  });
});
```

Run: `npm test -w @brokerflow/web-hydra -- src/pages/AgentPage.test.tsx`
Expected: FAIL: `Failed to resolve import "./AgentPage"`.

- [ ] **Step 2: Write the inline reason form**

Create `apps/web-hydra/src/components/ReasonForm.tsx`:

```tsx
import { useId, useState } from "react";
import { Button, errorTextClass, inputClass, labelClass } from "./ui";

interface ReasonFormProps {
  label: string;
  /** A required reason refuses a blank one; an optional one says "(optional)". */
  required?: boolean;
  submitLabel: string;
  pending: boolean;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}

/** Asks for a reason inline, as completing a milestone asks for evidence. */
export function ReasonForm({ label, required = false, submitLabel, pending, onSubmit, onCancel }: ReasonFormProps) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  return (
    <form
      noValidate
      className="mt-3 max-w-md rounded-md border border-line bg-canvas p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = reason.trim();
        if (required && !trimmed) {
          setMissing(true);
          return;
        }
        onSubmit(trimmed);
      }}
    >
      <label htmlFor={`${id}-reason`} className={labelClass}>
        {required ? label : `${label} (optional)`}
      </label>
      <input
        id={`${id}-reason`}
        className={inputClass(missing)}
        value={reason}
        maxLength={500}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-error` : undefined}
        onChange={(e) => {
          setReason(e.target.value);
          setMissing(false);
        }}
        autoFocus
      />
      {missing && (
        <p id={`${id}-error`} className={errorTextClass}>
          Give a reason.
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <Button type="submit" variant="danger" size="sm" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
```

- [ ] **Step 3: Write the agent page**

Create `apps/web-hydra/src/pages/AgentPage.tsx`:

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { LicenseInput, type LicenseFormInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import { api, ApiError, errorMessage, type Agent } from "../api";
import { applyServerErrors, Field, flattenErrors } from "../components/form";
import { ReasonForm } from "../components/ReasonForm";
import { StatusChip } from "../components/StatusChip";
import { Button, ButtonLink, Card, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { formatDate, personName } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const dt = "text-muted";
const row = "flex flex-wrap gap-x-2";

/** Demo step 2: the managing broker verifies or rejects the license; the office manager corrects a rejected one. */
export function AgentPage() {
  const { id = "" } = useParams();
  const { data: agent, error, replace } = useLoad(id, () => api.agent(id));
  const canVerify = useSession((s) => s.permissions["license:verify"] !== undefined);
  const canCorrect = useSession((s) => s.permissions["agent:onboard"] !== undefined);

  if (!agent && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Agent not found">
        <ButtonLink to="/agents">Back to agents</ButtonLink>
      </EmptyState>
    );
  }
  if (!agent) {
    return error !== undefined ? (
      <p role="alert" className={noticeClass("danger")}>{`Couldn't load the agent: ${errorMessage(error)}`}</p>
    ) : (
      <p className="text-muted">Loading agent…</p>
    );
  }

  return (
    <>
      <PageHeader back={{ to: "/agents", label: "Agents" }} title={agent.name} actions={<StatusChip status={agent.status} />} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <section aria-labelledby="details-heading">
            <h2 id="details-heading" className="mb-3 text-lg font-semibold">
              Details
            </h2>
            <dl className="space-y-2 text-sm">
              <div className={row}>
                <dt className={dt}>Email</dt>
                <dd>{agent.email}</dd>
              </div>
              <div className={row}>
                <dt className={dt}>Office</dt>
                <dd>{`${agent.office.name} (${agent.office.region})`}</dd>
              </div>
              <div className={row}>
                <dt className={dt}>Onboarded</dt>
                <dd>{formatDate(agent.createdAt)}</dd>
              </div>
              <div className={row}>
                <dt className={dt}>May publish listings</dt>
                <dd>{agent.mayList ? "Yes" : "Not yet"}</dd>
              </div>
            </dl>
          </section>
        </Card>
        <LicenseCard agent={agent} canVerify={canVerify} canCorrect={canCorrect} onChange={replace} />
      </div>
    </>
  );
}

interface LicenseCardProps {
  agent: Agent;
  canVerify: boolean;
  canCorrect: boolean;
  onChange: (agent: Agent) => void;
}

function LicenseCard({ agent, canVerify, canCorrect, onChange }: LicenseCardProps) {
  const l = agent.license;
  const [mode, setMode] = useState<"idle" | "rejecting" | "correcting">("idle");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function decide(change: () => Promise<Agent>) {
    setPending(true);
    setFailure(undefined);
    try {
      onChange(await change());
      setMode("idle");
    } catch (err) {
      setFailure(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <section aria-labelledby="license-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="license-heading" className="text-lg font-semibold">
            License
          </h2>
          <StatusChip status={l.status} />
        </div>
        <dl className="space-y-2 text-sm">
          <div className={row}>
            <dt className={dt}>State and number</dt>
            <dd>{`${l.state} ${l.number}`}</dd>
          </div>
          <div className={row}>
            <dt className={dt}>Expires</dt>
            <dd>{formatDate(l.expiresOn)}</dd>
          </div>
          {l.decidedAt && (
            <div className={row}>
              <dt className={dt}>Decided</dt>
              <dd>{`${formatDate(l.decidedAt)} by ${personName(l.decidedBy)}`}</dd>
            </div>
          )}
          {l.rejectionReason && (
            <div className={row}>
              <dt className={dt}>Reason</dt>
              <dd>{l.rejectionReason}</dd>
            </div>
          )}
        </dl>

        {failure && (
          <p role="alert" className={`${noticeClass("danger")} mt-4`}>
            {failure}
          </p>
        )}

        {l.status === "pending" && canVerify && mode === "idle" && (
          <div className="mt-4 flex gap-2">
            <Button variant="primary" disabled={pending} onClick={() => void decide(() => api.verifyLicense(agent.id))}>
              {pending ? "Saving…" : "Verify"}
            </Button>
            <Button disabled={pending} onClick={() => setMode("rejecting")}>
              Reject
            </Button>
          </div>
        )}
        {mode === "rejecting" && (
          <ReasonForm
            label="Reason for rejecting"
            required
            submitLabel="Reject license"
            pending={pending}
            onSubmit={(reason) => void decide(() => api.rejectLicense(agent.id, reason))}
            onCancel={() => setMode("idle")}
          />
        )}

        {l.status === "rejected" && canCorrect && mode === "idle" && (
          <Button className="mt-4" onClick={() => setMode("correcting")}>
            Correct license
          </Button>
        )}
        {mode === "correcting" && (
          <CorrectLicenseForm
            agent={agent}
            onDone={(updated) => {
              onChange(updated);
              setMode("idle");
            }}
            onCancel={() => setMode("idle")}
          />
        )}
      </section>
    </Card>
  );
}

const LICENSE_FIELDS = ["state", "number", "expiresOn"];

function CorrectLicenseForm({ agent, onDone, onCancel }: { agent: Agent; onDone: (agent: Agent) => void; onCancel: () => void }) {
  const [formError, setFormError] = useState<string>();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LicenseFormInput, unknown, LicenseInput>({
    resolver: zodResolver(LicenseInput),
    defaultValues: { state: agent.license.state, number: agent.license.number, expiresOn: agent.license.expiresOn },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;

  const onValid = async (values: LicenseInput) => {
    setFormError(undefined);
    try {
      onDone(await api.updateLicense(agent.id, values));
    } catch (err) {
      setFormError(applyServerErrors(err, LICENSE_FIELDS, setError));
    }
  };

  return (
    <form onSubmit={handleSubmit(onValid)} noValidate className="mt-4 rounded-md border border-line bg-canvas p-3">
      <h3 className="mb-3 text-sm font-semibold">Correct license</h3>
      {formError && (
        <p role="alert" className={`${noticeClass("danger")} mb-3`}>
          {formError}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field field="state" label="State" error={errorFor("state")}>
          {(control) => <input {...register("state")} {...control} maxLength={2} autoCapitalize="characters" />}
        </Field>
        <Field field="number" label="Number" error={errorFor("number")}>
          {(control) => <input {...register("number")} {...control} maxLength={30} />}
        </Field>
        <Field field="expiresOn" label="Expiry" error={errorFor("expiresOn")}>
          {(control) => <input {...register("expiresOn")} {...control} type="date" />}
        </Field>
      </div>
      <div className="mt-3 flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : "Save and send for verification"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
```

In `apps/web-hydra/src/App.tsx`, import `AgentPage` and add after the `/agents/new` route:

```tsx
        <Route
          path="/agents/:id"
          element={
            <RequirePermission permission="agent:read" message="Your role can't see agents.">
              <AgentPage />
            </RequirePermission>
          }
        />
```

- [ ] **Step 4: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS; line coverage stays at 80% or more.

- [ ] **Step 5: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web-hydra): agent page with license verify, reject and correct

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: web-hydra — Listings and registering a property

**Files:**
- Create: `apps/web-hydra/src/pages/ListingsPage.tsx`, `ListingsPage.test.tsx`, `RegisterPropertyPage.tsx`, `RegisterPropertyPage.test.tsx`
- Modify: `apps/web-hydra/src/App.tsx`

**Interfaces:**
- Consumes: `useLoad`, `ListFilters`, `listQuery`, `Pager`, `StatusChip` and the form helpers (Task 12). Also `RegisterPropertyRequest`/`RegisterPropertyInput` and `MAX_DOLLARS` (Task 9), and `api.myAgent`, `api.listAgents`, `api.listListings` and `api.registerProperty`.
- Produces: the routes `/listings` and `/listings/new`.

- [ ] **Step 1: Write the failing tests**

Create `apps/web-hydra/src/pages/ListingsPage.test.tsx`:

```tsx
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { agent, coordinator, mockFetch, renderAt, sampleListing, signIn } from "../test-utils";
import { ListingsPage } from "./ListingsPage";

const page = (items = [sampleListing()]) => ({ body: { items, page: { page: 1, pageSize: 20, total: items.length } } });

function renderPage(user: User = agent, path = "/listings") {
  signIn(user);
  return renderAt(<ListingsPage />, path);
}

describe("ListingsPage", () => {
  it("lists address, asking price, status, agent and offers", async () => {
    mockFetch({ "GET /bff/api/listings": page([sampleListing({ status: "under_contract", offerCount: 2 })]) });
    renderPage();
    const link = await screen.findByRole("link", { name: "12 Harbour St, Austin, TX 78701" });
    expect(link).toHaveAttribute("href", "/listings/l-1");
    const row = link.closest("tr")!;
    expect(within(row).getByText("$512,000")).toBeInTheDocument();
    expect(within(row).getByText("Under contract")).toBeInTheDocument();
    expect(within(row).getByText("Riley Agent")).toBeInTheDocument();
    expect(within(row).getByText("2")).toBeInTheDocument();
  });

  it("offers registering to roles that may write listings", async () => {
    mockFetch({ "GET /bff/api/listings": page() });
    renderPage(agent);
    expect(await screen.findByRole("link", { name: "Register property" })).toHaveAttribute("href", "/listings/new");
  });

  it("coordinators read listings only", async () => {
    mockFetch({ "GET /bff/api/listings": page() });
    renderPage(coordinator);
    await screen.findByRole("link", { name: /12 Harbour St/ });
    expect(screen.queryByRole("link", { name: "Register property" })).not.toBeInTheDocument();
  });

  it("filters by status through the URL", async () => {
    const fetch = mockFetch({ "GET /bff/api/listings": page() });
    renderPage();
    await screen.findByRole("link", { name: /12 Harbour St/ });
    await userEvent.selectOptions(screen.getByLabelText("Status"), "draft");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("link", { name: /12 Harbour St/ });
    expect(String(fetch.mock.calls.at(-1)![0])).toBe("/bff/api/listings?status=draft&page=1&pageSize=20");
  });

  it("says so when there are no listings", async () => {
    mockFetch({ "GET /bff/api/listings": page([]) });
    renderPage();
    expect(await screen.findByText("No listings yet.")).toBeInTheDocument();
  });
});
```

Create `apps/web-hydra/src/pages/RegisterPropertyPage.test.tsx`:

```tsx
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { agent, mockFetch, officeManager, renderAt, sampleAgent, sampleListing, signIn } from "../test-utils";
import { RegisterPropertyPage } from "./RegisterPropertyPage";

function renderPage(user: User) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/listings/new" element={<RegisterPropertyPage />} />
      <Route path="/listings/:id" element={<p>listing page</p>} />
    </Routes>,
    "/listings/new",
  );
}

async function fillProperty() {
  await userEvent.type(screen.getByLabelText("Street address"), "12 Harbour St");
  await userEvent.type(screen.getByLabelText("City"), "Austin");
  await userEvent.type(screen.getByLabelText("State"), "TX");
  await userEvent.type(screen.getByLabelText("ZIP code"), "78701");
  await userEvent.selectOptions(screen.getByLabelText("Property type"), "single_family");
  await userEvent.type(screen.getByLabelText("Bedrooms"), "3");
  await userEvent.type(screen.getByLabelText("Bathrooms"), "2.5");
  await userEvent.type(screen.getByLabelText("Seller name"), "Sam Seller");
  await userEvent.type(screen.getByLabelText("Asking price (USD)"), "512000");
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Save draft" }));

describe("RegisterPropertyPage", () => {
  it("an agent registers as themselves; the draft opens", async () => {
    let sent: unknown;
    mockFetch({
      "GET /bff/api/agents/me": { body: sampleAgent() },
      "POST /bff/api/listings": ({ body }) => {
        sent = JSON.parse(String(body));
        return { status: 201, body: sampleListing() };
      },
    });
    renderPage(agent);
    expect(await screen.findByText("Riley Agent (agent@brokerflow.example)")).toBeInTheDocument();
    expect(screen.queryByLabelText("Listing agent")).not.toBeInTheDocument();
    await fillProperty();
    await submit();
    expect(await screen.findByText("listing page")).toBeInTheDocument();
    expect(sent).toEqual({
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

  it("an agent who was never onboarded is told why there is no form", async () => {
    mockFetch({ "GET /bff/api/agents/me": { status: 404, body: { error: { code: "not_found", message: "agent not found" } } } });
    renderPage(agent);
    expect(await screen.findByText("You haven't been onboarded yet. Ask your office manager.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
  });

  it("staff choose the listing agent from onboarded agents", async () => {
    let sent: { agentEmail?: string } = {};
    mockFetch({
      "GET /bff/api/agents": {
        body: { items: [sampleAgent(), sampleAgent({ id: "a-2", name: "Casey Lister", email: "casey@brokerflow.example" })], page: { page: 1, pageSize: 100, total: 2 } },
      },
      "POST /bff/api/listings": ({ body }) => {
        sent = JSON.parse(String(body)) as { agentEmail?: string };
        return { status: 201, body: sampleListing() };
      },
    });
    renderPage(officeManager);
    await screen.findByRole("option", { name: "Casey Lister (Downtown)" });
    await userEvent.selectOptions(screen.getByLabelText("Listing agent"), "casey@brokerflow.example");
    await fillProperty();
    await submit();
    await screen.findByText("listing page");
    expect(sent.agentEmail).toBe("casey@brokerflow.example");
  });

  it("checks the form before sending", async () => {
    const fetch = mockFetch({ "GET /bff/api/agents/me": { body: sampleAgent() } });
    renderPage(agent);
    await screen.findByText("Riley Agent (agent@brokerflow.example)");
    await submit();
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Street address: Enter the street address.");
    expect(summary).toHaveTextContent("Asking price: Enter an amount from $1 to $100,000,000.");
    expect(fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("shows a failure that names no field above the form", async () => {
    mockFetch({
      "GET /bff/api/agents/me": { body: sampleAgent() },
      "POST /bff/api/listings": {
        status: 503,
        body: { error: { code: "service_unavailable", message: "Can't reach backoffice-go right now. Try again." } },
      },
    });
    renderPage(agent);
    await screen.findByText("Riley Agent (agent@brokerflow.example)");
    await fillProperty();
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach backoffice-go right now. Try again.");
  });
});
```

Run: `npm test -w @brokerflow/web-hydra -- src/pages/ListingsPage.test.tsx src/pages/RegisterPropertyPage.test.tsx`
Expected: FAIL: `Failed to resolve import "./ListingsPage"`.

- [ ] **Step 2: Write the Listings page**

Create `apps/web-hydra/src/pages/ListingsPage.tsx`:

```tsx
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type Listing } from "../api";
import { ListFilters, listQuery } from "../components/ListFilters";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { ButtonLink, Card, noticeClass, PageHeader } from "../components/ui";
import { addressLine, formatDollars, LISTING_STATUSES } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, Listing>();
const NO_ROWS: Listing[] = [];

const columns = column.columns([
  column.accessor((l) => addressLine(l.property), {
    id: "address",
    header: "Address",
    cell: ({ row, getValue }) => (
      <Link to={`/listings/${row.original.id}`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("listPrice", { header: "Asking price", cell: ({ getValue }) => formatDollars(getValue()) }),
  column.accessor("status", { header: "Status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor((l) => l.agent.name, { id: "agent", header: "Listing agent" }),
  column.accessor("offerCount", { header: "Offers" }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

export function ListingsPage() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const canWrite = useSession((s) => s.permissions["listing:write"] !== undefined);
  const own = useSession((s) => s.permissions["listing:read"] === "own");
  const { data, error, loading } = useLoad(query, () => api.listListings(listQuery(new URLSearchParams(query))));
  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });
  const filtered = params.has("q") || params.has("status");

  function goTo(page: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(page));
    setParams(next);
  }

  return (
    <>
      <PageHeader
        title="Listings"
        description={own ? "Your listings and the offers on them." : "Listings and the offers on them."}
        actions={
          canWrite && (
            <ButtonLink to="/listings/new" variant="primary">
              Register property
            </ButtonLink>
          )
        }
      />
      <ListFilters key={query} name="listings" statuses={LISTING_STATUSES} params={params} onApply={setParams} />

      {error !== undefined && <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load listings: ${errorMessage(error)}`}</p>}
      {loading && !data && <p className="text-muted">Loading listings…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{filtered ? "No listings match these filters." : "No listings yet."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-sm">
              <caption className="sr-only">{`Listings, newest first, page ${data.page.page}.`}</caption>
              <thead className="border-b border-line bg-canvas">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => (
                      <th key={header.id} scope="col" className={th}>
                        <table.FlexRender header={header} />
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-line">
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/60">
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-top">
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} loading={loading} onPage={goTo} />
        </Card>
      )}
    </>
  );
}
```

- [ ] **Step 3: Write the registration page**

Create `apps/web-hydra/src/pages/RegisterPropertyPage.tsx`:

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { RegisterPropertyRequest, type RegisterPropertyInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { api, ApiError, errorMessage, type Agent } from "../api";
import { applyServerErrors, ErrorSummary, Field, flattenErrors } from "../components/form";
import { Button, ButtonLink, Card, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { PROPERTY_TYPES } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const LABELS: Record<string, string> = {
  agentEmail: "Listing agent",
  address: "Street address",
  city: "City",
  state: "State",
  postalCode: "ZIP code",
  type: "Property type",
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  squareFeet: "Square feet",
  sellerName: "Seller name",
  sellerEmail: "Seller email",
  listPrice: "Asking price",
};
const FIELDS = Object.keys(LABELS);

/** Demo step 3: an agent registers a property as a Draft listing; staff register for any onboarded agent. */
export function RegisterPropertyPage() {
  const own = useSession((s) => s.permissions["listing:write"] === "own");
  // An agent lists as themselves (their record, found by their sign-in email); staff choose any onboarded agent.
  const { data, error } = useLoad(own ? "self" : "agents", async (): Promise<{ self?: Agent; agents: Agent[] }> =>
    own ? { self: await api.myAgent(), agents: [] } : { agents: (await api.listAgents({ pageSize: 100 })).items },
  );

  if (own && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Register property">
        <p>You haven't been onboarded yet. Ask your office manager.</p>
        <ButtonLink to="/listings">Back to listings</ButtonLink>
      </EmptyState>
    );
  }
  if (error !== undefined) {
    return <p role="alert" className={noticeClass("danger")}>{`Couldn't load the agents: ${errorMessage(error)}`}</p>;
  }
  if (!data) return <p className="text-muted">Loading…</p>;
  return <RegisterForm self={data.self} agents={data.agents} />;
}

function RegisterForm({ self, agents }: { self?: Agent; agents: Agent[] }) {
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string>();
  const [focusKey, setFocusKey] = useState(0);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterPropertyInput, unknown, RegisterPropertyRequest>({
    resolver: zodResolver(RegisterPropertyRequest),
    shouldFocusError: false,
    defaultValues: {
      agentEmail: self?.email ?? "",
      address: "",
      city: "",
      state: "",
      postalCode: "",
      type: "single_family",
      sellerName: "",
      sellerEmail: "",
    },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;
  const asNumber = { valueAsNumber: true } as const;

  const onValid = async (values: RegisterPropertyRequest) => {
    setFormError(undefined);
    try {
      const listing = await api.registerProperty(values);
      navigate(`/listings/${listing.id}`);
    } catch (err) {
      setFormError(applyServerErrors(err, FIELDS, setError));
      setFocusKey((n) => n + 1);
    }
  };
  const onInvalid = () => {
    setFormError(undefined);
    setFocusKey((n) => n + 1);
  };

  return (
    <>
      <PageHeader
        back={{ to: "/listings", label: "Listings" }}
        title="Register property"
        description="The listing is saved as a draft. Publishing it needs a verified, unexpired license."
      />
      <ErrorSummary problems={problems} formError={formError} labels={LABELS} action="save the draft" focusKey={focusKey} />

      <form onSubmit={handleSubmit(onValid, onInvalid)} noValidate>
        <Card className="mb-5">
          <section aria-labelledby="agent-heading">
            <h2 id="agent-heading" className="mb-3 text-lg font-semibold">
              Listing agent
            </h2>
            {self ? (
              <p className="text-sm">{`${self.name} (${self.email})`}</p>
            ) : (
              <Field field="agentEmail" label="Listing agent" error={errorFor("agentEmail")} className="max-w-md">
                {(control) => (
                  <select {...register("agentEmail")} {...control}>
                    <option value="">Choose an agent</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.email}>
                        {`${a.name} (${a.office.name})`}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </section>
        </Card>

        <Card className="mb-5">
          <section aria-labelledby="property-heading">
            <h2 id="property-heading" className="mb-4 text-lg font-semibold">
              Property
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field field="address" label="Street address" error={errorFor("address")} className="sm:col-span-2">
                {(control) => <input {...register("address")} {...control} maxLength={120} autoComplete="off" />}
              </Field>
              <Field field="city" label="City" error={errorFor("city")}>
                {(control) => <input {...register("city")} {...control} maxLength={60} />}
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field field="state" label="State" error={errorFor("state")}>
                  {(control) => <input {...register("state")} {...control} maxLength={2} autoCapitalize="characters" />}
                </Field>
                <Field field="postalCode" label="ZIP code" error={errorFor("postalCode")}>
                  {(control) => <input {...register("postalCode")} {...control} maxLength={5} inputMode="numeric" />}
                </Field>
              </div>
              <Field field="type" label="Property type" error={errorFor("type")}>
                {(control) => (
                  <select {...register("type")} {...control}>
                    {Object.entries(PROPERTY_TYPES).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field field="bedrooms" label="Bedrooms" error={errorFor("bedrooms")}>
                {(control) => <input {...register("bedrooms", asNumber)} {...control} type="number" min={0} max={50} step={1} />}
              </Field>
              <Field field="bathrooms" label="Bathrooms" error={errorFor("bathrooms")}>
                {(control) => <input {...register("bathrooms", asNumber)} {...control} type="number" min={0} max={50} step={0.5} />}
              </Field>
              <Field field="squareFeet" label="Square feet" error={errorFor("squareFeet")}>
                {(control) => <input {...register("squareFeet", asNumber)} {...control} type="number" min={1} max={100000} step={1} />}
              </Field>
            </div>
          </section>
        </Card>

        <Card className="mb-5">
          <section aria-labelledby="sale-heading">
            <h2 id="sale-heading" className="mb-4 text-lg font-semibold">
              Seller and price
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field field="sellerName" label="Seller name" error={errorFor("sellerName")}>
                {(control) => <input {...register("sellerName")} {...control} maxLength={100} />}
              </Field>
              <Field field="sellerEmail" label="Seller email" error={errorFor("sellerEmail")} hint="Optional.">
                {(control) => <input {...register("sellerEmail")} {...control} type="email" />}
              </Field>
              <Field field="listPrice" label="Asking price (USD)" error={errorFor("listPrice")} hint="Whole dollars.">
                {(control) => <input {...register("listPrice", asNumber)} {...control} type="number" min={1} step={1} />}
              </Field>
            </div>
          </section>
        </Card>

        <div className="flex justify-end gap-2">
          <ButtonLink to="/listings" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Saving…" : "Save draft"}
          </Button>
        </div>
      </form>
    </>
  );
}
```

In `apps/web-hydra/src/App.tsx`, import `ListingsPage` and `RegisterPropertyPage`, and add after the `/agents/:id` route:

```tsx
        <Route
          path="/listings"
          element={
            <RequirePermission permission="listing:read" message="Your role can't see listings.">
              <ListingsPage />
            </RequirePermission>
          }
        />
        <Route
          path="/listings/new"
          element={
            <RequirePermission permission="listing:write" message="Your role can't register properties.">
              <RegisterPropertyPage />
            </RequirePermission>
          }
        />
```

- [ ] **Step 4: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS; line coverage stays at 80% or more.

- [ ] **Step 5: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web-hydra): Listings list and registering a property as a draft

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: web-hydra — the listing page: publish and offers

**Files:**
- Create: `apps/web-hydra/src/pages/ListingPage.tsx`, `ListingPage.test.tsx`
- Modify: `apps/web-hydra/src/App.tsx`

**Interfaces:**
- Consumes: `useLoad`, `Field`, `flattenErrors`, `applyServerErrors`, `StatusChip` and `ReasonForm` (Tasks 12–13). Also `RecordOfferRequest`/`RecordOfferInput` (Task 9), and `api.listing`, `api.publishListing`, `api.recordOffer`, `api.acceptOffer` and `api.rejectOffer`.
- Produces: the route `/listings/:id`.

- [ ] **Step 1: Write the failing tests**

Create `apps/web-hydra/src/pages/ListingPage.test.tsx`:

```tsx
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { agent, coordinator, mockFetch, renderAt, sampleListing, sampleOffer, signIn } from "../test-utils";
import { ListingPage } from "./ListingPage";

function renderPage(user: User = agent) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/listings/:id" element={<ListingPage />} />
    </Routes>,
    "/listings/l-1",
  );
}

const offers = () => screen.getByRole("region", { name: "Offers" });
const active = sampleListing({ status: "active", publishedAt: "2027-01-05T10:00:00Z" });
const twoOffers = sampleListing({
  status: "active",
  offerCount: 2,
  offers: [sampleOffer({ id: "o-2", buyer: { name: "Blake Buyer" }, amount: 505000 }), sampleOffer()],
});

describe("ListingPage", () => {
  it("shows the property, price, seller, agent and office", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { body: sampleListing() } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "12 Harbour St, Austin, TX 78701" })).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("$512,000")).toBeInTheDocument();
    expect(screen.getByText("Single family · 3 bedrooms · 2.5 bathrooms")).toBeInTheDocument();
    expect(screen.getByText("Sam Seller")).toBeInTheDocument();
    expect(screen.getByText("Riley Agent · Downtown")).toBeInTheDocument();
    expect(within(offers()).getByText("Offers can be recorded once the listing is published.")).toBeInTheDocument();
  });

  it("publishes a draft", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { body: sampleListing() }, "POST /bff/api/listings/l-1/publish": { body: active } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
    expect(within(offers()).getByRole("button", { name: "Record offer" })).toBeInTheDocument();
  });

  it("shows why publishing was refused, and changes nothing", async () => {
    mockFetch({
      "GET /bff/api/listings/l-1": { body: sampleListing() },
      "POST /bff/api/listings/l-1/publish": { status: 409, body: { error: { code: "conflict", message: "Riley Agent's license is not verified." } } },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't publish: Riley Agent's license is not verified.");
    expect(screen.getByText("Draft")).toBeInTheDocument();
  });

  it("records an offer in dollars", async () => {
    let sent: unknown;
    mockFetch({
      "GET /bff/api/listings/l-1": { body: active },
      "POST /bff/api/listings/l-1/offers": ({ body }) => {
        sent = JSON.parse(String(body));
        return { body: sampleListing({ status: "active", offerCount: 1, offers: [sampleOffer()] }) };
      },
    });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Buyer name"), "Alex Buyer");
    await userEvent.type(screen.getByLabelText("Amount (USD)"), "500000");
    await userEvent.click(screen.getByRole("button", { name: "Record offer" }));
    const row = await within(offers()).findByRole("listitem");
    expect(row).toHaveTextContent("Alex Buyer");
    expect(row).toHaveTextContent("$500,000");
    expect(within(row).getByText("Received")).toBeInTheDocument();
    expect(sent).toEqual({ buyerName: "Alex Buyer", amount: 500000 });
    expect(screen.getByLabelText("Buyer name")).toHaveValue("");
  });

  it("accepting one offer puts the listing under contract and says what comes next", async () => {
    const accepted = sampleListing({
      status: "under_contract",
      offerCount: 2,
      offers: [
        sampleOffer({ id: "o-2", buyer: { name: "Blake Buyer" }, amount: 505000, status: "rejected", decisionReason: "Another offer was accepted" }),
        sampleOffer({ status: "accepted", decidedAt: "2027-01-06T10:00:00Z" }),
      ],
    });
    mockFetch({ "GET /bff/api/listings/l-1": { body: twoOffers }, "POST /bff/api/offers/o-1/accept": { body: accepted } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Accept Alex Buyer's offer" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Offer accepted. The listing is under contract; a coordinator can now open the transaction.",
    );
    expect(screen.getByText("Under contract")).toBeInTheDocument();
    expect(within(offers()).getByText("Accepted")).toBeInTheDocument();
    expect(within(offers()).getByText("Reason: Another offer was accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Accept/ })).not.toBeInTheDocument();
  });

  it("rejects an offer with an optional reason", async () => {
    const requests: string[] = [];
    mockFetch({
      "GET /bff/api/listings/l-1": { body: twoOffers },
      "POST /bff/api/offers/o-2/reject": ({ body }) => {
        requests.push(String(body));
        return { body: sampleListing({ ...twoOffers, offers: [sampleOffer({ id: "o-2", buyer: { name: "Blake Buyer" }, status: "rejected", decisionReason: "Rejected" }), sampleOffer()] }) };
      },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Reject Blake Buyer's offer" }));
    expect(screen.getByLabelText("Reason (optional)")).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Reject offer" }));
    expect(await within(offers()).findByText("Rejected")).toBeInTheDocument();
    expect(requests).toEqual(["{}"]);
    expect(screen.getByRole("button", { name: "Accept Alex Buyer's offer" })).toBeInTheDocument();
  });

  it("coordinators read the listing without changing it", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { body: twoOffers } });
    renderPage(coordinator);
    await screen.findByRole("heading", { name: "12 Harbour St, Austin, TX 78701" });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says when the listing does not exist", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { status: 404, body: { error: { code: "not_found", message: "listing not found" } } } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Listing not found" })).toBeInTheDocument();
  });
});
```

Run: `npm test -w @brokerflow/web-hydra -- src/pages/ListingPage.test.tsx`
Expected: FAIL: `Failed to resolve import "./ListingPage"`.

- [ ] **Step 2: Write the listing page**

Create `apps/web-hydra/src/pages/ListingPage.tsx`:

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { RecordOfferRequest, type RecordOfferInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import { api, ApiError, errorMessage, type Listing, type Offer } from "../api";
import { applyServerErrors, Field, flattenErrors } from "../components/form";
import { ReasonForm } from "../components/ReasonForm";
import { StatusChip } from "../components/StatusChip";
import { Button, ButtonLink, Card, EmptyState, hintClass, noticeClass, PageHeader } from "../components/ui";
import { addressLine, formatDate, formatDollars, plural, PROPERTY_TYPES } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const ACCEPTED_NOTICE = "Offer accepted. The listing is under contract; a coordinator can now open the transaction.";
const dt = "text-muted";
const row = "flex flex-wrap gap-x-2";

/** "Single family · 3 bedrooms · 2.5 bathrooms · 1,850 sq ft", leaving out what is not known. */
function facts(listing: Listing): string {
  const p = listing.property;
  return [
    PROPERTY_TYPES[p.type] ?? p.type,
    p.bedrooms !== undefined ? plural(p.bedrooms, "bedroom") : undefined,
    p.bathrooms !== undefined ? plural(p.bathrooms, "bathroom") : undefined,
    p.squareFeet !== undefined ? `${p.squareFeet.toLocaleString("en-US")} sq ft` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Demo steps 4-6: publish the listing, record offers, accept one. */
export function ListingPage() {
  const { id = "" } = useParams();
  const { data: listing, error, replace } = useLoad(id, () => api.listing(id));
  const canWrite = useSession((s) => s.permissions["listing:write"] !== undefined);
  const [notice, setNotice] = useState<string>();

  if (!listing && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Listing not found">
        <ButtonLink to="/listings">Back to listings</ButtonLink>
      </EmptyState>
    );
  }
  if (!listing) {
    return error !== undefined ? (
      <p role="alert" className={noticeClass("danger")}>{`Couldn't load the listing: ${errorMessage(error)}`}</p>
    ) : (
      <p className="text-muted">Loading listing…</p>
    );
  }

  const change = (next: Listing, message?: string) => {
    replace(next);
    setNotice(message);
  };

  return (
    <>
      <PageHeader
        back={{ to: "/listings", label: "Listings" }}
        title={addressLine(listing.property)}
        actions={<StatusChip status={listing.status} />}
      />
      {notice && (
        <p role="status" className={`${noticeClass("success")} mb-5`}>
          {notice}
        </p>
      )}

      <Card className="mb-5">
        <section aria-labelledby="listing-heading">
          <h2 id="listing-heading" className="mb-3 text-lg font-semibold">
            Listing
          </h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className={row}>
              <dt className={dt}>Property</dt>
              <dd>{facts(listing)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Asking price</dt>
              <dd>{formatDollars(listing.listPrice)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Seller</dt>
              <dd>{listing.seller.name}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Listing agent</dt>
              <dd>{`${listing.agent.name} · ${listing.agent.office}`}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Registered</dt>
              <dd>{formatDate(listing.createdAt)}</dd>
            </div>
            {listing.publishedAt && (
              <div className={row}>
                <dt className={dt}>Published</dt>
                <dd>{formatDate(listing.publishedAt)}</dd>
              </div>
            )}
          </dl>
          {listing.status === "draft" && canWrite && <Publish listing={listing} onPublished={(next) => change(next)} />}
        </section>
      </Card>

      <Card>
        <section aria-labelledby="offers-heading">
          <h2 id="offers-heading" className="mb-3 text-lg font-semibold">
            Offers
          </h2>
          {listing.status === "active" && canWrite && <RecordOffer listingId={listing.id} onRecorded={(next) => change(next)} />}
          {listing.offers.length === 0 ? (
            <p className="text-sm text-muted">
              {listing.status === "draft" ? "Offers can be recorded once the listing is published." : "No offers yet."}
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {listing.offers.map((offer) => (
                <OfferRow
                  key={offer.id}
                  offer={offer}
                  canDecide={canWrite && listing.status === "active" && offer.status === "received"}
                  onChange={change}
                />
              ))}
            </ul>
          )}
        </section>
      </Card>
    </>
  );
}

function Publish({ listing, onPublished }: { listing: Listing; onPublished: (listing: Listing) => void }) {
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  async function publish() {
    setPending(true);
    setRefusal(undefined);
    try {
      onPublished(await api.publishListing(listing.id));
    } catch (err) {
      setRefusal(errorMessage(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="mt-4">
      <Button variant="primary" disabled={pending} onClick={() => void publish()}>
        {pending ? "Publishing…" : "Publish"}
      </Button>
      <p className={hintClass}>Publishing needs the listing agent's license to be verified and unexpired.</p>
      {refusal && (
        <p role="alert" className={`${noticeClass("danger")} mt-3`}>
          {`Can't publish: ${refusal}`}
        </p>
      )}
    </div>
  );
}

const OFFER_FIELDS = ["buyerName", "buyerEmail", "amount"];

function RecordOffer({ listingId, onRecorded }: { listingId: string; onRecorded: (listing: Listing) => void }) {
  const [formError, setFormError] = useState<string>();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<RecordOfferInput, unknown, RecordOfferRequest>({
    resolver: zodResolver(RecordOfferRequest),
    defaultValues: { buyerName: "", buyerEmail: "" },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;

  const onValid = async (values: RecordOfferRequest) => {
    setFormError(undefined);
    try {
      onRecorded(await api.recordOffer(listingId, values));
      reset();
    } catch (err) {
      setFormError(applyServerErrors(err, OFFER_FIELDS, setError));
    }
  };

  return (
    <form onSubmit={handleSubmit(onValid)} noValidate className="mb-4 rounded-md border border-line bg-canvas p-3" aria-label="Record an offer">
      {formError && (
        <p role="alert" className={`${noticeClass("danger")} mb-3`}>
          {formError}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field field="buyerName" label="Buyer name" error={errorFor("buyerName")}>
          {(control) => <input {...register("buyerName")} {...control} maxLength={100} />}
        </Field>
        <Field field="buyerEmail" label="Buyer email" error={errorFor("buyerEmail")} hint="Optional.">
          {(control) => <input {...register("buyerEmail")} {...control} type="email" />}
        </Field>
        <Field field="amount" label="Amount (USD)" error={errorFor("amount")}>
          {(control) => <input {...register("amount", { valueAsNumber: true })} {...control} type="number" min={1} step={1} />}
        </Field>
      </div>
      <Button type="submit" size="sm" variant="primary" className="mt-3" disabled={isSubmitting}>
        {isSubmitting ? "Saving…" : "Record offer"}
      </Button>
    </form>
  );
}

interface OfferRowProps {
  offer: Offer;
  canDecide: boolean;
  onChange: (listing: Listing, notice?: string) => void;
}

function OfferRow({ offer, canDecide, onChange }: OfferRowProps) {
  const [rejecting, setRejecting] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function decide(change: () => Promise<Listing>, notice?: string) {
    setPending(true);
    setFailure(undefined);
    try {
      onChange(await change(), notice);
      setRejecting(false);
    } catch (err) {
      setFailure(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  const whose = <span className="sr-only">{` ${offer.buyer.name}'s offer`}</span>;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="text-sm">
          <p className="font-semibold">
            {offer.buyer.name}
            {offer.buyer.email && <span className="font-normal text-muted">{` · ${offer.buyer.email}`}</span>}
          </p>
          <p>{`${formatDollars(offer.amount)} · received ${formatDate(offer.receivedAt)}`}</p>
          {offer.decisionReason && <p className="text-muted">{`Reason: ${offer.decisionReason}`}</p>}
        </div>
        <StatusChip status={offer.status} />
      </div>
      {failure && (
        <p role="alert" className={`${noticeClass("danger")} mt-2`}>
          {failure}
        </p>
      )}
      {canDecide && !rejecting && (
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="primary" disabled={pending} onClick={() => void decide(() => api.acceptOffer(offer.id), ACCEPTED_NOTICE)}>
            Accept{whose}
          </Button>
          <Button size="sm" disabled={pending} onClick={() => setRejecting(true)}>
            Reject{whose}
          </Button>
        </div>
      )}
      {rejecting && (
        <ReasonForm
          label="Reason"
          submitLabel="Reject offer"
          pending={pending}
          onSubmit={(reason) => void decide(() => api.rejectOffer(offer.id, reason || undefined))}
          onCancel={() => setRejecting(false)}
        />
      )}
    </li>
  );
}
```

In `apps/web-hydra/src/App.tsx`, import `ListingPage` and add after the `/listings/new` route:

```tsx
        <Route
          path="/listings/:id"
          element={
            <RequirePermission permission="listing:read" message="Your role can't see listings.">
              <ListingPage />
            </RequirePermission>
          }
        />
```

- [ ] **Step 3: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS; line coverage stays at 80% or more.

- [ ] **Step 4: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web-hydra): listing page to publish, record offers and accept or reject them

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 16: web-hydra — Ready to open, opening the transaction, and the audit log

**Files:**
- Create: `apps/web-hydra/src/components/ReadyToOpen.tsx`, `ReadyToOpen.test.tsx`
- Create: `apps/web-hydra/src/pages/OpenTransactionPage.tsx`, `OpenTransactionPage.test.tsx`
- Modify: `apps/web-hydra/src/pages/TransactionsPage.tsx`, `AuditLogPage.tsx`, `AuditLogPage.test.tsx`
- Modify: `apps/web-hydra/src/audit-format.tsx`, `App.tsx`

**Interfaces:**
- Consumes: `api.readyToOpen`, `api.offer`, `api.openTransaction`, `useLoad`, the form helpers and the formats (Task 12), and `CreateFromOfferRequest`/`CreateFromOfferInput` (Task 9).
- Produces:
  - `ReadyToOpen`, a card shown on the Transactions page to `transaction:create` holders.
  - The route `/offers/:id/open`.
  - Audit labels for the new actions, and Audit log links to agents and listings.

- [ ] **Step 1: Write the failing tests**

Create `apps/web-hydra/src/components/ReadyToOpen.test.tsx`:

```tsx
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockFetch, renderAt, sampleListing, sampleOffer } from "../test-utils";
import { ReadyToOpen } from "./ReadyToOpen";

const item = (id: string, address: string) => ({
  offer: sampleOffer({ id, status: "accepted", decidedAt: "2027-01-05T15:00:00Z" }),
  listing: sampleListing({ status: "under_contract", property: { ...sampleListing().property, address } }),
});

describe("ReadyToOpen", () => {
  it("lists accepted offers without a transaction, each with Open transaction", async () => {
    mockFetch({ "GET /bff/api/offers/ready-to-open": { body: { items: [item("o-1", "12 Harbour St"), item("o-2", "3 Pine Rd")] } } });
    renderAt(<ReadyToOpen />);
    expect(await screen.findByRole("heading", { name: "Ready to open" })).toBeInTheDocument();
    expect(screen.getByText("12 Harbour St, Austin, TX 78701")).toBeInTheDocument();
    expect(screen.getAllByText("Alex Buyer · $500,000 · accepted Jan 5, 2027")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Open transaction for 3 Pine Rd, Austin, TX 78701" })).toHaveAttribute("href", "/offers/o-2/open");
  });

  it("shows nothing when there is nothing to open", async () => {
    const fetch = mockFetch({});
    const { container } = renderAt(<ReadyToOpen />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("says when it is not available, and retries", async () => {
    let fail = true;
    mockFetch({
      "GET /bff/api/offers/ready-to-open": () =>
        fail ? { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } : { body: { items: [item("o-1", "12 Harbour St")] } },
    });
    renderAt(<ReadyToOpen />);
    expect(await screen.findByText("Ready to open isn't available right now.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("12 Harbour St, Austin, TX 78701")).toBeInTheDocument();
  });
});

```

Create `apps/web-hydra/src/pages/OpenTransactionPage.test.tsx`:

```tsx
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { coordinator, mockFetch, renderAt, sampleListing, sampleOffer, sampleTransaction, signIn } from "../test-utils";
import { OpenTransactionPage } from "./OpenTransactionPage";

const accepted = {
  offer: sampleOffer({ status: "accepted", decidedAt: "2027-01-05T15:00:00Z" }),
  listing: sampleListing({ status: "under_contract" }),
};

function renderPage() {
  signIn(coordinator);
  return renderAt(
    <Routes>
      <Route path="/offers/:id/open" element={<OpenTransactionPage />} />
      <Route path="/transactions/:id" element={<p>transaction page</p>} />
    </Routes>,
    "/offers/o-1/open",
  );
}

describe("OpenTransactionPage", () => {
  it("shows the offer's facts and opens the transaction with a closing date", async () => {
    let sent: unknown;
    let key: string | null = null;
    mockFetch({
      "GET /bff/api/offers/o-1": { body: accepted },
      "POST /bff/api/transactions/from-offer": ({ body, headers }) => {
        sent = JSON.parse(String(body));
        key = new Headers(headers).get("Idempotency-Key");
        return { status: 201, body: sampleTransaction({ id: "t-9" }) };
      },
    });
    renderPage();
    expect(await screen.findByText("12 Harbour St, Austin, TX 78701")).toBeInTheDocument();
    expect(screen.getByText("Downtown")).toBeInTheDocument();
    expect(screen.getByText("Jan 5, 2027")).toBeInTheDocument();
    expect(screen.getByText("Alex Buyer · alex@example.com")).toBeInTheDocument();
    expect(screen.getByText("Sam Seller · sam@example.com")).toBeInTheDocument();
    expect(screen.getByText("Riley Agent · agent@brokerflow.example")).toBeInTheDocument();
    expect(screen.getByLabelText("Closing date")).toHaveAccessibleDescription("At least 14 days after acceptance: Jan 19, 2027 or later.");

    await userEvent.type(screen.getByLabelText("Closing date"), "2027-02-15");
    await userEvent.click(screen.getByRole("button", { name: "Open transaction" }));
    expect(await screen.findByText("transaction page")).toBeInTheDocument();
    expect(sent).toEqual({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(key).toBeTruthy();
  });

  it("refuses a closing date sooner than 14 days before sending", async () => {
    const fetch = mockFetch({ "GET /bff/api/offers/o-1": { body: accepted } });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Closing date"), "2027-01-10");
    await userEvent.click(screen.getByRole("button", { name: "Open transaction" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Closing date: Choose a date on or after Jan 19, 2027.");
    expect(fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("shows a service that could not be reached", async () => {
    mockFetch({
      "GET /bff/api/offers/o-1": { body: accepted },
      "POST /bff/api/transactions/from-offer": { status: 503, body: { error: { code: "service_unavailable", message: "Can't reach property-go right now. Try again." } } },
    });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Closing date"), "2027-02-15");
    await userEvent.click(screen.getByRole("button", { name: "Open transaction" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach property-go right now. Try again.");
  });

  it("says when the offer cannot be found", async () => {
    mockFetch({ "GET /bff/api/offers/o-1": { status: 404, body: { error: { code: "not_found", message: "offer not found" } } } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Offer not found" })).toBeInTheDocument();
  });
});
```

In `apps/web-hydra/src/pages/AuditLogPage.test.tsx`, add a test inside the existing `describe`:

```tsx
  it("links agents and listings, and names the new actions", async () => {
    mockFetch({
      "GET /bff/api/audit": {
        body: {
          items: [
            auditEntry({ eventId: "e-1", source: "property-go", action: "listing.publish", resourceType: "listing", resourceId: "l-1", details: { address: "12 Harbour St, Austin, TX 78701" } }),
            auditEntry({ eventId: "e-2", source: "backoffice-go", action: "agent.onboard", resourceType: "agent", resourceId: "a-1", details: { name: "Riley Agent", email: "agent@brokerflow.example" } }),
          ],
          page: { page: 1, pageSize: 20, total: 2 },
        },
      },
    });
    signIn(admin);
    renderAt(<AuditLogPage />, "/audit");
    expect(await screen.findByRole("link", { name: "12 Harbour St, Austin, TX 78701" })).toHaveAttribute("href", "/listings/l-1");
    expect(screen.getByRole("link", { name: "Riley Agent" })).toHaveAttribute("href", "/agents/a-1");
    expect(screen.getAllByText("Listing published").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Agent onboarded").length).toBeGreaterThan(0);
  });
```

(Import `admin`, `auditEntry`, `mockFetch`, `renderAt` and `signIn` from `../test-utils` if the file does not already. The action names also appear as filter options, hence `getAllByText`.)

Run: `npm test -w @brokerflow/web-hydra -- src/components/ReadyToOpen.test.tsx src/pages/OpenTransactionPage.test.tsx src/pages/AuditLogPage.test.tsx`
Expected: FAIL: `Failed to resolve import "./ReadyToOpen"`, and the audit test finds no listing link.

- [ ] **Step 2: Write the Ready to open card**

Create `apps/web-hydra/src/components/ReadyToOpen.tsx`:

```tsx
import { api } from "../api";
import { addressLine, formatDate, formatDollars } from "../format";
import { useLoad } from "../useLoad";
import { Button, ButtonLink, Card, hintClass, noticeClass } from "./ui";

/** Demo step 7: accepted offers that have no transaction yet, most recently accepted first. */
export function ReadyToOpen() {
  const { data, error, reload } = useLoad("ready-to-open", api.readyToOpen);

  if (error !== undefined) {
    return (
      <Card className="mb-5">
        <section aria-labelledby="ready-heading">
          <h2 id="ready-heading" className="text-lg font-semibold">
            Ready to open
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <p className={noticeClass("warning")}>Ready to open isn't available right now.</p>
            <Button size="sm" onClick={reload}>
              Retry
            </Button>
          </div>
        </section>
      </Card>
    );
  }
  if (!data || data.items.length === 0) return null;

  return (
    <Card className="mb-5">
      <section aria-labelledby="ready-heading">
        <h2 id="ready-heading" className="text-lg font-semibold">
          Ready to open
        </h2>
        <p className={hintClass}>Accepted offers that have no transaction yet.</p>
        <ul className="mt-2 divide-y divide-line">
          {data.items.map(({ offer, listing }) => {
            const address = addressLine(listing.property);
            return (
              <li key={offer.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-semibold">{address}</p>
                  <p className="text-muted">{`${offer.buyer.name} · ${formatDollars(offer.amount)} · accepted ${formatDate(offer.decidedAt)}`}</p>
                </div>
                <ButtonLink to={`/offers/${offer.id}/open`} size="sm" variant="primary">
                  Open transaction<span className="sr-only">{` for ${address}`}</span>
                </ButtonLink>
              </li>
            );
          })}
        </ul>
      </section>
    </Card>
  );
}
```

In `apps/web-hydra/src/pages/TransactionsPage.tsx`, import `ReadyToOpen` from `../components/ReadyToOpen` and render it right after the `<PageHeader ... />` element:

```tsx
      {canCreate && <ReadyToOpen />}
```

- [ ] **Step 3: Write the Open transaction page**

Create `apps/web-hydra/src/pages/OpenTransactionPage.tsx`:

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { CreateFromOfferRequest, type CreateFromOfferInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate, useParams } from "react-router";
import { api, ApiError, errorMessage, type OfferWithListing } from "../api";
import { applyServerErrors, ErrorSummary, Field, flattenErrors } from "../components/form";
import { Button, ButtonLink, Card, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { addressLine, formatDate } from "../format";
import { useLoad } from "../useLoad";

/** Every transaction closes at least this many days after the offer was accepted. */
const MIN_DAYS = 14;
const LABELS: Record<string, string> = { closingDate: "Closing date" };

/** "2027-01-05" + 14 -> "2027-01-19" (calendar days, UTC). */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Demo step 7: the coordinator opens the transaction from an accepted offer, choosing only the closing date. */
export function OpenTransactionPage() {
  const { id = "" } = useParams();
  const { data, error } = useLoad(id, () => api.offer(id));

  if (!data && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Offer not found">
        <ButtonLink to="/transactions">Back to transactions</ButtonLink>
      </EmptyState>
    );
  }
  if (!data) {
    return error !== undefined ? (
      <p role="alert" className={noticeClass("danger")}>{`Couldn't load the offer: ${errorMessage(error)}`}</p>
    ) : (
      <p className="text-muted">Loading offer…</p>
    );
  }
  if (data.offer.status !== "accepted" || !data.offer.decidedAt) {
    return (
      <EmptyState title="Not ready to open">
        <p>Only an accepted offer can become a transaction.</p>
        <ButtonLink to={`/listings/${data.listing.id}`}>Go to the listing</ButtonLink>
      </EmptyState>
    );
  }
  return <OpenForm found={data} acceptedOn={data.offer.decidedAt.slice(0, 10)} />;
}

const dt = "text-muted";
const row = "flex flex-wrap gap-x-2";

function OpenForm({ found, acceptedOn }: { found: OfferWithListing; acceptedOn: string }) {
  const { offer, listing } = found;
  const navigate = useNavigate();
  // One key per form: a retried submit opens one transaction.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string>();
  const [focusKey, setFocusKey] = useState(0);
  const earliest = addDays(acceptedOn, MIN_DAYS);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateFromOfferInput, unknown, CreateFromOfferRequest>({
    resolver: zodResolver(CreateFromOfferRequest),
    shouldFocusError: false,
    defaultValues: { offerId: offer.id, closingDate: "" },
  });
  const problems = flattenErrors(errors);

  const onValid = async (values: CreateFromOfferRequest) => {
    setFormError(undefined);
    if (values.closingDate < earliest) {
      setError("closingDate", { type: "min", message: `Choose a date on or after ${formatDate(earliest)}.` });
      setFocusKey((n) => n + 1);
      return;
    }
    try {
      const transaction = await api.openTransaction(values, idempotencyKey);
      navigate(`/transactions/${transaction.id}`);
    } catch (err) {
      setFormError(applyServerErrors(err, ["closingDate"], setError));
      setFocusKey((n) => n + 1);
    }
  };
  const onInvalid = () => {
    setFormError(undefined);
    setFocusKey((n) => n + 1);
  };

  const party = (p: { name: string; email?: string }) => (p.email ? `${p.name} · ${p.email}` : p.name);

  return (
    <>
      <PageHeader
        back={{ to: "/transactions", label: "Transactions" }}
        title="Open transaction"
        description="The transaction copies the offer's facts and gets the usual six milestones."
      />
      <ErrorSummary problems={problems} formError={formError} labels={LABELS} action="open the transaction" focusKey={focusKey} />

      <Card className="mb-5">
        <section aria-labelledby="offer-heading">
          <h2 id="offer-heading" className="mb-3 text-lg font-semibold">
            From the accepted offer
          </h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className={row}>
              <dt className={dt}>Property</dt>
              <dd>{addressLine(listing.property)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Office</dt>
              <dd>{listing.agent.office}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Offer accepted</dt>
              <dd>{formatDate(acceptedOn)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Buyer</dt>
              <dd>{party(offer.buyer)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Seller</dt>
              <dd>{party(listing.seller)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Listing agent</dt>
              <dd>{party(listing.agent)}</dd>
            </div>
          </dl>
        </section>
      </Card>

      <form onSubmit={handleSubmit(onValid, onInvalid)} noValidate>
        <Card className="mb-5">
          <Field
            field="closingDate"
            label="Closing date"
            error={problems.find((p) => p.field === "closingDate")?.message}
            hint={`At least ${MIN_DAYS} days after acceptance: ${formatDate(earliest)} or later.`}
            className="max-w-xs"
          >
            {(control) => <input {...register("closingDate")} {...control} type="date" min={earliest} />}
          </Field>
        </Card>
        <div className="flex justify-end gap-2">
          <ButtonLink to="/transactions" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Opening…" : "Open transaction"}
          </Button>
        </div>
      </form>
    </>
  );
}
```

In `apps/web-hydra/src/App.tsx`, import `OpenTransactionPage` and add after the `/listings/:id` route:

```tsx
        <Route
          path="/offers/:id/open"
          element={
            <RequirePermission permission="transaction:create" message="Your role can't open new transactions.">
              <OpenTransactionPage />
            </RequirePermission>
          }
        />
```

- [ ] **Step 4: Name the new actions and link the new resources in the audit log**

In `apps/web-hydra/src/audit-format.tsx`, add to `ACTIONS`:

```ts
  "agent.onboard": { label: "Agent onboarded", done: "onboarded", attempt: "tried to onboard" },
  "license.verify": { label: "License verified", done: "verified the license of", attempt: "tried to verify the license of" },
  "license.reject": { label: "License rejected", done: "rejected the license of", attempt: "tried to reject the license of" },
  "license.update": { label: "License corrected", done: "corrected the license of", attempt: "tried to correct the license of" },
  "listing.register": { label: "Property registered", done: "registered", attempt: "tried to register" },
  "listing.publish": { label: "Listing published", done: "published", attempt: "tried to publish" },
  "offer.record": { label: "Offer recorded", done: "recorded an offer on", attempt: "tried to record an offer on" },
  "offer.accept": { label: "Offer accepted", done: "accepted an offer on", attempt: "tried to accept an offer on" },
  "offer.reject": { label: "Offer rejected", done: "rejected an offer on", attempt: "tried to reject an offer on" },
  "agent.read": { label: "Agents viewed", done: "viewed agents", attempt: "tried to view agents" },
  "listing.read": { label: "Listings viewed", done: "viewed listings", attempt: "tried to view listings" },
  "listing.write": { label: "Listing changed", done: "changed a listing", attempt: "tried to change a listing" },
```

In `apps/web-hydra/src/pages/AuditLogPage.tsx`, replace `Resource` with:

```tsx
function Resource({ entry }: { entry: AuditEntry }) {
  const id = entry.resourceId;
  if (entry.resourceType === "transaction" && id) {
    return <Link to={`/transactions/${id}`}>{entry.details.address ?? `Transaction ${id.slice(0, 8)}`}</Link>;
  }
  if (entry.resourceType === "listing" && id) {
    return <Link to={`/listings/${id}`}>{entry.details.address ?? `Listing ${id.slice(0, 8)}`}</Link>;
  }
  if (entry.resourceType === "agent" && id) {
    return <Link to={`/agents/${id}`}>{entry.details.name ?? `Agent ${id.slice(0, 8)}`}</Link>;
  }
  return <span>{entry.resourceType}</span>;
}
```

- [ ] **Step 5: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS; line coverage stays at 80% or more.

- [ ] **Step 6: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web-hydra): Ready to open, opening a transaction from an offer, and audit labels for the new actions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 17: Stack tests — integration and Cypress for demo steps 1–7

**Files:**
- Modify: `tests/integration/src/client.ts`, `tests/integration/src/permissions.test.ts`
- Create: `tests/integration/src/listings.test.ts`
- Create: `tests/cypress/cypress/support/demo.ts`
- Create: `tests/cypress/cypress/e2e/agents.cy.ts`, `tests/cypress/cypress/e2e/listing-to-transaction.cy.ts`

**Interfaces:**
- Consumes: the REST routes from Tasks 10–11 and the pages from Tasks 12–16, on the running compose stack. The gateway is at `http://127.0.0.1:8081`; the web server is at `http://127.0.0.1:8080`.
- Produces:
  - In `client.ts`: `isoDate`, `officeId(name)`, `newAgent(officeId)`, `newListing(agentEmail)`, `RILEY` and `ensureRileyVerified()`.
  - In Cypress `support/demo.ts`: `apiLogin`, `apiLogout`, `switchUser`, `ensureRileyVerified` and `onboardByApi`.

Riley (`agent@brokerflow.example`) is a demo user, but has no agent record until someone onboards them. `ensureRileyVerified` does demo steps 1–2 over the API only if they have not been done. Repeated runs therefore keep one Riley, with the fixed license number `TX-0600001`. Every other agent a test makes has a unique email and license number.

- [ ] **Step 1: Add the stack test helpers**

In `tests/integration/src/client.ts`, change `const isoDate = ...` to `export const isoDate = ...`, add `Agent` and `AgentPage` to the type import from `@brokerflow/api-contracts`, and append:

```ts
/** Riley, the demo agent: a sign-in, and an agent record once onboarded (demo step 1). */
export const RILEY = { name: "Riley Agent", email: "agent@brokerflow.example" };

/** A seeded office's id, by name ("Downtown", "Uptown", "Waterfront"). */
export async function officeId(name: string): Promise<string> {
  const res = await gateway<{ items: { id: string; name: string }[] }>("/offices", { token: await tokenFor("office") });
  const office = res.body.items.find((o) => o.name === name);
  if (!office) throw new Error(`no office named ${name}`);
  return office.id;
}

/** An onboarding body with a name, email and license number unique to this run. */
export function newAgent(office: string) {
  const tag = randomUUID().slice(0, 8);
  return {
    name: `Ira Agent ${tag}`,
    email: `ira-${tag}@example.com`,
    officeId: office,
    license: { state: "TX", number: `TX-${tag.toUpperCase()}`, expiresOn: isoDate(new Date(Date.now() + 365 * 24 * 3600 * 1000)) },
  };
}

/** A register-property body with an address unique to this run. */
export function newListing(agentEmail: string) {
  return {
    address: `${Math.floor(Math.random() * 900 + 100)} Listing Lane ${randomUUID().slice(0, 8)}`,
    city: "Austin",
    state: "TX",
    postalCode: "78701",
    type: "single_family",
    bedrooms: 3,
    bathrooms: 2,
    sellerName: "Sam Seller",
    sellerEmail: "sam@example.com",
    listPrice: 512000,
    agentEmail,
  };
}

/** Riley onboarded at Downtown with a verified license: demo steps 1-2, done once per stack. */
export async function ensureRileyVerified(): Promise<Agent> {
  const office = await tokenFor("office");
  const found = await gateway<AgentPage>(`/agents?q=${encodeURIComponent(RILEY.email)}`, { token: office });
  let agent = found.body.items.find((a) => a.email === RILEY.email);
  if (!agent) {
    const res = await gateway<Agent>("/agents", {
      token: office,
      body: { ...RILEY, officeId: await officeId("Downtown"), license: { state: "TX", number: "TX-0600001", expiresOn: "2030-12-31" } },
    });
    if (res.status !== 201) throw new Error(`onboarding Riley: ${res.status} ${JSON.stringify(res.body)}`);
    agent = res.body;
  }
  if (agent.license.status === "rejected") {
    const license = { state: agent.license.state, number: agent.license.number, expiresOn: "2030-12-31" };
    agent = (await gateway<Agent>(`/agents/${agent.id}/license`, { token: office, method: "PUT", body: license })).body;
  }
  if (agent.license.status === "pending") {
    agent = (await gateway<Agent>(`/agents/${agent.id}/license/verify`, { token: await tokenFor("broker"), body: {} })).body;
  }
  if (!agent.mayList) throw new Error(`Riley may not list: ${JSON.stringify(agent)}`);
  return agent;
}
```

In `tests/integration/src/permissions.test.ts`, add to `ROUTES`:

```ts
  { method: "GET", path: "/agents", permission: "agent:read" },
  { method: "GET", path: "/listings", permission: "listing:read" },
  { method: "GET", path: "/offers/ready-to-open", permission: "transaction:create" },
```

- [ ] **Step 2: Write the integration test for steps 1–7**

Create `tests/integration/src/listings.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import type { Agent, AuditEntry, Listing, ReadyToOpen, Transaction } from "@brokerflow/api-contracts";
import { ensureRileyVerified, gateway, isoDate, newAgent, newListing, officeId, RILEY, tokenFor } from "./client.js";

/** Polls until probe returns a value: the outbox relay delivers within about a second. */
async function eventually<T>(probe: () => Promise<T | undefined>, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`not seen within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const days = (n: number) => isoDate(new Date(Date.now() + n * 24 * 3600 * 1000));

async function onboard(): Promise<Agent> {
  const res = await gateway<Agent>("/agents", { token: await tokenFor("office"), body: newAgent(await officeId("Uptown")) });
  expect(res.status).toBe(201);
  return res.body;
}

describe("agents (demo steps 1-2)", () => {
  it("onboards an agent pending the broker's decision", async () => {
    const agent = await onboard();
    expect(agent).toMatchObject({ status: "onboarding", mayList: false, office: { name: "Uptown" }, license: { status: "pending" } });
    const read = await gateway<Agent>(`/agents/${agent.id}`, { token: await tokenFor("broker") });
    expect(read.body.license.number).toBe(agent.license.number);
  });

  it("keeps onboarding and verifying apart", async () => {
    const agent = await onboard();
    const brokerOnboards = await gateway("/agents", { token: await tokenFor("broker"), body: newAgent(await officeId("Uptown")) });
    expect(brokerOnboards.status).toBe(403);
    const managerVerifies = await gateway(`/agents/${agent.id}/license/verify`, { token: await tokenFor("office"), body: {} });
    expect(managerVerifies.status).toBe(403);
  });

  it("refuses a second agent with the same email, on the email field", async () => {
    const agent = await onboard();
    const again = await gateway("/agents", { token: await tokenFor("office"), body: { ...newAgent(await officeId("Uptown")), email: agent.email } });
    expect(again.status).toBe(400);
    expect(again.body.error.fields).toEqual([{ field: "email", message: "An agent with this email is already onboarded." }]);
  });

  it("a rejected license is corrected, then verified", async () => {
    const agent = await onboard();
    const broker = await tokenFor("broker");
    const rejected = await gateway<Agent>(`/agents/${agent.id}/license/reject`, { token: broker, body: { reason: "Number does not match the state register" } });
    expect(rejected.body.license).toMatchObject({ status: "rejected", rejectionReason: "Number does not match the state register", decidedBy: "u-broker" });

    const corrected = await gateway<Agent>(`/agents/${agent.id}/license`, {
      token: await tokenFor("office"),
      method: "PUT",
      body: { state: "TX", number: `${agent.license.number}-2`, expiresOn: agent.license.expiresOn },
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.license.status).toBe("pending");

    const verified = await gateway<Agent>(`/agents/${agent.id}/license/verify`, { token: broker, body: {} });
    expect(verified.body).toMatchObject({ status: "active", mayList: true, license: { status: "verified" } });
    const twice = await gateway(`/agents/${agent.id}/license/verify`, { token: broker, body: {} });
    expect(twice.status).toBe(409);
  });
});

describe("listing to transaction (demo steps 3-7)", () => {
  it("publishing waits for a verified license", async () => {
    const agent = await onboard();
    const office = await tokenFor("office");
    const draft = await gateway<Listing>("/listings", { token: office, body: newListing(agent.email) });
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ status: "draft", agent: { agentId: agent.id, office: "Uptown" } });

    const refused = await gateway(`/listings/${draft.body.id}/publish`, { token: office, body: {} });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(`${agent.name}'s license is not verified.`);

    await gateway(`/agents/${agent.id}/license/verify`, { token: await tokenFor("broker"), body: {} });
    const published = await gateway<Listing>(`/listings/${draft.body.id}/publish`, { token: office, body: {} });
    expect(published.status).toBe(200);
    expect(published.body.status).toBe("active");
  });

  it("an agent sees only their own listings", async () => {
    await ensureRileyVerified();
    const other = await onboard();
    const theirs = await gateway<Listing>("/listings", { token: await tokenFor("office"), body: newListing(other.email) });
    const riley = await tokenFor("agent");
    expect((await gateway(`/listings/${theirs.body.id}`, { token: riley })).status).toBe(404);
    const refused = await gateway("/listings", { token: riley, body: newListing(other.email) });
    expect(refused.status).toBe(400);
    expect(refused.body.error.fields).toEqual([{ field: "agentEmail", message: "You can only list your own properties." }]);
  });

  it("an agent lists, accepts an offer, and the coordinator opens the transaction once", async () => {
    await ensureRileyVerified();
    const riley = await tokenFor("agent");
    const body = newListing(RILEY.email);
    const draft = (await gateway<Listing>("/listings", { token: riley, body })).body;
    expect((await gateway(`/listings/${draft.id}/publish`, { token: riley, body: {} })).status).toBe(200);

    const offer = (buyerName: string, amount: number) => gateway<Listing>(`/listings/${draft.id}/offers`, { token: riley, body: { buyerName, buyerEmail: "alex@example.com", amount } });
    await offer("Blake Buyer", 505000);
    const withOffers = (await offer("Alex Buyer", 500000)).body;
    expect(withOffers.offers.map((o) => o.buyer.name)).toEqual(["Alex Buyer", "Blake Buyer"]);
    const alex = withOffers.offers[0]!;

    const accepted = await gateway<Listing>(`/offers/${alex.id}/accept`, { token: riley, body: {} });
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe("under_contract");
    expect(accepted.body.offers.find((o) => o.buyer.name === "Blake Buyer")).toMatchObject({ status: "rejected", decisionReason: "Another offer was accepted" });

    const coordinator = await tokenFor("coordinator");
    const ready = await gateway<ReadyToOpen>("/offers/ready-to-open", { token: coordinator });
    expect(ready.body.items.map((i) => i.offer.id)).toContain(alex.id);

    const tooSoon = await gateway("/transactions/from-offer", { token: coordinator, body: { offerId: alex.id, closingDate: days(7) } });
    expect(tooSoon.status).toBe(400);
    expect(tooSoon.body.error.fields.map((f: { field: string }) => f.field)).toEqual(["closingDate"]);

    const opened = await gateway<Transaction>("/transactions/from-offer", { token: coordinator, body: { offerId: alex.id, closingDate: days(30) } });
    expect(opened.status).toBe(201);
    expect(opened.body).toMatchObject({
      propertyAddress: `${body.address}, Austin, TX 78701`,
      office: "Downtown",
      acceptedDate: days(0),
      closingDate: days(30),
      offerId: alex.id,
    });
    expect(opened.body.parties.map((p) => p.role).sort()).toEqual(["buyer", "listing_agent", "seller"]);
    expect(opened.body.milestones).toHaveLength(6);

    const again = await gateway<Transaction>("/transactions/from-offer", { token: coordinator, body: { offerId: alex.id, closingDate: days(40) } });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(opened.body.id);
    const after = await gateway<ReadyToOpen>("/offers/ready-to-open", { token: coordinator });
    expect(after.body.items.map((i) => i.offer.id)).not.toContain(alex.id);

    // Riley is the listing agent, so the transaction is theirs to see.
    expect((await gateway(`/transactions/${opened.body.id}`, { token: riley })).status).toBe(200);

    const activity = await eventually(async () => {
      const res = await gateway<{ items: AuditEntry[] }>(`/transactions/${opened.body.id}/activity`, { token: coordinator });
      return res.body.items?.length ? res.body.items : undefined;
    });
    expect(activity[0]).toMatchObject({ action: "transaction.create", actorId: "u-coordinator", details: { offerId: alex.id } });
  });

  it("only an accepted offer becomes a transaction", async () => {
    await ensureRileyVerified();
    const riley = await tokenFor("agent");
    const draft = (await gateway<Listing>("/listings", { token: riley, body: newListing(RILEY.email) })).body;
    await gateway(`/listings/${draft.id}/publish`, { token: riley, body: {} });
    const received = (await gateway<Listing>(`/listings/${draft.id}/offers`, { token: riley, body: { buyerName: "Alex Buyer", amount: 480000 } })).body.offers[0]!;
    const res = await gateway("/transactions/from-offer", { token: await tokenFor("coordinator"), body: { offerId: received.id, closingDate: days(30) } });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("Only an accepted offer can become a transaction.");
  });
});
```

- [ ] **Step 3: Add the Cypress helpers**

Create `tests/cypress/cypress/support/demo.ts`:

```ts
// Demo steps done over the web server's API, for tests that start further along the flow.
interface AgentRecord {
  id: string;
  name: string;
  email: string;
  license: { state: string; number: string; expiresOn: string; status: string };
}

const RILEY = { name: "Riley Agent", email: "agent@brokerflow.example" };

/** Signs in for cy.request (the session cookie) without the login page. */
export function apiLogin(username: string) {
  return cy.env(["DEMO_USER_PASSWORD"], { log: false }).then(({ DEMO_USER_PASSWORD: password }) => {
    cy.request({ method: "POST", url: "/bff/login", body: { username, password: String(password) }, log: false });
  });
}

export function apiLogout() {
  return cy.request("POST", "/bff/logout");
}

/**
 * Signs out from the Transactions list and signs in as someone else: the next sign-in returns to the page
 * the last user was on, and every role can open the list.
 */
export function switchUser(username: string) {
  cy.get('nav[aria-label="Main"]').contains("a", "Transactions").click();
  cy.contains("h1", "Transactions");
  cy.logout();
  cy.login(username);
}

/** An onboarded agent with a pending license, unique to this run, as the office manager. */
export function onboardByApi(): Cypress.Chainable<AgentRecord> {
  const tag = Date.now().toString(36);
  apiLogin("office");
  return cy
    .request<{ items: { id: string; name: string }[] }>("/bff/api/offices")
    .then(({ body }) =>
      cy.request<AgentRecord>("POST", "/bff/api/agents", {
        name: `Ira Agent ${tag}`,
        email: `ira-${tag}@example.com`,
        officeId: body.items.find((o) => o.name === "Uptown")!.id,
        license: { state: "TX", number: `TX-${tag.toUpperCase()}`, expiresOn: "2030-12-31" },
      }),
    )
    .then(({ body }) => apiLogout().then(() => body));
}

/** Riley onboarded at Downtown with a verified license (demo steps 1-2), unless already so. */
export function ensureRileyVerified() {
  apiLogin("office");
  cy.request<{ items: AgentRecord[] }>(`/bff/api/agents?q=${encodeURIComponent(RILEY.email)}`)
    .then(({ body }) => {
      const found = body.items.find((a) => a.email === RILEY.email);
      if (found) return cy.wrap(found);
      return cy
        .request<{ items: { id: string; name: string }[] }>("/bff/api/offices")
        .then(({ body: offices }) =>
          cy.request<AgentRecord>("POST", "/bff/api/agents", {
            ...RILEY,
            officeId: offices.items.find((o) => o.name === "Downtown")!.id,
            license: { state: "TX", number: "TX-0600001", expiresOn: "2030-12-31" },
          }),
        )
        .its("body");
    })
    .then((agent: AgentRecord) => {
      if (agent.license.status !== "rejected") return cy.wrap(agent);
      const { state, number } = agent.license;
      return cy.request<AgentRecord>("PUT", `/bff/api/agents/${agent.id}/license`, { state, number, expiresOn: "2030-12-31" }).its("body");
    })
    .then((agent: AgentRecord) => {
      apiLogout();
      if (agent.license.status !== "pending") return;
      apiLogin("broker");
      cy.request("POST", `/bff/api/agents/${agent.id}/license/verify`, {});
      apiLogout();
    });
}
```

- [ ] **Step 4: Write the Cypress tests**

Create `tests/cypress/cypress/e2e/agents.cy.ts`:

```ts
import { switchUser } from "../support/demo";

// Demo steps 1-2: the office manager onboards, the managing broker decides on the license.
describe("agents", () => {
  it("onboard, reject, correct and verify a license", () => {
    const tag = Date.now().toString(36);
    const name = `Morgan Agent ${tag}`;

    cy.login("office");
    cy.get('nav[aria-label="Main"]').contains("a", "Agents").click();
    cy.contains("a", "Onboard agent").click();
    cy.get("#f-name").type(name);
    cy.get("#f-email").type(`morgan-${tag}@example.com`);
    cy.get("#f-officeId").select("Downtown (Central)");
    cy.get("#f-license-state").type("TX");
    cy.get("#f-license-number").type(`TX-${tag.toUpperCase()}`);
    cy.get("#f-license-expiresOn").type("2030-12-31");
    cy.contains("button", "Onboard agent").click();
    cy.contains("h1", name);
    cy.contains("Onboarding");
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Pending");
    cy.location("pathname").as("agentPage");

    switchUser("broker");
    cy.get("@agentPage").then((path) => cy.visit(String(path)));
    cy.contains("button", "Reject").click();
    cy.get('input[id$="-reason"]').type("Number does not match the state register");
    cy.contains("button", "Reject license").click();
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Rejected").and("contain", "Number does not match the state register");

    switchUser("office");
    cy.get("@agentPage").then((path) => cy.visit(String(path)));
    cy.contains("button", "Verify").should("not.exist");
    cy.contains("button", "Correct license").click();
    cy.get("#f-number").clear().type(`TX-${tag.toUpperCase()}-2`);
    cy.contains("button", "Save and send for verification").click();
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Pending");

    switchUser("broker");
    cy.get("@agentPage").then((path) => cy.visit(String(path)));
    cy.contains("button", "Verify").click();
    cy.get('section[aria-labelledby="license-heading"]').should("contain", "Verified").and("contain", "by Taylor Broker");
    cy.contains("May publish listings").next().should("have.text", "Yes");
  });

  it("finds agents by name and status", () => {
    cy.login("broker");
    cy.get('nav[aria-label="Main"]').contains("a", "Agents").click();
    cy.get("#agents-status").select("Active");
    cy.contains("button", "Apply").click();
    cy.location("search").should("contain", "status=active");
    cy.contains("a", "Onboard agent").should("not.exist");
  });
});
```

Create `tests/cypress/cypress/e2e/listing-to-transaction.cy.ts`:

```ts
import { isoDate } from "../support/dates";
import { ensureRileyVerified, onboardByApi, switchUser } from "../support/demo";

// Demo steps 3-7: an agent lists a property, publishes it, accepts an offer, and the coordinator opens the transaction.
describe("listing to transaction", () => {
  before(() => ensureRileyVerified());

  it("takes a listing from draft to an open transaction", () => {
    const street = `${Date.now() % 100000} Demo Street`;
    const line = `${street}, Austin, TX 78701`;

    cy.login("agent");
    cy.get('nav[aria-label="Main"]').contains("a", "Listings").click();
    cy.contains("a", "Register property").click();
    cy.contains("Riley Agent (agent@brokerflow.example)");
    cy.get("#f-address").type(street);
    cy.get("#f-city").type("Austin");
    cy.get("#f-state").type("TX");
    cy.get("#f-postalCode").type("78701");
    cy.get("#f-type").select("Single family");
    cy.get("#f-bedrooms").type("3");
    cy.get("#f-bathrooms").type("2");
    cy.get("#f-sellerName").type("Sam Seller");
    cy.get("#f-listPrice").type("512000");
    cy.contains("button", "Save draft").click();
    cy.contains("h1", line);
    cy.contains("Draft");

    cy.contains("button", "Publish").click();
    cy.contains("Active");

    cy.get("#f-buyerName").type("Blake Buyer");
    cy.get("#f-amount").type("505000");
    cy.contains("button", "Record offer").click();
    cy.get('section[aria-labelledby="offers-heading"] li').should("have.length", 1);
    cy.get("#f-buyerName").type("Alex Buyer");
    cy.get("#f-amount").type("500000");
    cy.contains("button", "Record offer").click();
    cy.get('section[aria-labelledby="offers-heading"] li').should("have.length", 2);

    cy.contains("button", "Accept Alex Buyer's offer").click();
    cy.get('[role="status"]').should("contain", "Offer accepted. The listing is under contract; a coordinator can now open the transaction.");
    cy.contains("Under contract");
    cy.contains('section[aria-labelledby="offers-heading"] li', "Blake Buyer").should("contain", "Reason: Another offer was accepted");

    switchUser("coordinator");
    cy.contains("h2", "Ready to open");
    cy.contains("a", `Open transaction for ${line}`).click();
    cy.contains("h1", "Open transaction");
    cy.contains(line);
    cy.get("#f-closingDate").type(isoDate(30));
    cy.contains("button", "Open transaction").click();
    cy.contains("h1", line);
    cy.get('ol[aria-label="Milestones"] > li').should("have.length", 6);

    cy.get('nav[aria-label="Main"]').contains("a", "Transactions").click();
    cy.contains("h1", "Transactions");
    cy.contains("a", `Open transaction for ${line}`).should("not.exist");
  });

  it("refuses to publish while the agent's license is not verified", () => {
    onboardByApi().then((agent) => {
      const street = `${Date.now() % 100000} Pending Way`;
      cy.login("office");
      cy.get('nav[aria-label="Main"]').contains("a", "Listings").click();
      cy.contains("a", "Register property").click();
      cy.get("#f-agentEmail").select(`${agent.name} (Uptown)`);
      cy.get("#f-address").type(street);
      cy.get("#f-city").type("Austin");
      cy.get("#f-state").type("TX");
      cy.get("#f-postalCode").type("78701");
      cy.get("#f-sellerName").type("Sam Seller");
      cy.get("#f-listPrice").type("400000");
      cy.contains("button", "Save draft").click();
      cy.contains("h1", street);
      cy.contains("button", "Publish").click();
      cy.get('[role="alert"]').should("have.text", `Can't publish: ${agent.name}'s license is not verified.`);
      cy.contains("Draft");
    });
  });
});
```

- [ ] **Step 5: Lint the test packages**

Run: `npm run lint -w @brokerflow/tests-cypress && npm run lint -w @brokerflow/tests-integration`
Expected: no errors.

- [ ] **Step 6: Build and start the stack, then run the stack tests**

Run: `source "…/env.sh" && npm run build && npm run stack:up && npm run stack:ps`
Expected: every service healthy, including backoffice-go, property-go and transaction-go on their new migrations.

Run: `npm run test:integration`
Expected: PASS, including `listings.test.ts` and the three new permission routes for every role.

Run: `npm run e2e -w @brokerflow/tests-cypress`
Expected: PASS, including `agents.cy.ts` and `listing-to-transaction.cy.ts`. The specs from earlier slices still pass, including `roles.cy.ts` with the longer navigation.

- [ ] **Step 7: Commit**

```bash
git add tests/integration/src tests/cypress/cypress
git commit -m "test: stack and Cypress tests for demo steps 1-7

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 18: ADR-010, the runbook and the README

**Files:**
- Create: `docs/adr/ADR-010-agents-listings-cross-service-reads.md`
- Modify: `docs/runbook.md` (Signing in, Checking it works, Audit trail, a new "Demo: steps 1–7" section)
- Modify: `README.md` (Demo users, the services table, the ADR list)

**Interfaces:**
- Consumes: everything from Tasks 1–17, as built.
- Produces: documentation only.

- [ ] **Step 1: Write ADR-010**

Create `docs/adr/ADR-010-agents-listings-cross-service-reads.md`:

```markdown
# ADR-010: Agents, listings and reads between services

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Demo steps 1–7 of the requirements doc take an agent from onboarding to an open transaction:

1. The office manager onboards the agent with their license.
2. The managing broker verifies or rejects the license.
3. The agent registers a property.
4. The agent publishes the listing.
5. Offers are recorded on it.
6. One offer is accepted.
7. The coordinator opens the transaction.

The facts live in three services: agents and licenses in backoffice-go, listings and offers in property-go, transactions in transaction-go. Two steps need another service's facts at the moment they happen:

- Publishing needs to know that the listing agent's license is verified and unexpired.
- Opening the transaction needs the accepted offer, its listing and its parties.

The demo users (ADR-004) are sign-ins held by the gateway, not agent records.

## Decision

- **Agents are records, linked to sign-ins by email.**
  - backoffice-go owns agents, offices and licenses. One license per agent, unique per state and number.
  - An agent signs in with the email on their record. `GET /agents/me` finds that record with `findAgentByEmail`.
  - Riley, the demo agent, has no record until the office manager onboards them.
- **Separation of duties.**
  - Onboarding and correcting a license need `agent:onboard` (office manager).
  - Verifying or rejecting a license needs `license:verify` (managing broker).
  - No role has both. Admin stays read-only.
  - A rejected license keeps its reason. Correcting it makes it Pending again, for the broker to decide.
- **Listings copy what they show.**
  - At registration, property-go copies the agent's name, email and office from backoffice-go, so reading a listing calls nothing else.
  - An agent's own scope is the listing's agent email.
- **Synchronous reads over Thrift, at the moment of the decision.**
  - property-go's `publishListing` calls backoffice-go's `findAgentByEmail` before its database transaction opens. It refuses with `common.Conflict` and the reason, such as "Riley Agent's license is not verified."
  - transaction-go's `createTransactionFromOffer` calls property-go's `getOffer` the same way. It refuses with Conflict unless the offer is accepted.
  - Each caller has a 2-second timeout. When the other service cannot be reached, it throws the new `common.Unavailable { message, dependency }`. The gateway answers that with 503 `service_unavailable`: "Can't reach property-go right now. Try again."
- **One transaction per offer.**
  - `transactions.offer_id` is unique. A second request for the same offer returns the existing transaction: 201 when created, 200 when it was already open.
  - The REST call also takes an `Idempotency-Key` (ADR-005).
  - The transaction copies the offer's facts:
    - the one-line address;
    - the agent's office;
    - the acceptance day (UTC) as the accepted date;
    - buyer, seller and listing agent as its parties.
  - The coordinator chooses only the closing date, at least 14 days after acceptance.
- **Ready to open is composed by the gateway.** It takes property-go's 100 most recently accepted offers (`listAcceptedOffers`), asks transaction-go which already have a transaction (`transactionsForOffers`), and lists the rest.
- **Money.** Thrift carries cents (`Money.amountMinor`, i64); REST carries whole dollars up to 100,000,000. The gateway converts.
- **Audit.** backoffice-go and property-go record their changes through the same outbox and relay as transaction-go (ADR-009).

## Consequences

- Publishing needs backoffice-go to be up, and opening a transaction needs property-go. Each refuses cleanly, naming the missing service; nothing is half done. Reads of listings and transactions need neither.
- The check happens once, at publishing. A license that expires or is rejected later does not unpublish a listing. Renaming an agent would leave older listings with the old name; nothing renames agents yet.
- The read between services is a request, not an event. With Kafka (the requirements doc's "Future Kafka Extension"), property-go could keep its own copy of license states from backoffice-go's events instead of asking.
- Ready to open is not paged. Accepted offers beyond the newest 100 wait until newer ones are opened.
```

- [ ] **Step 2: Update the runbook**

In `docs/runbook.md`:

Replace the "Signing in" table with:

```markdown
| Username | Role | Can do |
|---|---|---|
| `coordinator` | Transaction coordinator | Read all transactions, open transactions (also from accepted offers), complete milestones; read listings |
| `agent` | Agent | Read and open only transactions that name them as buyer's or listing agent; register, publish and take offers on their own listings |
| `compliance` | Compliance reviewer | Read all transactions; Audit log |
| `finance` | Finance | Read all transactions |
| `office` | Office manager | Read all transactions; onboard agents and correct licenses; all listings; System status |
| `broker` | Managing broker | Read all transactions; verify or reject licenses; all listings; System status; Audit log |
| `admin` | Administrator | Read all transactions, agents and listings; System status; Audit log |
```

After the "Checking it works" section, add:

````markdown
## Demo: steps 1–7

From agent onboarding to an open transaction. Sign in at http://127.0.0.1:8080; each step names the user.

1. **`office`**, Agents → **Onboard agent**: Riley Agent, `agent@brokerflow.example`, Downtown, license `TX` / `TX-0600001` with a future expiry. Riley is Onboarding with a Pending license.
2. **`broker`**, Agents → Riley → **Verify**. Riley is Active. To show the other path, reject with a reason first. The office manager then sees **Correct license**, and the corrected license comes back to the broker as Pending.
3. **`agent`**, Listings → **Register property**. The listing agent is fixed to Riley. The listing is a Draft.
4. **`agent`**, the listing → **Publish**. While Riley's license is not verified, the page says why it can't be published, and nothing changes.
5. **`agent`**, the listing → **Record offer**, twice.
6. **`agent`**, **Accept** one offer. The listing is Under contract and the other offer is Rejected ("Another offer was accepted").
7. **`coordinator`**, Transactions → **Ready to open** → **Open transaction**. Choose a closing date at least 14 days after acceptance. The transaction opens with six milestones and the buyer, seller and listing agent. Riley sees it under their own scope.

Every step is in **Audit log** (`broker`, `compliance`, `admin`): agent onboarded, license verified, property registered, listing published, offers recorded and accepted, transaction opened.

If publishing or opening says "Can't reach backoffice-go (or property-go) right now", that service is down:
check `npm run stack:ps` and `podman compose logs backoffice-go`. Nothing was changed; try again once it is
healthy.

Over the API, with a token from `POST /api/v3/auth/login`:

| Step | Call |
|---|---|
| 1 | `POST /api/v3/agents` `{ name, email, officeId, license: { state, number, expiresOn } }` (`GET /api/v3/offices` for ids) |
| 2 | `POST /api/v3/agents/{id}/license/verify`, or `.../reject` `{ reason }`; `PUT /api/v3/agents/{id}/license` to correct |
| 3 | `POST /api/v3/listings` `{ address, city, state, postalCode, type, sellerName, listPrice, agentEmail, ... }` |
| 4 | `POST /api/v3/listings/{id}/publish` |
| 5 | `POST /api/v3/listings/{id}/offers` `{ buyerName, buyerEmail?, amount }` (whole dollars) |
| 6 | `POST /api/v3/offers/{id}/accept`, or `.../reject` `{ reason? }` |
| 7 | `GET /api/v3/offers/ready-to-open`, then `POST /api/v3/transactions/from-offer` `{ offerId, closingDate }` |
````

In the "Audit trail" section, change the first bullet to:

```markdown
- **Where events come from.** transaction-go, backoffice-go and property-go each write a change's event to
  their own `audit_outbox` table (in their own schema) in the same database transaction, and their relays
  hand the events to compliance-node within about a second. The gateway sends sign-ins, refreshes,
  sign-outs, refused requests and failed changes itself.
```

In the "Rejected events" bullet, after the `psql` command add: "(use `backoffice.audit_outbox` or `property.audit_outbox` for those services)". In "The backlog keeps growing", change "transaction-go logs" to "each service's relay logs".

In "Checking it works", update the integration test count comment to the number `npm run test:integration` reports in Task 17.

- [ ] **Step 3: Update the README**

In `README.md`, replace the "Demo users" table with the same table as the runbook's "Signing in". In the services table, change the last column for these two rows:

```markdown
| `services/backoffice-go` | Go | 9105 | `backoffice` | Health; offices, agents, licenses (onboard, verify, reject, correct); teams |
| `services/property-go` | Go | 9106 | `property` | Health; properties, listings (draft, publish), offers (record, accept, reject); showings |
```

Fix the transaction-go row's schema name from `transaction` to `transactions` (the runbook's "Database layout" has it right). Rename the last column header from "Phase 1" to "Owns". Add item 9, ADR-009, to the ADR list if it is missing, and add:

```markdown
10. [agents, listings and reads between services](docs/adr/ADR-010-agents-listings-cross-service-reads.md)
```

After the Quick start paragraph that names the demo users, add: "To walk through demo steps 1–7 (onboarding an agent to opening a transaction), see the runbook's [Demo: steps 1–7](docs/runbook.md#demo-steps-17)."

- [ ] **Step 4: Check the links**

Run: `grep -n "ADR-010\|#demo-steps-17" README.md docs/runbook.md docs/adr/ADR-010-agents-listings-cross-service-reads.md`
Expected: the README links ADR-010 and the runbook anchor. The runbook has the `## Demo: steps 1–7` heading, which GitHub anchors as `#demo-steps-17`.

- [ ] **Step 5: Commit**

```bash
git add docs/adr/ADR-010-agents-listings-cross-service-reads.md docs/runbook.md README.md
git commit -m "docs: ADR-010, the runbook's demo steps 1-7 and the README

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 19: Final verification

**Files:** none changed unless a check fails. Fix a failure in the task that owns the file, then run this task again.

- [ ] **Step 1: Codegen is current**

Run: `source "…/env.sh" && npm run codegen && git status --porcelain`
Expected: no changes (Tasks 1, 4, 7 and 8 committed the generated code).

- [ ] **Step 2: Every package's tests, lint and types**

Run: `source "…/env.sh" && npm run lint && npm run typecheck && npm test`
Expected: PASS. Go services meet their `--critical` coverage floors, web-hydra meets 80% lines, and the Testcontainers Postgres tests run. If Testcontainers cannot reach Podman, start the API forwarder first (runbook, "Tests that start containers").

- [ ] **Step 3: Contracts**

Run: `npm run test:contract`
Expected: PASS. The IDL compatibility check accepts the additions (new optional field, new structs, new methods, the new exception). The in-network run calls every new method with default arguments and gets declared exceptions, not transport errors.

- [ ] **Step 4: The stack from empty**

Run: `npm run stack:reset && npm run stack:up && npm run stack:ps`
Expected: every container healthy. On a fresh volume, `backoffice` has the three seeded offices and no agents.

- [ ] **Step 5: Walk the demo by hand, before the automated tests**

The tests onboard Riley if nobody has, so walk the demo first, while the stack is empty (spec §14, item 1).

In the built-in browser at http://127.0.0.1:8080, follow the runbook's "Demo: steps 1–7", signing in as each user named. Riley onboards in step 1 with license `TX-0600001`, the number the tests use. Check each of these:
- Publishing is refused before Riley's license is verified.
- The notice appears after accepting.
- Ready to open lists the offer.
- The transaction has six milestones and three parties.
- Riley sees the transaction.
- The Audit log has the entries.

In Jaeger (http://127.0.0.1:16686), find the trace for the publish (gateway → property-go → backoffice-go) and for the open (gateway → transaction-go → property-go).

Then, as `agent`, register another draft. Stop backoffice-go with `podman compose stop backoffice-go` and check two things:
- Publishing the draft says "Can't reach backoffice-go right now. Try again." and the listing stays Draft.
- Registering a third property says the same and saves nothing.

Start backoffice-go again with `podman compose start backoffice-go`, wait until `npm run stack:ps` shows it healthy, and publish the draft.

- [ ] **Step 6: The stack tests**

Run: `npm run test:integration && npm run e2e -w @brokerflow/tests-cypress`
Expected: PASS. `ensureRileyVerified` finds the Riley onboarded in Step 5.

- [ ] **Step 7: Spec acceptance**

Read the spec's acceptance criteria (§14) and check each one against what Steps 2–6 showed. Note any that could not be checked here.

- [ ] **Step 8: Branch state**

Run: `git status --porcelain && git log --oneline main..HEAD`
Expected: only the stray `NUL` file is untracked; one commit per task after the spec and plan commits.
