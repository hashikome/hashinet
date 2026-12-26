# ADR-0020: HashiNet runs its own people's lifecycle

Status: accepted, 17 December 2026, by the owner, for every Hashikome product (relayed by the workspace
session; workspace `plans/shared-identity/tasks/sign-in-service.md`, "Decided (Paul, 17 December 2026): each
product runs its own people's lifecycle", 03c839a, revised the same day in 9126219). Widens
[ADR-0014](0014-service-access-and-venue-lifecycle.md)'s archiving (5). Widened 23 December 2026: Verify
identity's digits come from the last confirmed "I've paid" (6). Widened 26 December 2026: changing someone's
role asks for Confirm it's you too (3). To be built by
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
     asks for Confirm it's you. HashiNet has one admin, never deactivated or removed in the interface:
     the role moves only at the server, with `platform:transfer-admin` (owner, 18 December 2026).
   - **Changing someone's role** acts on their access as removing does, so it asks for Confirm it's you
     too; the new role takes effect straight away, as every request reads the role afresh.
   - **Removing someone's last role** ends their access the same way and schedules their deletion too
     (owner, 18 December 2026; workspace 5f15214). A HashiNet account exists only to work on HashiNet's team
     or in a business, so this holds for both: HashiNet's team removing a member, and a business's People
     removing its last member role. The one who removes takes away only the role; HashiNet signs them out,
     schedules the deletion and emails them its date. Accounts lists them as removed, with who removed them
     and when they're deleted; an invitation accepted before then keeps the account; the business's records
     keep their name. Removing a role while another remains only takes that role away.
   - **After 30 days, in every case,** HashiNet deletes the person's own data (their profile, contact
     details and settings), then calls auth's `people/remove {sub}`, retried until it answers `{}`.
     HashiNet no longer calls `account/leave`; auth's email says HashiNet deleted the account.
4. **A business is deleted only as a business.** Its owner closes it, or the platform admin suspends it
   (ADR-0014); a closed business is deleted with its records after 30 days, and not before the month it closed in
   has been invoiced, since that invoice is priced from those records. HashiNet's own books about
   it are not its records: the invoices HashiNet issued to it and the payments it received stay exactly
   as issued, the buyer's name, address and TIN included, until the tax retention period ends (about
   five years; the accountant confirms it), then go. What they pointed to and is gone (a venue, a
   member) shows as the name written on them, with no link (owner, 17 December 2026).
5. **A sole owner can't just go.** While someone is the only owner of a business, they can't leave and
   the platform admin can't deactivate them: ownership first passes to another member, or the business
   is closed. When an owner is gone or abusive, the platform admin suspends the business, then hands it
   to another member or closes it. HashiNet's admin can't leave either, until the role has moved with `platform:transfer-admin`.
6. **What changes the account itself stays in auth's console**: resetting a sign-in (a lost
   authenticator) and changing someone's email. HashiNet's support verifies who is asking first,
   with **Verify identity** on Accounts, as Ntumie does (owner, 17 December 2026, reversing the call back of
   15 December): the caller writes to support with three answers (their business or one of its venues,
   their business's last payment to HashiNet, the last 3 digits of the number it pays from; the facts
   settled on 14 December), the platform admin or a manager types them, and the API answers only how many
   matched, never the records. The digits are read from the account named on the business's last
confirmed "I've paid", and don't count while a way to be paid lands in that account, since guests may
have seen its number. Two must match; 3 checks per account a day, each audited. Someone with fewer
   than two of these on record (HashiNet's own team, a business that hasn't paid yet) is confirmed in
   person or by a call back.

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
