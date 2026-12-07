# ADR-0018: Sign-in with a passkey or a password, on Better Auth inside HashiNet

Status: accepted, 7 December 2026, by the owner, from the approved prototype
(`prototypes/hearth-design/prototype`, amendments of 7 December; no recovery codes and support's
Reset sign-in, point 10, the same day) and the sign-in pattern every
Hashikome product now follows (workspace `plans/shared-identity/README.md`, M4). Replaces ADR-0007
(sign-in with email codes on Better Auth), now removed; its choice is listed below.

## Context

Only people with a membership sign in to HashiNet: Hashikome's platform staff and the people of each
business ([ADR-0011](0011-platform-and-business-scopes.md)). Guests never have accounts; a voucher is
their access. HashiNet signed people in with a passkey, or with an emailed 6-digit code followed by
an authenticator app for anyone who had one.

An emailed code made the inbox the way in: email is not an authenticator, every sign-in cost an email
and waited on its delivery, and Zitadel, which the products move to (workspace plan, M4), treats an
email code as a second factor only. The owner settled one pattern for every product on 7 December 2026:
a passkey first, a password as the fallback, the authenticator app as the second factor, and email
only to reset a password or confirm an address.

## Options considered

- **Email codes, then the authenticator** (ADR-0007, replaced). No password to store or reset, but
  the inbox signs people in, each sign-in sends an email, and it is not a method Zitadel offers.
- **A shared Hashikome identity service now.** Zitadel is being set up for the handbook first, then
  Soko; HashiNet moves when it fits (M4). Waiting would keep email codes until then.
- **A passkey or a password, on Better Auth, with the methods Zitadel supports**, so the screens and
  the people's credentials carry over when HashiNet moves.

## Decision

1. **Better Auth runs in `apps/api`** with its passkey and two-factor plugins and its email-and-password
   sign-in. No self-registration: a person is invited from a Team page, and only invited people with
   an active membership sign in. No sign-in by an emailed code or link, no SMS, no third-party sign-in.
2. **After the email, the same choice for every address**, so no step reveals whether an account
   exists or has a passkey:
   - **A passkey**, which signs in on its own: the server requires the device's PIN or biometric
     (WebAuthn user verification), and it cannot be phished. The email field also offers saved
     passkeys through the browser's autofill.
   - **A password**, then the code from an authenticator app (TOTP) for anyone who has turned one on,
     No device is ever trusted to skip the second factor, and there are no recovery codes (10).
   A wrong password and an unknown address get the same answer.
3. **Passwords** are 12 to 128 characters, hashed by Better Auth (scrypt). There is no rule on
   their make-up; the help suggests a few words together. A password is set or changed, never
   removed. Changing it asks for the current one and signs out the person's other sessions.
4. **Email only for resets and for telling the person**, from a named sender with Reply-To set to
   support, on the shared layout:
   - **Reset your password:** a link to `/reset-password`, its token in the fragment, working once for
     one hour; tokens are stored hashed. Sent only to someone with an active membership, at most 5 to
     one person in 15 minutes whatever address asks. Every request gets the same answer. Setting the
     new password signs the person out everywhere, then signs them in through the authenticator as
     usual. Someone with no password yet (a passkey only) gets one this way.
   - **Your password was changed:** for every change, reset or not; choosing a first password is not one.
   - No email confirms an address: an invitation's link, sent to that address, proves it.
5. **An invitation ends with how the person will sign in: a passkey first, or a password instead**
   (the workspace's shared sign-in pattern, invite-only: a passkey is offered where a person chooses how
   to sign in, never after a password sign-in). Accepting creates the person and their membership, then
   hands the browser that accepted it one one-time token, which works once, either way:
   - **Create a passkey:** the token signs that browser in (`POST /api/auth/invitation/sign-in`, a
     session as weak as a password's), the passkey is registered there and proves the session, and any
     password token left for the person is withdrawn. A cancelled prompt leaves the password path open.
   - **Use a password instead:** the token sets the first password, as a reset link's does, and ends its
     passkey sign-in; the person then signs in with it, through the authenticator once they have one.
   Only an invitation's token signs in: a reset link's is stored under another name. Someone who already
   signs in to HashiNet, with a password, a passkey or an authenticator app (whose code a sign-in by
   token would skip), gets no token and is sent to sign in. Tokens are read from request bodies
   only, never from an address.
6. **Protection is unchanged in kind** (ADR-0011, 9): a session signed in with a password alone is what
   one signed in with an email code was. A role that must protect its sign-in acts only from a session
   that used a passkey or the authenticator. Turning on, replacing or adding to the authenticator also
   asks for the password of someone who has one:
   Better Auth's own check, kept.
7. **Limits:** Better Auth's rate limits are on in every environment and kept in PostgreSQL: 5 password
   sign-ins, 3 reset requests, 5 resets, and 5 of each change that checks the password a minute from
   one client address. Wrong passwords do not lock the account, which would let anyone lock an owner
   out: repeated tries are slowed by a rate limit at the infrastructure level in front of HashiNet
   (owner, 7 December 2026), and a password alone never lets a role that must protect act.
   Breached-password checks are not used: they send part of each password's hash to a third party.
8. **Authentication and authorization stay separate tables.** Better Auth's `users`, `sessions`,
   `accounts` and `verifications` hold the identity, sessions, password hashes and reset tokens;
   memberships hold what HashiNet decides: role, scope and venues (ADR-0011), keyed by the user's id.
   HashiNet reads authorization only from memberships and does not use Better Auth's organization
   plugin. Routes the library offers that HashiNet does not use are refused (`auth-http.ts`).
9. Versions: the newest stable Better Auth, pinned (1.7.22 at this decision).

10. **Getting back in is what auth (Zitadel) supports; no recovery codes** (owner, 7 December 2026,
    workspace `plans/shared-identity/README.md`): codes must be kept somewhere and found years later,
    which few people manage, and Zitadel offers none.
    - **Everything short of losing every second factor is the person's own, in the app** (owner,
      7 December 2026): a forgotten password by the emailed link (the second factor still asked
      after it); a lost passkey or authenticator replaced with the other one (another passkey, or
      the app); the password changed. A second factor (a passkey or the app) is replaced only by
      another second factor or by support, never by email: otherwise the inbox alone would open the
      account, which Zitadel also refuses. Support is for the rest: someone left with no second
      factor (their only passkey or app lost), and every way in.
    - **Lost a passkey:** another passkey, or the password; someone without one, or who forgot it,
      resets it by the emailed link. A reset is a link only, never a code to type.
    - **Lost the authenticator app:** sign in with a passkey and remove the app in Account and
      security, or support removes it.
    - **Lost every way in:** support removes the passkeys, the app and the password, then a link to
      set a new password is emailed; only that link gets the person back in, so an old password
      someone else holds can't add a factor of its own first.
    - **Support's step** is Reset sign-in (`POST /api/team/:membershipId/sign-in-reset`): HashiNet's
      admin and managers, for HashiNet's team below them and a business's owner, never themselves or
      anyone holding a platform role at or above theirs, and only after confirming by phone that it's
      the person. It removes the authenticator app, or every way in, signs the person out
      everywhere, and is recorded in the audit log; nothing is removed unless the reset email was
      handed to the sender. The person is always told: "Your authenticator app was removed", or "Your
      sign-in was reset" with the link, each saying to email support at once if they didn't ask.
      Support never sets a password: the person makes every change from the link. After the move to
      auth, it is support's job in auth's admin panel.
    - **Only the platform resets a sign-in or changes an email address** (owner, 7 December 2026): a
      person belongs to the platform, one account with a membership in each business (8), so a
      business manages memberships (invites, roles, removal) and never someone's sign-in, which
      may open other businesses, HashiNet's team, and later other Hashikome products.
    - **HashiNet keeps only what belongs to HashiNet** (owner, 7 December 2026): memberships, roles,
      venues and its own sign-in screens. Managing accounts (finding any person, resetting a sign-in,
      changing an email) is auth's service and console, scheduled there for every product; HashiNet
      builds no more of it. Reset sign-in stays as it is until the move, then goes.

## What must hold

The separation of identity from memberships is what lets HashiNet move to Zitadel (M4): Better Auth's
part moves, memberships stay. The methods are Zitadel's (passkey, password with a TOTP second factor,
a reset link), so people keep them. Revisit this record then.

The move follows the owner's identity decisions of 7 December 2026 (workspace
`plans/shared-identity/README.md`, "Decisions"):

- HashiNet keeps its own sign-in screens, and its web talks only to its API, as now. The API calls
  auth.hashikome.com server to server for everything about the account (checking a password, passkey
  or authenticator code, lockout, creating an account, confirming an email, resets); Better Auth's
  part then goes.
- No single sign-on with other products, ever. Behind HashiNet a person has one account shared with
  the other products they are given, never named as Hashikome's or Shikome Technology's on HashiNet's
  screens.
- Nobody signs in with an unconfirmed email. Every HashiNet account already has one: an invitation's
  link proves it, and `platform:bootstrap` is run by HashiNet's own team.
- To settle at the move, as these differ from today: lockout is auth's then, so point 7's "no lockout"
  holds only while HashiNet runs Better Auth; passkeys are bound to `hashinet.hashikome.com` and work
  on other products only if the move binds them to `hashikome.com`, so passkeys made before it would be
  added again; and the steps around auth's checks (email confirmed, second factor, what comes next)
  wait on the sign-in service the workspace plan leaves open. HashiNet adds no copies of them.
