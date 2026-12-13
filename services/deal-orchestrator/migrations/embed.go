// Package migrations embeds the service's plain-SQL goose migrations.
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
