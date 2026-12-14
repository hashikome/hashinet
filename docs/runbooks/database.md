# Database

PostgreSQL 18, through Prisma 7. The schema is `apps/api/prisma/schema.prisma`; migrations
are `apps/api/prisma/migrations/`. Locally, `compose.yml` runs PostgreSQL on `127.0.0.1:5438`
with three databases: `hashinet` (development), `hashinet_test` (integration tests) and
`hashinet_sim` (the router sim).

## Local setup

```bash
bun run infra:up      # PostgreSQL, waiting until healthy
bun run db:deploy     # apply every migration
bun run db:seed       # invented data: the prototype's personas at example.com; safe to repeat
```

`apps/api/.env` holds `DATABASE_URL` and `ENCRYPTION_KEY` (see the root `.env.example`). Prisma does not
read `.env` itself; `prisma.config.ts` loads it, and set variables win.

## Changing the schema

1. Edit `schema.prisma`.
2. `bun run db:migrate -- --name <what-changed>` creates the migration and applies it to the
   development database. For a constraint Prisma cannot express (a `CHECK`), use
   `-- --create-only`, add the SQL to the generated file, then run `bun run db:migrate` again.
3. Commit the schema and the migration together. Never edit a migration once it has been
   applied anywhere shared; write a new one.

Pre-deployment, a destructive change is fine locally: `bun run --filter @hashinet/api db:reset`
drops and re-creates the development database.

## Tests

`bun run test:integration` migrates `hashinet_test` with the real migrations and empties it
before each test (`apps/api/test/integration/harness.ts`). Create the database once:
`docker exec hashinet-postgres createdb -U hashinet hashinet_test`.

## Rules the schema enforces

- Sign-in identity is auth's (ADR-0019): `users` keep auth's ID for each person (`subject`) and a
  snapshot of their ways in, `passkeys` the names and dates of theirs, `sessions` HashiNet's own
  sessions (each token stored as its SHA-256), and `sign_in_attempts` the sign-ins under way; what a
  person may do is their `memberships`, one per scope (ADR-0011), and a session acts as one of them. Guest devices are `devices`, one per MAC
  address, not people.
- Voucher codes and prefixes are upper-case and emails lower-case (`CHECK` constraints):
  RouterOS compares hotspot usernames case-sensitively, so input is normalised before lookup.
- Instants are `timestamptz` in UTC; business days are computed in `Africa/Dar_es_Salaam`
  (`apps/api/src/core/time/business-day.ts`), never with a fixed offset.
- Money is `DECIMAL` in TSH and leaves the API as an exact decimal string.
