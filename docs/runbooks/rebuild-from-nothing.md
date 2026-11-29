# Rebuild from nothing

Use it when HashiNet must come back on a new server, or on an empty database, with nothing kept but
the code, its secrets and the backups. This is HashiNet's side only: the server, its firewall, the
shared PostgreSQL, DNS, storage, backups and the deploy agent are rebuilt by the platform's own
procedure, which is kept privately. Nothing that matters may exist only because someone ran a
command by hand.

## Steps

| # | What | Source |
| --- | --- | --- |
| 1 | The platform: the server with the tunnel's firewall opening, the shared PostgreSQL with HashiNet's database and its two roles (migrator and runtime), DNS ([deploy.md](deploy.md#what-the-product-provides)), the storage bucket for venue logos and backgrounds, monitors | the platform's rebuild procedure |
| 2 | HashiNet's Docker secrets, by the versioned names in `deploy/release.json` and `.env.example` | the deploy agent creates the missing ones from the platform's secrets |
| 3 | A release: push `main` (or re-run its last release). The migration stack applies every migration, including the one that keeps the runtime role off `_prisma_migrations`; the application stack follows | `.github/workflows`, `deploy/` |
| 4 | Data: restore the latest backup, then re-apply the database's grants; or, on an empty start, `bun run platform:bootstrap --email <email> --name <name>` in the API container | the platform's restore; `apps/api/src/platform/bootstrap/bootstrap.cli.ts` |
| 5 | Routers: restored data keeps their tunnel keys and they reconnect by themselves; on an empty start, set each one up again from its venue's router page ([router-onboarding.md](router-onboarding.md)) | HashiNet |

## Confirm

- `https://hashinet.hashikome.com/api/health/ready` answers 200, and `/join` loads.
- The runtime role has no rights on `_prisma_migrations`.
- An admin signs in; each router page shows its router serving after its setup.

## Order

Step 1, then 2 to 5 in order.
