# Sign-in through auth's sign-in service, at hashinet.app

This ExecPlan is a living document, kept by [PLANS.md](../../../PLANS.md). The decision is
[ADR-0019](../../engineering-decisions/0019-sign-in-through-auths-sign-in-service.md).

## Purpose / Big Picture

Today HashiNet signs people in itself, with Better Auth (ADR-0018). After this plan, a person opens
`https://hashinet.app`, signs in on HashiNet's own screens with a passkey or a password (then the
authenticator app if they have one), and auth's sign-in service does the checking, sends any email in
HashiNet's look, and holds the credentials. HashiNet keeps its screens, its session and its memberships;
it no longer stores a password, an authenticator secret or a passkey. `hashinet.hashikome.com` redirects
to `hashinet.app`. Everyone, the owner included, starts fresh: there is nobody else to carry over.

## Progress

- [x] (2026-12-14) Decision recorded (ADR-0019); the contract read; Better Auth's hash format checked
  against auth's verifiers (moot after the fresh-start decision, kept in Surprises).
- [ ] auth: HashiNet's Zitadel project (one role, "member"), its Web application (callback
  `https://hashinet.app/api/auth/callback`, PKCE, role assertion, refresh-token grant), its key
  (`auth_signin_hashinet_<date>_v1`), its network `auth-signin-hashinet`, passkey domain `hashinet.app`,
  `grantDefaultRole: never`, invitable role `member`; its email look (name, logo, colours, sender).
  Prepared on auth's branch `hashinet-signin` (14 December 2026; invite-only, organization "HashiNet's
  people"); at go-live auth's `bootstrap.py product hashinet` makes the project, app and key. HashiNet's
  copies: `hashinet_signin_key_<date>_v1` and `hashinet_signin_client_<date>_v1` (the OIDC client secret; the
  app is confidential, Basic auth plus PKCE). Email links:
  `/reset-password?token=`, `/invite?invite=`, `/sign-in`; support `https://auth.hashikome.com/support`.
  Email stays on notify.hashikome.com: Resend's plan holds no more domains (Paul, 14 December 2026),
  so auth sends HashiNet's emails from HashiNet's `EMAIL_FROM` there, replies to its support inbox.
  The service appends the query: `/reset-password?token=<user>.<code>`, `/invite?invite=…`. Invitation
  words are fixed ("Join HashiNet", "You've been invited to HashiNet."); HashiNet's invitation page names
  the team and the role. Infra's branch `hashinet-app` allows both hosts and the network. Released on
  Paul's go.
- [ ] infra: `hashinet.app` in the deploy agent's allowances (`deploy/agent/products.json`), its route,
  and `hashinet.hashikome.com` redirecting; Cloudflare DNS and certificate for `hashinet.app` (Paul).
- [x] (2026-12-14) HashiNet API: the sign-in service client; sign-in, sign-out, invitations, Settings ›
  Sign-in and security, Confirm it's you and Leave HashiNet through it (Leave replaced by ADR-0020's 30 days, Decision Log); HashiNet's session from the OIDC
  code exchange (branch `sign-in-service`, not merged). Tests run against an in-memory stand-in.
- [x] (2026-12-14) HashiNet web: the sign-in, reset, invitation and Settings screens on the new API, as
  the prototype's `account.js` round of 13 December 2026. Walked in a browser against the stand-in: a
  password sign-in, Confirm it's you with the password and an emailed code, the authenticator set up,
  a sign-in with it, and an invitation accepted from its link at 390 wide. The reset page asks auth's
  `reset/check` which address its link is for and shows it before the form (a wrong link says so
  first; the address also lets a password manager save the new password under it).
- [x] (2026-12-14) Remove Better Auth: its tables (the migration, which refuses to run while anyone is in
  `users`), its code, emails and reset budget, and its packages. ADR-0018 removed; ADR-0019 carries its
  lasting rules (7 to 10), and the docs describe the service.
- [x] (2026-12-14) auth built what HashiNet asked (Paul confirmed): `invitations` answers `sub` and takes
  `team`, `as` and `inviter` (cut to 120, 60 and 80 here); `invitations/revoke` ends a withdrawn
  invitation's link (and a never-set-up account it made). HashiNet sends all three and revokes when it
  withdraws the last invitation waiting for an address. On auth's branch `hashinet-signin` (0ca2aa222),
  not released; contract workspace d3d47a9.
- [ ] Release inputs at go-live: `SIGNIN_KEY_SECRET`, `SIGNIN_CLIENT_SECRET`, `OIDC_CLIENT_ID` in
  `deploy/release.json`, and `PUBLIC_HOST` hashinet.app. HashiNet serves hashinet.app alone:
  hashinet.hashikome.com 301s to it at Cloudflare (infra, path kept, applied with HashiNet's release),
  and there are no routers or guests yet: the first router is set up on hashinet.app when it arrives
  (Paul, 14 December 2026). Routers reach the API only through the tunnel (`wg.hashikome.com`, unproxied), and its
  RADIUS relay calls the API through Traefik by `PUBLIC_HOST`, so neither depends on the old name.
- [x] (2026-12-14) Finish-work: code review fixed in 7b90c0a (a wrong password or code is the person's
  refusal, not "unavailable"; the callback's relink lookup failing redirects; Confirm it's you keeps the
  rotated refresh token; the account dialog's authenticator dead ends; "Lost your phone? Use a passkey"
  starts a new attempt). Security review: auth's `person` answered not-recognised for any Zitadel
  error, and HashiNet relinks an old account on that answer; auth answers it only for Zitadel's 404
  (auth 2a4f06ec1, in the release that takes HashiNet live). Two live accounts can't share an address
  (Zitadel's usernames are unique). To try against the real auth: replacing the authenticator sends
  the current code twice (Confirm it's you, then the switch).
- [x] (2026-12-15) Dropped: platform staff's account view showing what auth's support checks for a lost
  authenticator. Prototyped on Accounts, then the owner: "do we really need it here now that I look at
  it? I think it's in the way". Support confirms a caller its own way (a call back to the number on file). Reversed 17 December 2026:
  the same facts come back as Verify identity on Accounts, typed and counted, never shown (ADR-0020, 6).
- [x] (2026-12-14) Rehearsed locally against a local auth (Zitadel v4.20.6 and `auth-signin`, auth's
  `deploy/dev`, branch `hashinet-signin` 1626cf1ea), in a browser with a virtual authenticator: the
  platform admin invited by `platform:bootstrap-admin` and accepted from auth's email; a password sign-in kept
  to Account and security; a passkey added after Confirm it's you (password, then auth's emailed code);
  a passkey sign-in; a manager invited ("Rehearsal Admin invited you to HashiNet's team on HashiNet, as
  a manager.", since worded "invited you to HashiNet, as a manager.") who joined with a passkey; the authenticator set up, the official name changed, and a
  password-then-authenticator sign-in. Auth's own tests cover `not-yours`; HashiNet answers it as
  unavailable (integration test).
- [x] (2026-12-15) Invitations on auth's new contract (no account until accepted), with every signed-out page
  redrawn without its card, as the owner approved in the prototype. Rehearsed against the local auth
  (`invite-on-accept` d96eee799): the first admin, a new manager by password and one by passkey, a new
  owner's three steps then a passkey, an existing account by `?invite=`, and links used, forged, replaced,
  and revoked during a set-up; names and emails arrive from userinfo. Ships together with auth's release.
- [ ] Released at `hashinet.app`; production data wiped on Paul's explicit go; Paul re-enrols; accepted
  live.

## Surprises & Discoveries

- Auth's code differs from the contract's draft (14 December 2026): `/v1/` routes, the `email-code` step,
  `person` answering counts, `setup/totp/*` answering no flow, 401 for a refused key. HashiNet follows
  the code.
- An invitation's link is signed by auth (15 December 2026), so the page asks auth to check it, then shows who
  invited whom. Auth limits tries on a dead link: after a few, the page says to wait.
- Auth holds one link per new address: a second team's invitation ends the first's link. The first stays
  listed, waits for the person once they are signed in, and can be sent again.
- Two devices setting up from one link: once one finishes, the other is told there is an account (auth
  5934b1d19).
- Tries on a replaced link locked its replacement too, as auth counted them by address; it counts them by link
  since auth a75a9d550.

- Better Auth stores `saltHex:keyHex` (scrypt N=2^14, r=16, p=1, 64-byte key, the password NFKC-normalised)
  and feeds scrypt the salt as its 32-character hex text, not the 16 bytes it encodes. Zitadel's `scrypt`
  verifier (auth `internal/crypto/passwap.go`, limits N 2^14–2^20, r 8–32, p 1–16) takes
  `$scrypt$ln=14,r=16,p=1$<base64 of the hex text>$<base64 of the key>` (no padding). Not needed: HashiNet
  starts fresh (Paul, 14 December 2026).
- No product calls `auth-signin` yet (14 December 2026): Ntumie's slice 4 and Soko plan to. HashiNet may be
  the first; what it learns goes back to the contract through the workspace session.

## Decision Log

- Decision: start fresh; carry no people, credentials or sessions over.
  Rationale: the owner is HashiNet's only real person (Paul, 14 December 2026), and passkeys can't move
  to a new domain anyway. Date: 2026-12-14.
- Decision: move to `hashinet.app` in the same release. Rationale: the passkey domain changes once, with
  the sign-in (Paul, 13 and 14 December 2026). Date: 2026-12-14.
- Decision: memberships stay HashiNet's; Zitadel holds one project role that says only "may use
  HashiNet". Rationale: ADR-0011's scopes and venues are HashiNet's own model, read through one access
  policy; auth knows people, not venues. Date: 2026-12-14.
- Decision: HashiNet stops calling `account/leave`; after a Leave or a Deactivate has waited 30 days,
  HashiNet deletes the person's own data (the books keep their name), then calls `people/remove {sub}`, retried until it answers `{}`. The
  callback (Concrete Steps 3) then has two more cases: a leaving person gets a session that reaches only
  the scheduled-for-deletion page, a deactivated person none. Rationale: ADR-0020 (owner, 17 December
  2026); built as build-in-slices' "People's lifecycle", which removes the client's `leave`.
  Date: 2026-12-17.
- Decision: Confirm it's you sends a fresh `idToken` (refresh-token grant, offline_access), never `sub`.
  Rationale: the contract's change of 13 December 2026 (workspace ff8789f). Date: 2026-12-14.

## Outcomes & Retrospective

To be written when the plan completes.

## Context And Orientation

- The contract: workspace `plans/shared-identity/tasks/sign-in-service.md` (steps, error codes, endpoints,
  limits, setup). Read it before any code: the service has no screens and answers with closed sets.
- Today's sign-in: `apps/api/src/core/auth/` (Better Auth: `create-auth.ts`, `auth.module.ts`,
  `auth-http.ts`, `invitation-sign-in.ts`, `password-emails.ts`, `password-reset-budget.ts`,
  `passwords.ts`); the principal from a session `apps/api/src/core/access/principal-from-session.ts`; the
  web's `apps/web/app/(auth)/sign-in/`, `apps/web/app/(app)/account/sign-in/`, `apps/web/lib/passkeys.ts`,
  `apps/web/lib/passwords.ts`, `apps/web/lib/session.tsx`, `apps/web/components/people/choose-sign-in.tsx`.
- Invitations: `apps/api/src/people/invitations/` and `apps/api/src/people/team/`; they create
  memberships and, today, the account. With the service, an invited person without an account sets one
  up through it, and HashiNet records the membership.
- Secrets: Docker secrets per product (`docs/SECURITY.md#credentials`); the key is one more.

## Plan Of Work

1. With the workspace session: ask auth for HashiNet's setup (Progress, item 2) and infra for the domain.
2. API: a `SignInService` client in `apps/api/src/core/auth/` (the key, `X-Visitor-IP` and
   `X-Visitor-Agent` from the edge, one method per endpoint, closed answers typed in `@hashinet/types`); the
   OIDC code exchange and HashiNet's session at `done`; the routes the web calls, by step.
3. Web: the sign-in, invitation and Settings screens call those routes; their look stays (the prototype).
4. Remove Better Auth and everything only it used; one migration drops its tables.
5. Rehearse against a local auth, then release at `hashinet.app` with Paul.

## Concrete Steps

Built on the local branch `sign-in-service` against auth's code (`deploy/signin/service.py`, `settings.py`,
`base.py` on auth's `hashinet-signin`), which wins over the contract's draft where they differ: endpoints are
`POST /v1/<endpoint>`; `next` also has `email-code`; `person` answers a passkey count and booleans for a
digits-only `sub`; `setup/totp/*` answer without a flow; outside the closed errors, a bad key is 401
`not-allowed`, and Zitadel or the mailer down is 500 or 503 `unavailable`.

The shape HashiNet builds (14 December 2026):

1. **A sign-in attempt** is a row (`sign_in_attempts`) named by a random handle in an HttpOnly cookie, for
   15 minutes: the service's flow handle, the PKCE verifier, the OIDC `state`, what the attempt is for
   (sign in, reset, invitation), the invitation's answers to apply at the end, and which factors the steps
   relayed. The flow handle, verifier and state never reach the web.
2. **The web calls `/api/auth/*` by step** (start, identify, passkey, password, totp, email codes, password
   change, reset, invitation, set-up); the API relays each to the service and answers the step and its
   closed error, in HashiNet's words.
3. **At `done`** the browser opens `callbackUrl` (`/api/auth/callback`): the API checks `state`, exchanges
   the code at Zitadel's token endpoint (client ID, client secret, PKCE), verifies the ID token (signature
   by Zitadel's keys, issuer, audience, expiry), reads the email and name from Zitadel's userinfo, and
   finds or creates the person by `sub`. An invitation's
   answers are applied then, in one transaction (the membership, or the new business). A person with no
   active membership and no pending invitation gets no session, and the service's session is ended.
4. **HashiNet's session** is a row with a hashed random token in an HttpOnly cookie; it keeps how it signed
   in (a passkey when `credentialId` came back; the authenticator when a `totp` step passed; else the
   password), the service's signed `session` for sign-out, and the refresh token encrypted with
   `ENCRYPTION_KEY` (AES-GCM), for Confirm it's you. The guard reads only HashiNet's database: whether the
   person is protected (a passkey or the authenticator) is kept on the person, written at each sign-in from
   `person` and after each change in Settings.
5. **Settings › Sign-in and security** runs every change on a fresh flow: the sign-in's own for 10 minutes
   (kept with the session), else Confirm it's you (`confirm/start` with an ID token from a refresh made just
   before). HashiNet's own proof rules (`proof.ts`) go: the service holds them.
6. **Invitations:** HashiNet records its invitation (scope, role, venues) and asks the service to invite the
   address to the one role, `member`; the service emails the link and answers its ID for the invitation, which HashiNet keeps. The invitation
   page has the link checked by `invitations/accept`, which answers that ID and uses nothing up, shows the
   team and role, collects the names and what the invitation needs, then sets up a way in, which makes the
   account. Someone who already has an account gets the service's `/sign-in?invite=` link; after signing
   in, their pending invitations are theirs to accept. Invitations no longer count against HashiNet's email
   share (ADR-0019).
7. **Tests** run the client against a stand-in of the service's answers (`test/support/sign-in-stand-in.ts`)
   and the token endpoint against a local key pair; the rehearsal against a local auth comes after.

## Validation And Acceptance

- Local: `bun run verify`; integration tests against a stub of the service's closed answers; a rehearsal
  against a local auth signs in with a passkey, with a password then the authenticator, accepts an
  invitation, changes the name with Confirm it's you, and refuses a call with another product's
  `client_id` (`not-yours`).
- Live: at `https://hashinet.app`, Paul signs up from an invitation, adds a passkey, signs out and in with
  it; `hashinet.hashikome.com` redirects; HashiNet's database holds no password, authenticator secret or passkey (only the
  refresh token, encrypted, for Confirm it's you).

## Idempotence And Recovery

Until the release, Better Auth stays in `main`; the move lands as one release. If it fails live, the
previous image is redeployed with its database (the wipe happens only after the new sign-in works).

## Artifacts And Notes

None yet.

## Interfaces And Dependencies

- auth: `auth-signin` (contract above), its HashiNet setup, and the `confirm-id-token` release.
- infra: the deploy agent's allowances and the route for `hashinet.app`.
- Paul: DNS for `hashinet.app`, the go for each release, and the go to wipe production data.
