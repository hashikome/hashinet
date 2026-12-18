# Security

## Access and authorization

Everyone signs in through auth's sign-in service, in HashiNet's own screens, with their email and a
passkey, or a password then the authenticator app for whoever has one
([ADR-0019](engineering-decisions/0019-sign-in-through-auths-sign-in-service.md)). Auth holds the
passwords, authenticator secrets and passkeys, its limits and lockout, and the sign-in emails; HashiNet
stores none of them. There is no sign-up: `bun run platform:bootstrap-admin <email>` invites the platform's first
admin through auth, and an invitation is the only other way in
([ADR-0011](engineering-decisions/0011-platform-and-business-scopes.md)). The interface never gives the
admin role: only `bun run platform:transfer-admin <email>`, at a terminal at the server, moves it to
someone already on HashiNet's team, audited, and the old admin becomes a manager with their sessions ended. No step says whether an
address has an account.

The API relays each step to the service with HashiNet's key, on HashiNet's own network to it, naming
the visitor's address (resolved through `TRUSTED_PROXIES`) for auth's limits. A sign-in attempt is a row
named by an HttpOnly cookie (`hashinet_sign_in`, path `/api/auth`, 15 minutes) holding the service's
flow, the PKCE verifier and the state, so the browser holds nothing that finishes a sign-in elsewhere.
The callback takes the attempt by its state only in the browser whose cookie began it, exchanges the
code at Zitadel with the client secret and the verifier, and verifies the ID token against Zitadel's
keys. The token names the account alone: its email and name are read from Zitadel's userinfo with the
access token, and the sign-in stops if that fails, names another account or has no verified email.
Someone with no active membership and no invitation waiting gets no session, and auth's is ended.
HashiNet's session cookie (`hashinet_session`, 7 days, renewed as used) is stored only as its SHA-256;
the session keeps auth's session, to end it at sign-out, and the refresh token, encrypted. A reset
ends every session the person had. Tokens from links (a reset's, an invitation's) are taken from
request bodies only, never from an address; an invitation's page names who was
invited, and by whom, only once auth has checked the link's signature, and auth limits the tries.

Protection (ADR-0011, 9): HashiNet's team, owners and managers must protect their sign-in with an
authenticator app or a passkey; a passkey counts only with user verification. Protection is judged
by the session: one that signed in with a password alone reaches only Account and security (an
owner or manager may get set up for their first 7 days, without anything sellable). Once someone
has an authenticator it is asked for at every password sign-in, a reset included. Changing the ways
in takes a session that signed in with a passkey, the authenticator or an invitation within the last
10 minutes, or Confirm it's you, which starts from an ID token refreshed just then (a refused refresh
signs the person out): the session plus a passkey or the authenticator, or with neither, the password
then an emailed code. Turning the authenticator off takes a passkey. A change that removes or replaces
a way in ends the person's other sessions. There are no recovery codes: a lost phone means a passkey,
and a second factor is replaced only by another second factor or by auth's support, never by email
(ADR-0019, 10). HashiNet has no support tools for accounts.

Every route requires a session unless it is declared public; the API's access policy
(`apps/api/src/core/access/policy.ts`) decides what each role may do, from the session's active
membership, and every query a venue role can reach is scoped to its venues. Hiding a control in the
web is never the check.

Within the platform, an operator reaches only what is handed to them: the issues they hold, a
venue's onboarding and its router's install (add, script, setup, provision) only while they hold an
open issue there (`IssuesService.handedAt`), and never what a package costs. A business's guests
reach HashiNet's team only as counts per venue (ADR-0014, 1). An issue moves between people by one
conditional write, so a claim is exclusive. No venue serves a guest, on the portal's routes, until
its business's owner has protected their sign-in (`GuestService.routerOf`).

## Captive portal

The portal is public and reachable before guests authenticate, so it is the most exposed
surface:

- Voucher codes are 12 digits from a cryptographic generator (about 39.9 bits), never
  `Math.random`, and never travel in a URL query: a code is made by its sale and shown in the
  sale's answer, QR codes and the router's redirects use fragments, which reach no server or log. Showing codes to
  staff is recorded in the audit log.
- A voucher code is the hotspot username and password. It goes from the portal to the API and
  from the API to the router, never over the WiFi in clear, and no API response carries it
  ([ADR-0008](engineering-decisions/0008-captive-portal.md)). No voucher is stored on a router.
- Routers ask HashiNet for every login over RADIUS, through the management tunnel only
  ([ADR-0015](engineering-decisions/0015-voucher-online-limit-through-radius.md)). The tunnel service
  listens on the platform's tunnel address and relays each packet with the router's tunnel address to
  an internal route under its own secret; the API answers only a known router whose request is signed
  with that router's own secret (Message-Authenticator required), and a code only with the one-minute
  admission the portal's sign-in left. A device coming back by MAC address takes no place another
  device holds.
- A voucher's switch PIN is 4 digits from a secure generator, never an obvious one, kept only as an
  HMAC under `PIN_KEY` bound to the voucher, and shown once, in the sign-in's HTTPS answer to the
  device that started it. Wrong PINs count per device on the voucher: three make that device wait 15
  minutes, and six lock it out of moving the voucher until staff release it. As a MAC address costs
  nothing to change, fifteen wrong from any devices within the hour make every move to the voucher
  wait 15 minutes. Devices holding a place are never stopped. Tries are counted under a lock on the
  voucher, so racing doesn't add them, and a waiting or locked device is refused before any router
  call. Expiry keeps the PIN, as an outage's time given back can revive the voucher; a release
  clears it and the tries.
- Guests never reach the platform's tunnel address: router setup drops forwarded traffic from the
  hotspot network to it, ahead of the hotspot's own rules, letting through only the portal's web
  port when the portal is served from that address (a LAN, the router sim). The tunnel service
  relays at most 64 RADIUS requests at once and drops the rest, and refuses to start without the
  tunnel address's IP, which would bind every interface on the host.
- Only the API signs a device in. The router accepts no login over the network, so nothing can
  guess at it, and setup fails if an http login method is enabled.
- Everything the router passes to the portal is untrusted, since it travels through the guest's
  browser. The router must be registered, `mac` and `ip` must match strict formats and the router
  itself must see that device. A MAC address decides nothing it would matter to forge.
- Failed codes are limited per client address and per device, and only a good code reaches a
  router, so the public route cannot be used to drive router connections.

### Public endpoints

Reviewed 30 October 2026. Everything else requires a staff session.

| Endpoint | Why public | What protects it |
| --- | --- | --- |
| `GET /api/health`, `/api/health/ready` | The platform's checks | Says nothing but up or down |
| `/api/auth/*` | Signing in, through auth's sign-in service | ADR-0019: auth's limits by the visitor's address, one answer for every address, the attempt bound to its browser's cookie, link tokens in bodies only |
| `POST /api/guest/context` | The portal page | Registered router; read-only wording and prices |
| `POST /api/guest/redeem` | Taking a voucher into use | Attempt limits, a lock on the voucher, its venue, blocked devices, the router seeing the device; the answer carries the switch PIN, so `no-store` |
| `POST /api/internal/radius` | The tunnel service relays the routers' RADIUS | Reachable through Traefik; the tunnel-peers bearer secret, then the router's own RADIUS secret on the packet |
| `GET /api/internal/tunnel-peers` | The tunnel service's peer list | Reachable through Traefik; the tunnel-peers bearer secret |
| `POST /api/guest/session` | The router's status pages | Time and data only, never a code; any origin, no cookies |
| `POST /api/guest/payments` | Buying on the portal | Every check before a prompt; limits per number, device and address |
| `POST /api/guest/payments/status` | The paying session's receipt | Needs the session's secret; without it a payment does not exist |
| `POST /webhooks/payments/:provider`, `/webhooks/sms/:provider` | Provider reports (only a provider set up here; others 404) | Signature over the exact bytes; each event once; bodies never logged |
| `GET /api/guest/brand/:ownerId/:file` | A venue's or business's logo before login | Only names the API makes; re-encoded images, `nosniff`, no listing |
| `GET /portal/hotspot-files/:routerId/:name` | Routers pull them while provisioned | Named files only; the portal's address and router id, no secret |
| `/ws/live` | Not public: listed because guards do not cover it | Its upgrade signs in as a route would, and checks the origin |

What remains open is in ADR-0008.

## Boundary validation

Every request body, query and external callback is validated at the API boundary before it
reaches domain logic. Webhooks are verified by signature. Router credentials and tunnel keys are stored sealed and never returned; the bootstrap script
is the one response carrying a router's API password, uncached. Testing a connection never
reuses a stored password: a saved router is probed at its stored address only. The live socket (`/ws/live`) signs its upgrade in like any route and refuses other origins;
managers receive only their venues' updates. A write carrying a session cookie
is refused unless it comes from the web's own origin, since a cross-site form post needs no
CORS preflight. Errors say what went wrong for the caller, never why internally: an
unexpected failure is a plain 500, reported to Sentry.

## Personal data

HashiNet holds staff emails; for guest devices, the MAC address, device name and type, and
sessions; a guest's mobile number on a sale (required for mobile money, optional for cash) and on a
refund by mobile money, with its reference; and once mobile money is on (slice 6), a paying customer's mobile number
and payments. Venue roles see devices, sales and customers only at their venues; a block or a removal
of a device is its business's own. External telemetry
never carries personal data unredacted. Development and tests use invented data; real
customers' data never enters the
repository, `ref/` or logs.

## Credentials

Secrets never enter the repository, `ref/` or logs. The application gets its configuration in
two ways and needs nothing else to start:

- **Docker secrets** for values that should not sit even in an env file (database URLs,
  signing and encryption keys, provider keys, error-reporting DSNs): external to the stack,
  mounted at `/run/secrets/<name>` and passed as `<NAME>_FILE`. A set `<NAME>_FILE` wins; if it
  cannot be read or is empty, the API fails at startup, not at first use. The stack receives each
  secret's versioned name (`<NAME>_SECRET=hashinet_<name>_YYYYMMDD_vN`), never its value.
- **Environment variables** from an env file for everything else, including local development.

There is one template, `.env.example` at the repository root, listing each key; the web, its own
app, keeps `apps/web/.env.example`. It is never named for an environment, as env files are used
wherever the code runs: copy it, fill in the values that fit that environment, and keep the copy
out of the repository.

Each product stands alone: a credential shared between products still reaches this one as its own
Docker secret, and the application never reads another product's configuration. Where an operator
keeps these values is their own concern, so no document, script or application code names a
password manager or a path on someone's machine. Whatever holds them, the service ends up with an
env file whose values fit its environment. The running application never receives migrator
or administrator database credentials; migrations get their own `DATABASE_URL_FILE`.

To move a value to a Docker secret, first release an image that reads `<NAME>_FILE`, then change the
stack. The other way round, the image ignores the file and the feature stops without an error.

In production, each release creates any Docker secret the server lacks from `hashinet/docker-secrets.json`
in the private `hashikome/secrets` repository, where every value is encrypted under its versioned name
and opens only for this repository's `production` environment (`hashikome/actions/docker-secrets`). To
rotate one, add the value under a new name there, point the stack at it and release.

Router API passwords, tunnel private keys, and a paid voucher's switch PIN are encrypted at rest
with AES-256-GCM (`SecretBox`) under `ENCRYPTION_KEY`, which the API requires at start; a tampered
value fails to decrypt. Router passwords and tunnel keys are never returned to clients; the PIN
goes only to the session that paid (proved by its secret), once, and is then cleared.

## Telemetry

Logs and Sentry receive only allowlisted wide-event fields, and every string is redacted of
voucher codes, credentials, connection-string passwords, emails, MAC addresses and phone
numbers (`apps/api/src/core/observability/redact.ts`). Sentry collects no request data: every
`dataCollection` category is off, because Sentry 11 collects them by default.
