---
title: 'ADR-11: RustFS instead of MinIO for local S3'
module: architecture
kind: reference
audience: [developer]
---

# ADR-11: RustFS instead of MinIO for local S3

- **Status:** accepted
- **Date:** 2026-11-15
- **Feature:** PLT-01

## Context

MinIO stopped publishing ready-made images of its community edition: on 2026-11-15 there was no `minio/minio` image on Docker Hub, and `quay.io/minio/minio` required authentication.

## Decision

For local development the project uses `rustfs/rustfs` (Apache 2.0, S3-compatible, the same ports 9000 and 9001). The bucket is created by a one-off `s3-init` service on `amazon/aws-cli`. The application talks to storage only through the standard S3 API (endpoint, keys and bucket from configuration), so the production provider is chosen separately ([ADR-7](ADR-007-deployment-target.md)) with no code change.

## Consequences

Any S3-compatible provider can serve production. Details: [Local infrastructure](../modules/platform/local-infrastructure.md).
