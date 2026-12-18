# ADR-0002: Bun workspaces, NestJS, Prisma and PostgreSQL

Status: accepted, 28 October 2026; widened the same day with email delivery and the queue, on 29 October with observability, and on 19 December with what a queue needs once one is added.

## Context

The earlier system runs Express on Node with Drizzle and MySQL, managed with pnpm. The
other Hashikome TypeScript product (ntumie.) runs NestJS on the Bun runtime with
Prisma and PostgreSQL, and the shared platform provides PostgreSQL 18.

## Options considered

- Keep Express, Drizzle and MySQL: least porting, but a dedicated MySQL instance would need
  a reason the platform does not have, and the stack would differ from every sibling.
- Keep Express and Drizzle on PostgreSQL: smaller change, still a different stack.
- NestJS on Bun, Prisma and PostgreSQL, as the other products.

## Decision

- **Bun** manages packages, workspaces, scripts and tests, and runs the API. One committed
  `bun.lock`; no pnpm or npm.
- **`apps/api`**: NestJS on Bun. **`apps/web`**: Next.js.
- **Prisma** with the shared platform's **PostgreSQL 18**.
- **Biome** formats and lints (code and configuration; Markdown is not reformatted).
- **Resend** delivers email, replacing the earlier code's SMTP mailer.
- **Observability as in ntumie.: LogTape for structured logging and Sentry for
  errors, traces and correlated logs**, with one wide event per request and per background
  job (provisioning runs, router sync, expiry and reconciliation passes), carrying an
  allowlisted, PII-minimized context. Telemetry initialises before the application, from its
  own entrypoint (ntumie.'s `instrumentation.ts`/`entrypoint.ts`). Voucher codes,
  router credentials, phone numbers and MAC addresses never reach telemetry unredacted.
- **BullMQ on Redis** when work needs a queue: PostgreSQL stays authoritative and
  the queue dispatches. A better tool for a specific job may be chosen with its reason recorded.
  None is needed yet (interval jobs suffice). When one is: BullMQ 6.5.1 or later; producer clients
  built with `createBunRedisClient` take `autoReconnect: false` (on Bun 1.4.4 they otherwise reconnect
  without calling `onclose`), with listeners re-attached in a `duplicate()` wrapper and no unbounded
  retries; workers keep reconnecting and the offline queue, and notice a lost Redis by a bounded
  periodic read that opens an outage window and exits the worker when it expires, with restarts
  capped. A test cuts Redis under a running worker and asserts the outage is reported once.
- Versions start on the newest stable releases that work together and are pinned exactly.
  At adoption that is Bun 1.4.4, NestJS 12, Next.js 16.4 and TypeScript 7.0 (including the
  web: Next.js 16.4 loads TypeScript 7), newer than the siblings' Bun 1.3.14 and NestJS 11.
  NestJS 12 was checked on Bun 1.4.4, and the existing tests pass on it. A registry's
  `latest` tag is not proof of stability: Prisma's pointed at a release candidate, so 7.10.1.

## Rationale

One stack across products shares conventions, templates and platform services. The port
rewrites every query anyway, so moving the ORM costs little extra.
