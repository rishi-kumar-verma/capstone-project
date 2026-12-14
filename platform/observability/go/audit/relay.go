package audit

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/trace"
)

// Outbox is where events wait for the relay. PostgresOutbox is the real one.
type Outbox interface {
	// Claim hands up to limit unsent events, oldest first, to fn and applies its Result. The events stay
	// locked while fn runs, so two relays never send the same event. An error from fn changes nothing.
	Claim(ctx context.Context, limit int, fn func([]Event) (Result, error)) (sent int, err error)
	// Counts reports unsent and rejected events.
	Counts(ctx context.Context) (pending, failed int64, err error)
}

// Sender delivers events to compliance-node. ThriftSender is the real one.
type Sender interface {
	Send(ctx context.Context, events []Event) error
}

// RejectedError means compliance-node refused the events as invalid: sending them again cannot succeed.
type RejectedError struct {
	Reason string
}

func (e *RejectedError) Error() string { return "audit events rejected: " + e.Reason }

// Relay moves events from the outbox to compliance-node (ADR-009). Delivery is at least once;
// compliance-node stores each event id once.
type Relay struct {
	Outbox     Outbox
	Sender     Sender
	Log        *slog.Logger
	Interval   time.Duration // the pause after a partial batch, and the first pause after a failure
	MaxBackoff time.Duration // the longest pause after failures in a row
	BatchSize  int

	errors metric.Int64Counter
	sleep  func(ctx context.Context, d time.Duration) bool
	jitter func(d time.Duration) time.Duration
}

// NewRelay returns a relay with the defaults (1 s, backing off up to 30 s, batches of 100) and
// registers its metrics. A nil meter uses the global meter provider.
func NewRelay(outbox Outbox, sender Sender, log *slog.Logger, meter metric.Meter) (*Relay, error) {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	if meter == nil {
		meter = otel.Meter("brokerflow/audit")
	}
	r := &Relay{
		Outbox: outbox, Sender: sender, Log: log,
		Interval: time.Second, MaxBackoff: 30 * time.Second, BatchSize: 100,
		sleep: sleepContext, jitter: equalJitter,
	}
	var err error
	if r.errors, err = meter.Int64Counter("audit_relay_errors",
		metric.WithDescription("Failed attempts to hand audit events to compliance-node.")); err != nil {
		return nil, err
	}
	pending, err := meter.Int64ObservableGauge("audit_outbox_pending", metric.WithDescription("Audit events waiting in the outbox."))
	if err != nil {
		return nil, err
	}
	failed, err := meter.Int64ObservableGauge("audit_outbox_failed",
		metric.WithDescription("Audit events compliance-node rejected; see the outbox's error column."))
	if err != nil {
		return nil, err
	}
	_, err = meter.RegisterCallback(func(ctx context.Context, o metric.Observer) error {
		ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		p, f, err := outbox.Counts(ctx)
		if err != nil {
			return err
		}
		o.ObserveInt64(pending, p)
		o.ObserveInt64(failed, f)
		return nil
	}, pending, failed)
	if err != nil {
		return nil, err
	}
	return r, nil
}

// Run relays until ctx ends. A full batch is followed at once by the next one.
func (r *Relay) Run(ctx context.Context) {
	failures := 0
	for {
		sent, err := r.Once(ctx)
		wait := r.Interval
		switch {
		case ctx.Err() != nil:
			return
		case err != nil:
			failures++
			r.errors.Add(ctx, 1)
			wait = r.backoff(failures)
			r.Log.WarnContext(ctx, "audit relay failed", slog.String("error", err.Error()), slog.Duration("retry_in", wait))
		case sent == r.BatchSize:
			failures = 0
			continue
		default:
			failures = 0
		}
		if !r.sleep(ctx, wait) {
			return
		}
	}
}

// Once relays one batch. If compliance-node rejects it, the events are sent one by one: rejected ones
// are marked failed and logged, the rest are stored. Any other error leaves the batch as it was.
func (r *Relay) Once(ctx context.Context) (int, error) {
	return r.Outbox.Claim(ctx, r.BatchSize, func(events []Event) (Result, error) {
		ctx, span := otel.Tracer("brokerflow/audit").Start(ctx, "audit relay",
			trace.WithAttributes(attribute.Int("audit.events", len(events))))
		defer span.End()

		var rejected *RejectedError
		err := r.Sender.Send(ctx, events)
		if err == nil {
			return Result{Sent: ids(events)}, nil
		}
		if !errors.As(err, &rejected) {
			return Result{}, err
		}
		result := Result{Failed: map[string]string{}}
		for _, e := range events {
			err := r.Sender.Send(ctx, []Event{e})
			switch {
			case err == nil:
				result.Sent = append(result.Sent, e.ID)
			case errors.As(err, &rejected):
				result.Failed[e.ID] = rejected.Reason
				r.Log.ErrorContext(ctx, "audit event rejected", slog.String("event_id", e.ID), slog.String("action", e.Action),
					slog.String("source", e.Source), slog.String("reason", rejected.Reason))
			default:
				return Result{}, err // compliance-node went away: keep the whole batch for later
			}
		}
		return result, nil
	})
}

// backoff is the pause after failures in a row: Interval, doubling each time, up to MaxBackoff, with jitter.
func (r *Relay) backoff(failures int) time.Duration {
	d := r.Interval
	for i := 1; i < failures && d < r.MaxBackoff; i++ {
		d *= 2
	}
	return r.jitter(min(d, r.MaxBackoff))
}

// equalJitter spreads the retries of several replicas: a random pause between d/2 and d.
func equalJitter(d time.Duration) time.Duration {
	half := d / 2
	return half + rand.N(half+1) // #nosec G404 -- retry jitter, not a secret
}

func sleepContext(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func ids(events []Event) []string {
	out := make([]string, len(events))
	for i, e := range events {
		out[i] = e.ID
	}
	return out
}
