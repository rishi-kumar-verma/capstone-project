# deploy: settings for running the system

The stack itself is described in [`compose.yaml`](../compose.yaml) in the top folder. This folder holds the settings
its containers read.

| Open | To see |
|---|---|
| [`podman/postgres/init.sh`](podman/postgres/init.sh) | How each service gets its own database user and schema |
| [`podman/otel-collector.yaml`](podman/otel-collector.yaml) | Where traces and metrics are sent |
| [`podman/prometheus.yml`](podman/prometheus.yml) | Which metrics are collected |
| [`podman/grafana`](podman/grafana) | The Grafana dashboard and its data sources |
| [`descriptors`](descriptors) | The format of every `service.yaml`, checked by `npm run validate:descriptors` |

`init.sh` runs only when the database is empty. After changing it, or a database password in `.env`, run
`npm run stack:reset`. That **deletes all data** in the stack.

Running, updating and fixing the stack is explained in the [runbook](../docs/runbook.md). Kubernetes is planned:
[ADR-007](../docs/adr/ADR-007-kubernetes-deployment.md).
