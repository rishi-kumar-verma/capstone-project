# ADR-007: Kubernetes, Helm, ArgoCD and Terraform (phase 3)

- **Status:** Accepted (decided now, built in phase 3)
- **Date:** 2026-12-13

## Context

The doc's target platform is Kubernetes, with GitOps delivery and infrastructure as code. Phase 1
builds the services and the local stack; phase 3 deploys them. Deciding the shape now keeps phase 1
artefacts (descriptors, probes, configuration through environment) compatible.

## Decision

- **Descriptors drive manifests.** Each unit's `service.yaml` (`deploy/descriptors/`) lists:
  - image, port, protocol and Thrift service;
  - liveness and readiness paths;
  - datastore: Postgres schema, Redis use, object-storage bucket;
  - environment variables, which of them are secrets, dependencies, resources, public routes.
  Helm values are generated from the descriptors, so the chart never restates them.
- **One Helm chart for all units**, with per-unit values:
  - Deployment with probes, resources and a non-root security context;
  - Service, ConfigMap and ExternalSecret;
  - Ingress only for units that declare public routes.
- **ArgoCD for delivery.** An app-of-apps per environment watches a deploy repository; CI builds and
  scans images, then commits the new tags. Promotion is a pull request.
- **Terraform for infrastructure:**
  - the cluster;
  - managed Postgres (one database per service, schema-per-service still works) and managed Redis;
  - object storage for documents;
  - a secrets manager feeding External Secrets.
- **Observability carries over.** The OpenTelemetry Collector runs as a gateway deployment;
  services keep `OTEL_EXPORTER_OTLP_ENDPOINT` (ADR-008).

## Alternatives considered

- **Hand-written manifests per service.** Explicit, but they repeat what the descriptors say and
  drift from them.
- **Kustomize instead of Helm.** Good for overlays, weaker for generating many similar units from
  data; it can still patch the rendered chart.
- **Push-based CD from CI (`kubectl apply`).** Simpler at first, but cluster state drifts and audits
  are harder; GitOps keeps the desired state reviewable.

## Consequences

- Phase 1 must keep every setting in the environment and every probe in the descriptors; the
  descriptor validator enforces the shape in CI.
- Secrets never live in the repository: `.env.example` for local defaults, a secrets manager for
  real environments.
- The local compose stack and the cluster differ in topology (one Postgres vs managed databases) but
  not in configuration names.
