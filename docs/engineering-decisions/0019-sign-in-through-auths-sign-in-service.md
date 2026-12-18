# ADR-0019: Sign-in through auth's sign-in service, at hashinet.app

Status: accepted, 13 and 14 December 2026, by the owner (relayed by the workspace session on 13 December;
the domain and the fresh start on 14 December). Replaces ADR-0018 (sign-in with a passkey or a password on
Better Auth inside HashiNet), whose methods and rules it keeps (7 to 10 below).

## Context

HashiNet signed people in with Better Auth inside its own API (ADR-0018): a passkey, or a password then
the authenticator app, with email only to reset a password. Every Hashikome product now signs people in the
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
   Each fact has one source, with no fallback (owner, 15 December 2026): the ID token says which account
   signed in; its email, verified, and its name come from the standard userinfo endpoint; the service's
   `person` gives the ways in, which OpenID Connect has no standard claim for, and answers for an account
   after sign-in, when there is no access token. A missing answer stops the sign-in.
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
7. **The ways in** (kept from ADR-0018, and the service's): no self-registration, a person arrives by
   invitation; after the email, the same choice for every address, so no step says whether an account
   exists or has a passkey: **a passkey**, which signs in on its own, or **a password**, then the
   authenticator app's code for anyone who has one. No sign-in by an emailed code or link, no SMS, no
   third-party sign-in. Email resets a password (a link, never a code; the second factor is still asked
   after it), confirms an address, and confirms it's someone signed in with a password alone.
8. **An invitation ends with how the person will sign in:** a passkey first, or a password instead. Auth
   sends the invitation, naming the business, the role and who invited them (HashiNet's own team names no
   business); HashiNet keeps the invitation and its answers, and applies them at the callback.
   **No account exists until the person accepts** (owner, 15 December 2026): it is made, with the first and
   last name they give, when they set up their way in. The link is signed by auth, which checks it before
   the page names anyone, and opens again until then; auth's ID for the invitation ties it to HashiNet's.
   An address that already has an account signs in instead. An account of auth's without a name is refused,
   never named after its email. Auth holds one link per new address: a second team's invitation ends the
   first's link, and the first stays listed, waiting for the person once they sign in, and can be sent
   again.
9. **Protection** is ADR-0011's (9): a role that must protect its sign-in acts only from a session that
   used a passkey or the authenticator. A change to the ways in takes a session that proved them within
   10 minutes, or Confirm it's you (4).
10. **Getting back in is what auth supports; no recovery codes:** codes must be kept somewhere and found
    years later, which few people manage, and Zitadel offers none. Everything short of losing every second
    factor is the person's own, in the app: a forgotten password by the emailed link; a lost passkey or
    authenticator replaced with the other one. For anyone whose sign-in needs a second factor, a second
    factor is replaced only by another or by auth's support, never by email, or the inbox alone would open
    the account. Support is the platform's, in auth's console, never a product's.

## Consequences

- Identity and authorization stay apart: auth holds who a person is and how they sign in; HashiNet's
  `users` keep auth's `sub`, the person's name and email, and a snapshot of their ways in (whether they
  have a password and an authenticator, how many passkeys) for the access policy; memberships keep what
  HashiNet decides.
- HashiNet stores no passwords, authenticator secrets or passkeys; auth does. It keeps each session's refresh
  token, encrypted, to confirm it's you before a change.
- Sign-in emails (invitations, address confirmation, resets, Confirm it's you codes) come from auth's
  mailer in HashiNet's look, from HashiNet's `EMAIL_FROM` on notify.hashikome.com with replies to its
  support inbox; they don't count against HashiNet's own daily email share.
- HashiNet depends on auth's service being up to sign anyone in; a signed-in session keeps working
  without it until it expires.
- A lost authenticator, or a change of email, is made in auth's console; HashiNet's support verifies who
  is asking first, with Verify identity on Accounts (owner, 17 December 2026; ADR-0020).
- Leaving or being deactivated, and the deletion 30 days later, are HashiNet's (ADR-0020).
