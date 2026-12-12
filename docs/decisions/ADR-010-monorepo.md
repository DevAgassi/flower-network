---
title: 'ADR-10: Monorepo on pnpm workspaces and Turborepo'
module: architecture
kind: reference
audience: [developer]
---

# ADR-10: Monorepo on pnpm workspaces and Turborepo

- **Status:** accepted
- **Date:** 2026-11-15
- **Feature:** PLT-02

## Context

One repository is needed for the backend, the frontend and shared code, where a change to one app does not rebuild or redeploy the others. Turborepo and Nx were compared.

|                         | Turborepo                                        | Nx                                            |
| ----------------------- | ------------------------------------------------ | --------------------------------------------- |
| Entry barrier           | Low: `turbo.json` on top of plain `package.json` | Higher: generators, executors, plugins        |
| Build only what changed | Yes (`--affected`)                               | Yes                                           |
| Dependency graph        | `turbo run build --graph` (a file)               | `nx graph` (interactive UI)                   |
| Module boundaries       | The `exports` field of each package and a linter | Built-in `@nx/enforce-module-boundaries` rule |
| NestJS support          | Plain `nest build` in the app                    | Official `@nx/nest` plugin                    |

## Decision

1. pnpm 12 workspaces and Turborepo 2.
2. `apps/*` are applications, each built and deployed on its own: `api` (NestJS) and `web` (TanStack Start); `admin` was added by [ADR-14](ADR-014-admin-app.md). The background `worker` is a second entry point of `apps/api` (`src/worker.ts`) on the same modules, without HTTP; a separate package is needed only when the worker gets code the API does not have.
3. `packages/*` is shared code. A business module moves into a package when two apps start to use it; the module's boundary is the `exports` field.
4. Independent deploy: CI builds only what changed (`turbo run build --affected`), and an app's Docker image is built with `turbo prune <app> --docker` (PLT-07, PLT-10).

## Consequences

Extracting a module into its own service means a new app in `apps/` that imports the same module package. A move to Nx is possible without changing the `apps/` and `packages/` structure if there are more than 10 apps or distributed caching is needed. Details: [Monorepo](../modules/platform/monorepo.md).
