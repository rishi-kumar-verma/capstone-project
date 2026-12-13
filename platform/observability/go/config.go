// Package observability is the shared bootstrap for BrokerFlow Go services: HTTP surface, logs,
// OpenTelemetry, Postgres.
package observability

import (
	"os"
	"strconv"
)

// EnvString returns the env var or a default.
func EnvString(key, def string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return def
}

// EnvInt returns the env var parsed as int, or a default when unset or invalid.
func EnvInt(key string, def int) int {
	if v, ok := os.LookupEnv(key); ok {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}
