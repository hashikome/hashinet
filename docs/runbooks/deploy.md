# Deployment

Every push to `main` is verified. One that changes what runs since the latest release (the three
images' sources, the stacks, `deploy/release.json` or the workflows, the paths the `needed` job lists)
is also built into images and released; a docs push releases nothing, so nothing restarts for it.
A manual run (`workflow_dispatch`) always releases. To make releases manual only, replace `push`
with `workflow_dispatch` in `.github/workflows/release.yml`.

Production is `hashinet.app` (`PUBLIC_HOST`), on Hashikome's shared platform;
`hashinet.hashikome.com` redirects there, path kept, at Cloudflare. Traefik sends `/api/`, `/ws/`,
`/webhooks/` and `/portal/hotspot-files/` to `hashinet-api`, and the rest to `hashinet-web`. Where
it runs and how the platform is operated are kept privately by the platform, not in this repository.

## What a release does

1. `verify.yml`: formatting, lint, types, tests, builds, integration tests.
2. Images to GHCR, named by commit and pinned by digest.
3. The shared [`github-release`](https://github.com/hashikome/actions/tree/main/github-release) action records
   a GitHub release naming those digests. Nothing in GitHub can deploy.
4. The platform's deploy agent applies the latest release, as `deploy/release.json` declares: it
   runs the migration stack (`deploy/docker-stack.migrate.yml`) and continues only when this
   release's migration exits 0, then deploys `deploy/docker-stack.yml`. A failed migration leaves
   the application as it was, and a failed update is rolled back by Swarm. Marking an earlier
   release latest undoes a bad one.

## What the product provides

- `deploy/release.json`: the stacks, images, the inputs the platform may set (`allowedInputs`), the
  fixed inputs, and the versioned names of HashiNet's Docker secrets. `.env.example` lists every
  input.
- A database and roles on the shared PostgreSQL (a migrator and a runtime role), allocated by the
  platform.
- DNS: `hashinet.app` proxied, and the routers' WireGuard endpoint (`wg.hashikome.com`) DNS-only,
  since Cloudflare's proxy does not carry WireGuard.
- Sign-in through auth's sign-in service
  ([ADR-0019](../engineering-decisions/0019-sign-in-through-auths-sign-in-service.md)): the API joins
  auth's `auth-signin-hashinet` network and calls `SIGNIN_URL` with HashiNet's key
  (`SIGNIN_KEY_SECRET`), and exchanges sign-in codes with Zitadel (`OIDC_ISSUER`) as its OIDC
  application (`OIDC_CLIENT_ID`, `SIGNIN_CLIENT_SECRET`). Auth creates the project, the application and
  the key.
- Email through Resend, with HashiNet's own Docker secret, from `EMAIL_FROM` (`HashiNet
  <hashinet@notify.hashikome.com>`, a named sender on the verified domain) with replies to
  `HASHINET_SUPPORT_INBOX` (`support@shikometechnology.com`); both are required inputs. Sign-in emails
  (invitations, resets, codes) come from auth's mailer, from the same sender and reply address.
- Monitors on `/api/health` and `/join`.

The platform's first admin and the default packages are created with
`bun run platform:bootstrap-admin <email>` in the API image: it invites the admin
through auth's sign-in service, and the admin sets up a passkey or a password from the emailed link. It
changes nothing on a second run. With no admin HashiNet starts and its health stays 200; its startup log and
`bun run platform:status` say "no admin: run bootstrap-admin EMAIL".

To hand the admin role on, run `bun run platform:transfer-admin <email>` in the API container with a
terminal (`docker exec -it`): it asks for the address again. The new admin must already be on HashiNet's
team, invited from Team; the old admin becomes a manager and is signed out.

Mobile money and SMS need nothing here until their providers exist: add a provider's settings
(`SNIPPE_*`, `BRIQ_*`) and choose it with `PAYMENTS_PROVIDER` or `SMS_PROVIDER`
([ADR-0010](../engineering-decisions/0010-payments-and-sms.md)). BRIQ's dashboard takes the
delivery-report URL, `https://<host>/webhooks/sms/briq`; Snippe gets
`/webhooks/payments/snippe` with each charge.

## The management tunnel

The `hashinet-tunnel` service (`apps/tunnel`) is the platform's end of the routers' tunnels
([ADR-0006](../engineering-decisions/0006-router-management-tunnel.md)). It runs on the host's
network with `NET_ADMIN` and owns the WireGuard interface, so the API needs no capability: its traffic
to a router leaves through the host and is masqueraded on the tunnel, and the router sees the one
address it accepts. It reads the peer list from `/api/internal/tunnel-peers` every 20 seconds, so
adding or deleting a router needs no shell. On the tunnel it relays the routers' portal-page fetches
(those paths and nothing else) and their RADIUS logins and session reports to `/api/internal/radius`
([ADR-0015](../engineering-decisions/0015-voucher-online-limit-through-radius.md)). All three calls
go to Traefik on the same host, never out through Cloudflare: TLS and the route still name
`PUBLIC_HOST`, so the certificate is checked, and a router's login is answered inside the
3 seconds it waits.

The host's firewall is the platform's, not this repository's. When the tunnel connects but routers
can't fetch their pages, or every sign-in fails after the router's RADIUS timeout, the host is
refusing the tunnel's traffic: check the platform's firewall before HashiNet's code.
