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
  copies: `hashinet_signin_key_<date>_v1` and `hashinet_signin_client_<date>_v1`. Email links:
  `/reset-password?token=`, `/invite?invite=`, `/sign-in`; support `https://auth.hashikome.com/support`.
  Sending from `hashinet.app` needs Paul's Resend domain and key; until then auth sends HashiNet's
  emails from HashiNet's current `EMAIL_FROM` (notify.hashikome.com), replies to its support inbox.
  The service appends the query: `/reset-password?token=<user>.<code>`, `/invite?invite=…`. Invitation
  words are fixed ("Join HashiNet", "You've been invited to HashiNet."); HashiNet's invitation page names
  the team and the role. Infra's branch `hashinet-app` allows both hosts and the network. Released on
  Paul's go.
- [ ] infra: `hashinet.app` in the deploy agent's allowances (`deploy/agent/products.json`), its route,
  and `hashinet.hashikome.com` redirecting; Cloudflare DNS and certificate for `hashinet.app` (Paul).
- [ ] HashiNet API: the sign-in service client; sign-in, sign-out, invitations, Settings › Sign-in and
  security and Confirm it's you through it; HashiNet's session from the OIDC code exchange.
- [ ] HashiNet web: the same screens on the new API (the prototype's `account.js` round of 13 December
  2026 is the approved design for Settings).
- [ ] Remove Better Auth: its tables (a migration), `apps/api/src/core/auth/*` it backs, password emails,
  the reset budget, `PasswordResetBudget`, the web's passkey and password helpers it needs; ADR-0018.
- [ ] Platform staff's account view shows what auth's support checks for a lost authenticator: the
  business or venue name, the last payment's amount and date, the paying number's last digits.
- [ ] Rehearsed locally against a local auth (Zitadel and `auth-signin`).
- [ ] Released at `hashinet.app`; production data wiped on Paul's explicit go; Paul re-enrols; accepted
  live.

## Surprises & Discoveries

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

Filled in as each step starts: the commands, the expected output, and what proves it.

## Validation And Acceptance

- Local: `bun run verify`; integration tests against a stub of the service's closed answers; a rehearsal
  against a local auth signs in with a passkey, with a password then the authenticator, accepts an
  invitation, changes the name with Confirm it's you, and refuses a call with another product's
  `client_id` (`not-yours`).
- Live: at `https://hashinet.app`, Paul signs up from an invitation, adds a passkey, signs out and in with
  it; `hashinet.hashikome.com` redirects; HashiNet's database holds no credential.

## Idempotence And Recovery

Until the release, Better Auth stays in `main`; the move lands as one release. If it fails live, the
previous image is redeployed with its database (the wipe happens only after the new sign-in works).

## Artifacts And Notes

None yet.

## Interfaces And Dependencies

- auth: `auth-signin` (contract above), its HashiNet setup, and the `confirm-id-token` release.
- infra: the deploy agent's allowances and the route for `hashinet.app`.
- Paul: DNS for `hashinet.app`, the go for each release, and the go to wipe production data.
