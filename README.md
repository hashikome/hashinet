# HashiNet 🔥📶
_The platform for running WiFi businesses._

**HashiNet** lets a business sell **time-bound, device-limited WiFi access** at its venues,
through a captive portal in the venue's own name, with vouchers sold at the counter or on the portal: guest houses, cafés,
hostels, bars, and a home. Hashikome's team sets up each venue's MikroTik routers; the business
runs its packages, vouchers and team.

It started with a personal problem: people asking to use the WiFi, which meant enabling and
disabling access and tracking MAC addresses by hand, sometimes late at night.

> **Status:** in development. The plan is
> [docs/exec-plans/active/build-in-slices.md](docs/exec-plans/active/build-in-slices.md).
> The API, the dashboard and the captive portal work together, deployed at `hashinet.hashikome.com`;
> selling at the counter is the launch workflow, and self-service mobile money and SMS are held
> until their providers are set up ([PRODUCT.md](PRODUCT.md#5-delivery)).

## How it works

```text
Internet / SIM / fibre
        ↓
ISP router (uplink only)
        ↓
HashiNet-managed MikroTik (hotspot, firewall, sessions)
        ↓
Guest WiFi → captive portal → voucher → online for the package's time and devices
```

The ISP router stays an uplink. A MikroTik router behind it enforces access, and the cloud
backend sells packages, issues vouchers, configures each router and tracks sessions. See
[docs/design-docs/network-architecture.md](docs/design-docs/network-architecture.md).

## Features

- Venues, each with routers, packages and a branded captive portal
- Packages by duration, speed, data and device limits
- Vouchers made by their sale at the counter (cash or mobile money paid to the venue), with QR codes
  to scan, send or print; refunds while unused, and release for a guest's new phone
- Router onboarding: a generated bootstrap script, then automated, verifiable setup
- Live sessions, automatic expiry, analytics and revenue
- Platform and business roles by invitation, with an audit log

Mobile-money payments are planned after vouchers.

## Development

Requirements: [Bun](https://bun.sh) and Docker (for local PostgreSQL).

```bash
bun install
cp .env.example apps/api/.env                   # then set ENCRYPTION_KEY and PIN_KEY
                                                # (openssl rand -hex 32 for each)
cp apps/web/.env.example apps/web/.env.local
bun run infra:up                                # PostgreSQL 18 on 127.0.0.1:5438
bun run db:deploy && bun run db:seed            # schema and invented data
bun run dev
```

Signing in goes through auth's sign-in service (ADR-0019). Locally, `SIGNIN_STAND_IN=true` (in
`.env.example`) uses an in-memory stand-in instead: sign in as a seeded person (the prototype's
personas, such as `paul@example.com` or `neema@example.com`) with the password `hashinet2026`; the
links and codes auth would email are logged by the API. Against a local auth, set the five sign-in
settings instead, and invite the platform admin with
`bun run --filter @hashinet/api platform:bootstrap --email you@example.com`. Without
`RESEND_API_KEY`, HashiNet's own emails are written to `data/email/`. Admins set up an authenticator
app or a passkey at first sign-in.

`bun run verify` runs every check CI runs.

## Layout

```
apps/api     NestJS API on Bun, Prisma and PostgreSQL
apps/web     Next.js admin and captive portal
packages/types  the API's JSON contract, shared by the API and the web
docs/        design documents, decisions, plans and runbooks (start at docs/README.md)
```

## Licence

[Functional Source License 1.1, Apache 2.0 future licence](LICENSE.md) (FSL-1.1-ALv2). You may
use, modify and redistribute HashiNet for any purpose except offering a competing commercial
product or service; each release becomes available under the Apache License 2.0 two years
after it is published.

Developed and maintained by **Shikome Technology Limited** ([@hashikome](https://github.com/hashikome)),
a Tanzania-registered technology company.
