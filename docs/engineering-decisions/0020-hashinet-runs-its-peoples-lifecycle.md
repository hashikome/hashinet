# ADR-0020: HashiNet runs its own people's lifecycle

Status: accepted, 17 December 2026, by the owner, for every Hashikome product (relayed by the workspace
session; workspace `plans/shared-identity/tasks/sign-in-service.md`, "Decided (Paul, 17 December 2026): each
product runs its own people's lifecycle", 03c839a, revised the same day in 9126219). Widens
[ADR-0014](0014-service-access-and-venue-lifecycle.md)'s archiving (5). To be built by
[build-in-slices](../exec-plans/active/build-in-slices.md) ("People's lifecycle"), after a prototype round.

## Context

Since ADR-0019, auth holds each person's account and HashiNet holds the person: their memberships, their
sessions, their copy of the name and email. Leave HashiNet, as built on 14 December 2026, deleted the
account at auth at once (`account/leave`) and removed the person's memberships in the same step. Nothing
let a platform admin end someone's access, and nothing undid either.

## Options considered

- **Leave at once, through `account/leave`** (as built on 14 December 2026). Simple, but a stolen
  session, or a stolen admin session, wipes an account with no way back.
- **Delete through auth's console.** Leaves HashiNet's data, and its copy of the email, behind.
- **HashiNet ends access first and deletes the person's own data after 30 days** (chosen).

## Decision

1. **A person and a business have separate lifecycles.** HashiNet creates its people, so HashiNet removes
   them; auth holds the account and nothing else. A business is HashiNet's own record with its own
   lifecycle (ADR-0014). HashiNet's platform admin reaches only HashiNet's people.
2. **Records keep the person's name.** What a person did in a business (sales, refunds, cash, the audit
   log) stays as written, under their name, marked deactivated once they are. Deleting a person never
   rewrites a business's records.
3. **Two actions end a person's access; neither deletes at once.**
   - **Leave**, by the person, on Account and security, signs them out at once. Their account at auth is
     untouched, so within 30 days they can sign in, reach only "Your account is scheduled for deletion
     in N days", and cancel.
   - **Deactivate**, by the platform admin, on Accounts, ends access only: signed out, sign-in refused,
     data and records kept. Only the platform admin reactivates. It acts on someone else's access, so it
     asks for Confirm it's you; a platform admin may deactivate another admin.
   - **After 30 days, either way,** HashiNet deletes the person's own data (their profile, contact
     details and settings), then calls auth's `people/remove {sub}`, retried until it answers `{}`.
     HashiNet no longer calls `account/leave`; auth's email says HashiNet deleted the account.
4. **A business is deleted only as a business.** Its owner closes it, or the platform admin suspends it
   (ADR-0014); a closed business is deleted with its records after 30 days. HashiNet's own books about
   it are not its records: the invoices HashiNet issued to it and the payments it received stay exactly
   as issued, the buyer's name, address and TIN included, until the tax retention period ends (about
   five years; the accountant confirms it), then go. What they pointed to and is gone (a venue, a
   member) shows as the name written on them, with no link (owner, 17 December 2026).
5. **A sole owner can't just go.** While someone is the only owner of a business, they can't leave and
   the platform admin can't deactivate them: ownership first passes to another member, or the business
   is closed. When an owner is gone or abusive, the platform admin suspends the business, then hands it
   to another member or closes it. The only admin of HashiNet can't leave either.
6. **What changes the account itself stays in auth's console**: resetting a sign-in (a lost
   authenticator) and changing someone's email. HashiNet's support only verifies who is asking first,
   its own way (a call back to the number on file, owner, 15 December 2026); HashiNet has no screen for
   it.

Why: a stolen session, an admin's included, must not be able to wipe an account or a business at once.

## Consequences

- A person has a state beside their memberships: active, leaving (since a date) or deactivated (since a
  date). Memberships stay while the 30 days run, so Cancel and Reactivate restore them as they were.
- A record names its person in a way that outlives the person's own data, and shows "deactivated" beside
  the name once they are.
- The callback gives a leaving person a session that reaches only the scheduled-for-deletion page, and
  refuses a deactivated one.
- A daily job deletes the people and the closed businesses whose 30 days have passed, and HashiNet's
  invoices and payments for a deleted business once their retention period ends; for a person it
  then calls `people/remove`, keeping them scheduled until auth has answered.
- The platform admin gains handing a suspended business to another member as its owner.
- The sign-in service client loses `leave` and gains `people/remove`, with no shim (pre-deployment policy).
