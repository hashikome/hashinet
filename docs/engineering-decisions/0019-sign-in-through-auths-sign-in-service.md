# ADR-0019: Sign-in through auth's sign-in service, at hashinet.app

Status: accepted, 13 and 14 December 2026, by the owner (relayed by the workspace session on 13 December;
the domain and the fresh start in this session on 14 December). To be implemented by
[the sign-in-service ExecPlan](../exec-plans/active/sign-in-service.md); until it lands, sign-in is
[ADR-0018](0018-sign-in-with-a-passkey-or-a-password.md)'s, which this record then replaces and removes.

## Context

HashiNet signs people in with Better Auth inside its own API (ADR-0018): a passkey, or a password then the
authenticator app, with email only to reset a password. Every Hashikome product now signs people in the
same way through one service in auth's stack, `auth-signin`, in front of Zitadel (workspace
`plans/shared-identity/tasks/sign-in-service.md`, the contract). Each product keeps its own screens and
brand; the service holds the steps around Zitadel's checks and sends the sign-in emails in the product's
look. A passkey is bound to its domain, and HashiNet has registered `hashinet.app` for itself.

HashiNet has one real person signing in, its owner (14 December 2026): nothing needs carrying over.

## Options considered

- **Stay on Better Auth (ADR-0018).** Works today, but HashiNet would keep its own copy of every sign-in
  step, reset email and protection rule that auth now holds once for every product, and its own password
  storage.
- **Move to the service, carrying people over.** Zitadel can verify Better Auth's scrypt hashes once
  converted (checked 14 December 2026: N 2^14, r 16, p 1 are within auth's limits; the salt is the stored
  hex text itself), but passkeys can't move to a new domain, so everyone re-enrols a passkey anyway.
- **Move to the service, at hashinet.app, starting fresh** (chosen). No hash conversion, no import, no
  migration of sessions or authenticators: the one person re-enrols.

## Decision

1. **HashiNet's API calls `auth-signin`** over its own private network (`auth-signin-hashinet`) with its
   own key, as the contract says. HashiNet's screens (sign-in, invitations, Settings › Sign-in and
   security) stay HashiNet's, in its brand; the service answers with steps and closed error codes.
2. **HashiNet keeps its own session.** At `done` the API exchanges the OIDC code for tokens, reads the
   person's `sub`, and starts HashiNet's session, as today; `sign-out` ends the service's side too.
3. **Memberships stay HashiNet's** (ADR-0011): who a person is comes from auth (`sub`, name, email); what
   they may do in HashiNet (scope, role, venues) is still the membership's, read through the one access
   policy. Zitadel holds one HashiNet project role that only says the person may use HashiNet.
4. **Confirm it's you** before a sensitive change uses the contract's `confirm/start` with a fresh
   `idToken` from the person's refresh token (offline_access, the refresh-token grant), never their
   `sub`; a failed refresh signs them out. Rules stay as the owner set them on 13 December 2026: the
   session plus a passkey or the authenticator; with neither, the password then an emailed code; a lost
   authenticator without a passkey goes to support.
5. **The domain moves with it:** `hashinet.app` serves the app, the API and the passkey domain;
   `hashinet.hashikome.com` redirects there.
6. **Fresh start:** no people, credentials or sessions are carried over. Better Auth, its tables, its
   emails and HashiNet's password-reset limits are removed in the same change (pre-deployment policy:
   no shim). Production data is wiped only with the owner's explicit go at cutover.

## Consequences

- HashiNet stores no passwords, authenticator secrets or passkeys; auth does. It keeps each session's refresh
  token, encrypted, to confirm it's you before a change.
- Sign-in emails (address confirmation, resets, invitations' accounts) come from auth's mailer in
  HashiNet's look; they don't count against HashiNet's own daily email share.
- HashiNet depends on auth's service being up to sign anyone in; a signed-in session keeps working
  without it until it expires.
- Auth's support checks for a lost authenticator ask facts HashiNet holds (the venue or organization's
  name, the last payment's amount and date, the paying number's last digits); HashiNet shows them for an
  account on its operators' view.
