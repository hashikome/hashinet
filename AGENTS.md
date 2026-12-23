# HashiNet

Time-bound, device-limited WiFi access sold as vouchers through a captive portal, for a home
and for venues with their own MikroTik routers. A cloud backend configures the routers,
issues vouchers and tracks sessions. Public repository (FSL-1.1-ALv2). A first build runs at `hashinet.app` (`hashinet.hashikome.com` redirects there), proving
the release path; businesses, venues and their roles are still prototypes. Renamed from HashiFi on
11 November 2026 ([ADR-0016](docs/engineering-decisions/0016-the-product-is-hashinet.md)).

This repository is the source of truth for the HashiNet product and engineering decisions.
External documents are references only. Keep this file short: it is a map, not a manual.

## Current state

`apps/api` is NestJS on Bun with Prisma on PostgreSQL 18, and `apps/web` runs on it through
`lib/api.ts` and `@hashinet/types`, including the captive portal. HashiNet is rebuilt from the
approved Hearth prototype in slices, each one complete journey checked against the approved prototype before the next; only what a
router must prove is accepted live on it
([build-in-slices](docs/exec-plans/active/build-in-slices.md), which sets the order; read it before
changing anything under `apps/`). Selling at the counter is the launch workflow (ADR-0017);
self-service mobile money and SMS are built and held until their providers' credentials exist. The detail stays in [business-scopes](docs/exec-plans/active/business-scopes.md) (schema,
access, sign-in, invitations) and [redesign-admin](docs/exec-plans/active/redesign-admin.md) (screens).

## Map

- [PRODUCT.md](PRODUCT.md): requirements (the PRD). [ARCHITECTURE.md](ARCHITECTURE.md): system
  authority. [DESIGN.md](DESIGN.md): visual system and tokens. [PLANS.md](PLANS.md): ExecPlans.
- [docs/README.md](docs/README.md): design documents, engineering decisions, ExecPlans,
  runbooks, and the security and reliability policies.
- [README.md](README.md) is the user and developer guide.

## Working rhythm

1. **Brief before implementing.** State what is about to change and why, in a sentence or
   two or in the ExecPlan, before touching files.
2. For substantial work, read `PLANS.md` and create or update an ExecPlan in
   `docs/exec-plans/active/`.
3. **Implement the complete milestone**, not fragments, then run `bun run verify`.
4. **Record settled decisions** as an ADR in `docs/engineering-decisions/`.
5. For completed work, update `CHANGELOG.md` before preparing commits.

## Commands

- `bun install` (generates Prisma Client); `bun run infra:up` starts PostgreSQL 18 on
  `127.0.0.1:5438`; `bun run db:deploy` and `bun run db:seed` prepare it; `bun run dev`.
- `bun run verify`: formatting, lint, the docs' links and index (`tooling/check-docs.ts`), unused
  code (knip, `knip.json`), typecheck, unit tests and builds. It must pass before a
  commit. `bun run test:integration` runs the database tests against `hashinet_test`.
- Schema changes: edit `apps/api/prisma/schema.prisma`, then `bun run db:migrate` (creates and
  applies a migration); never edit an applied migration. See `docs/runbooks/database.md`.
- `bun run router-sim ...` runs a virtual MikroTik (`docs/runbooks/router-sim.md`).

## Toolchain

- Bun for package installation, workspaces, scripts, tests and CI (`bun ci`). Commit
  `bun.lock`; never add npm, Yarn or pnpm lockfiles.
- Pin exact dependency versions, starting on the newest stable releases that work together.
- NestJS runs on the Bun runtime. Prefer Bun-native APIs when they meet the contract.
- Prisma through package scripts backed by `bunx --bun prisma`. The web never imports Prisma
  Client or generated Prisma types.
- Before editing Next.js code, read the version-matched guide under
  `apps/web/node_modules/next/dist/docs/`; framework APIs change between releases.
- Biome formats and lints code and configuration (`bun run check`); it does not reformat
  Markdown.
- Observability: LogTape and Sentry, one wide event per request and per job, PII-minimized
  (ADR-0002); no `console.log` in application code once M4 lands.
- Email through Resend. Queues, where needed, are BullMQ on Redis with PostgreSQL
  authoritative.
- Sign-in goes through auth's sign-in service, in HashiNet's own screens: a passkey, or a password then
  the authenticator app for whoever has one
  ([ADR-0019](docs/engineering-decisions/0019-sign-in-through-auths-sign-in-service.md)); HashiNet's
  session starts from the OIDC code exchange, and a change to the ways in takes Confirm it's you. Platform
  staff, owners and managers protect their sign-in with a passkey or the authenticator (ADR-0011). Auth
  holds identity; `memberships` hold each person's role per scope and their venues. Read authorization only from the session's active
  membership, through the one policy in `apps/api/src/core/access/`.
- Conventional Commits: `feat(api): ...`, `fix(web): ...`, `docs: ...`, `chore: ...`.

## Pre-deployment compatibility

HashiNet has no users (owner, 12 November 2026), so compatibility costs more than it earns. Until the
owner changes this policy, the repository is one unreleased release unit, and what is built now is the
authoritative code and the base for what follows. Remove dead code as you go: when something is
replaced, delete the old route, module, model, screen, type, test and doc in the same change, with no
shim, alias, adapter, deprecated path or feature flag left for it. Do not
preserve compatibility for superseded routes, shapes, schemas or docs: update every producer
and consumer together and remove the replaced implementation. Nothing inherited is binding: when
there is a better way, drop whatever stands in the way, whether a package, a module, a model or
a business workflow. This does not relax data safety: never rewrite an applied shared migration
or discard user data without explicit approval.

## Rules that are easy to break

- **The API owns business logic and workflows; the web presents**
  ([ADR-0003](docs/engineering-decisions/0003-api-owns-logic-web-presents.md)). That includes
  the captive portal: the API decides, the web renders. Totals, statuses and durations come
  from the API. Authorization is enforced by the API, never inferred from what the UI shows.
- **No `any`, no `undefined`, no `!`** ([ADR-0004](docs/engineering-decisions/0004-types-without-any-or-undefined.md)).
  Absence is `null`; unknown shapes are `unknown` and narrowed. The web reads API responses
  through `@hashinet/types`.
- **Nothing reports success before the router confirms it.** A paid voucher or an `active`
  row is not a device online. Vouchers go `unused → pending_activation → active` only after
  the router reads the user back; any new path that grants access follows the same rule.
- **Never assume what a MikroTik supports: probe, then branch.** Board and RouterOS
  differences belong only in the provisioning dialect
  (`apps/api/src/network/provisioning/dialect.ts`).
- **A voucher code is a credential** (it is the hotspot username and password). It goes only to
  the session that paid, proved by a secret, or to staff; never to a page the router serves. Only the API signs a device in
  ([ADR-0008](docs/engineering-decisions/0008-captive-portal.md)): the router accepts no login
  from the network, so never enable an http login method.
- **Time:** stored in UTC; business days are calculated in `Africa/Dar_es_Salaam`.
- **Copy:** mobile money is "mobile money" and "mobile number" in what guests and staff read; never name
  the payment company behind it. An owner choosing where payouts go picks a named network. The device
  HashiNet runs on is a "MikroTik router", never a bare "MikroTik".
- **Personal data:** real people's data stays out of the repository, `ref/` and logs.
  Development uses seeded, invented data only.
- **Secrets**: Docker secrets (`<NAME>_FILE`) for sensitive values, an env file for the rest
  (`.env.example` lists each key); the application starts from these alone, in its own scope
  ([docs/SECURITY.md](docs/SECURITY.md#credentials)).
- **Service names carry the product:** `<product>-<service>[-<scope>]`, as in `hashinet-api` or
  `infra-redis-queue`, never a bare `api`; services keep their default ports. Why, and how to create
  and rename them: [service naming](https://github.com/hashikome/workspace/blob/main/service-naming.md).
- `ref/` is for disposable, git-ignored references and handoffs
  ([docs/runbooks/reference-context.md](docs/runbooks/reference-context.md)); never secrets,
  personal data or the only copy of a decision.
- **Screens start as prototypes.** Design new screens and flows as plain HTML in `prototypes/`, testing
  each view in browser DevTools as you go, and implement only what the owner approved
  ([prototypes/README.md](prototypes/README.md)). Prototype work (create, variations, live review, amendments, checks, the gate) goes through the
  prototype skill. Publish artifacts only when explicitly asked.
- **From prototype to product:** a journey and role review is the approval gate; the build ships in
  vertical slices on local branches (never pushed, no pull requests), each merged with
  `git merge --ff-only` once it matches the approved prototype, which is its acceptance: what the
  prototype already shows is not walked again live, and only what a router must prove is accepted
  live on it; screens are audited as they are built,
  and finish-work runs at each slice's end
  ([prototypes/README.md](prototypes/README.md#from-the-approved-prototype-to-the-product)).
