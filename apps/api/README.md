# @hashinet/api

The HashiNet API: venues, routers, packages, vouchers, sessions, analytics and the captive
portal, plus the MikroTik provisioning that makes them real on a router.

NestJS on Bun with Prisma and PostgreSQL 18;
[build-in-slices](../../docs/exec-plans/active/build-in-slices.md) tracks what is left to build.

## Commands

From the repository root (`bun run verify` runs everything CI runs), or here:

| Command | What it does |
| --- | --- |
| `bun run dev` | Watch mode on `src/entrypoint.ts` (port 4006) |
| `bun run typecheck` | `tsc --noEmit` |
| `bun run test` | The `*.test.ts` files beside the code |
| `bun run test:integration` | Over HTTP against PostgreSQL (`test/integration/`) |
| `bun run db:migrate` | Creates and applies a migration |
| `bun run db:seed` | Seeds the prototype's people, businesses and venues (example.com) |
| `bun run platform:bootstrap-admin <email>` | Makes HashiNet's first admin and the default packages; everyone else arrives by invitation |
| `bun run platform:status` | Who HashiNet's admin is, or "no admin: run bootstrap-admin EMAIL" |
| `bun run platform:transfer-admin <email>` | At a terminal, after the address is typed again: moves the admin role to someone on HashiNet's team; the old admin becomes a manager and is signed out |

Copy the root `.env.example` to `apps/api/.env` and set `ENCRYPTION_KEY`. Sign-in uses the stand-in
for auth's sign-in service (`SIGNIN_STAND_IN=true`, every address's password `hashinet2026`), or a
local auth through `SIGNIN_URL`, `SIGNIN_KEY` and `OIDC_*`.
`ENCRYPTION_KEY` seals router credentials at rest: changing it makes them unreadable.

## Layout

```
src/
  entrypoint.ts, main.ts, app.module.ts   telemetry, then the Nest application and its middleware
  core/       what every area uses, importing none: config, database, auth (auth's sign-in service), http,
              observability, jobs, crypto, email, health, net, access (the one policy), audit,
              time, records
  people/     account, team, invitations
  platform/   HashiNet running businesses: businesses, onboarding, billing, issues, bootstrap
  venues/     venues, sites, packages, payment-ways
  sales/      vouchers, payments, devices, sessions, sms
  guest/      sign-in (a device onto a voucher, the switch PIN), portal, brand
  network/    live (the /ws/live hub), routers, tunnel, provisioning (everything that configures a router, and the hotspot
              pages it uploads in portal-pages/), mikrotik (the RouterOS client), monitor (live
              monitor, RouterSync, outages), radius
  analytics/  periods and reports
  generated/  the Prisma client (git-ignored)
test/integration/<area>/   database tests, by the same areas
```

Router procedures are in [docs/runbooks](../../docs/runbooks/README.md).

The tests pin the code where expensive bugs have lived: the generated bootstrap script (every
statement at most 512 characters and self-contained), hotspot interface resolution, per-board
command differences and the capability latch. Read the repository's
[AGENTS.md](../../AGENTS.md) before changing `network/`.
