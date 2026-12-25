# ADR-0014: Service access, archiving, and the venue lifecycle

Status: accepted, 5 November 2026, by the owner; widened 19 December 2026 (a venue waits 30 days for its router); narrowed 17 December 2026 (Confirm it's you only for a change that shuts a business out or stops it recording). The model is organization service access,
adapted to WiFi. Widened 26 and 27
November 2026, by the owner: access follows overdue bills by itself, up to read-only and never
further, and read-only stops the portal's sales too. Widened 8 December 2026: only money paid after
the due date makes a business late before. Widened 17 December 2026 (ADR-0020): a closed business is
deleted with its records after 30 days, and a suspended one can be handed to another member.

## Context

hashifi charges a share of each business's sales (ADR-0013), so it needs a way to act when a business
stops paying, breaks its terms, or ends its contract. ADR-0013 left the states of an unpaid account
open. ADR-0011 gave only Hashikome the right to create a business's further venues, which keeps a
business waiting on a call. Platform staff also need a clear line between what is theirs to change
and what belongs to the business.

## Decision

1. **What the platform does, and what the business does.** hashifi's team acts on businesses
   (invite, onboarding package, billing, service access, archive), on routers (add, configure, set
   up, check, replace, remove), on Settings, and on its own team, invitations and audit log. It sees
   a business's owners and managers (name, email, role, venues), its venues, packages and captive
   portal read-only, and the invitations it issues itself (its own team, new businesses' owners). A
   business's operators, its sign-ins and its own team's invitations are the business's. The platform's
   audit log holds what its team and hashifi itself did, and a business owner accepting its invitation;
   a business's audit log holds everything done in that business, including what the platform did to
   it, and what a business's people do never reaches the platform's. hashifi's team never signs in as a
   business or views its pages as it: when an issue needs what happened inside a business, its owner
   exports the audit log and sends it over, and the team reads the server's logs (ADR-0002) to debug.
   Of its devices and sessions it sees only counts:
   never a device list, a session or a customer's number. Everything a business
   sells and shows is the business's: its venues' names, locations, open hours and allowed sites, its
   packages and prices, captive portal, vouchers, payments, devices, team and profile.
2. **Service access is its own state** on the business, separate from its lifecycle:

   | State | The business | Its customers |
   | --- | --- | --- |
   | Enabled | Everything | Normal |
   | Grace period (7, 14 or 30 days) | Everything, with a notice to its owner and managers | Normal |
   | Read-only | Signs in and looks; no new vouchers, packages or prices | Vouchers already sold keep working |
   | Suspended | Signs in to see why, the bill, and how to get access back | The portal takes no new vouchers; anyone online keeps their time until it ends |

   Allowed changes: enabled to grace period, read-only or suspended; grace period to enabled,
   read-only or suspended; read-only to enabled or suspended; suspended to enabled. Anything else is an
   audited override. A business is never suspended on its first failed payment.

   **By its bills.** A business's access follows its months' fees by itself (one-off charges never
   count: each is paid before what it buys). Its oldest overdue month starts a grace period the day
   after its due date, and read-only 14 days after it, but only for a business late before, one whose
   earlier month was paid after its due date (by money: a month a credit note cleared is never
   counted late, ADR-0013, 6); a first late bill stays in its grace period until it is
   paid. Paying what is overdue restores it at once. Nothing suspends a business by itself. Read-only
   sells nothing new, at the counter or on the portal, and changes no packages or prices; vouchers
   already sold keep working. The owner's bill issue says selling is paused; its managers get an
   issue of their own, without the amount; operators find out from Sell. The owner is emailed at each
   step.
3. **Customers are not punished for the business's account.** They paid the business, so vouchers
   already sold keep working while the business is read-only, and sessions in progress run out
   rather than stop when it is suspended.
4. **Who may change it.** The platform admin and platform managers hold a business at a state by
   hand, for a number of days or until changed, after which it follows its bills again, or give it
   back to its bills: start a grace period, restrict to read-only, and restore. Only the platform admin suspends, applies an override, archives, or
   restores an archived business. Every change takes a reason (payment overdue, payment received,
   policy violation, customer request, contract ended, issue resolved, other), an internal note, and an
   optional message to the customer. Suspending it or making it read-only takes Confirm it's you (a
   passkey or the authenticator within the last 10 minutes; owner, 17 December 2026); the other changes
   take the platform session alone, which already needs one of them. Each change is written to the audit log
   with the note, and emails the business's owners with the reason in plain words and the message,
   never the note.
   The platform admin and platform managers record that a bill was paid and send reminders
   (ADR-0011, 3; changed 11 November 2026 from the admin alone).
5. **Archiving closes a business without deleting it.** The platform admin archives a business
   (contract ended, terms broken) by typing its exact name; its owner may close it themselves, which
   archives it too. Archived, it reads as closed and the hotspot is switched off on its routers.
   Restoring within 30 days brings it back as it was; after them the business is deleted with its
   records, while HashiNet's invoices and payments for it stay as issued until the tax retention
   period ends (owner, 17 December 2026, ADR-0020). When an owner is gone or abusive, the platform admin
   suspends the business, then hands it to another member or closes it.
6. **A business adds its own venues; there are no empty venues.** The owner adds a venue with its name,
   location and how they would like its router to come (a preference among ADR-0013's onboarding
   packages, or not sure yet). It starts **Waiting for a router** and lands in Issues for hashifi's
   team. The team confirms the package with the owner; once it adds and sets up the
   router, it goes live through the usual steps. A venue with no router after **30 days** is removed, unless its setup is scheduled, which stops the
   clock: the owner is reminded a week before (day 23), and the removal is audited. Thirty days, as an
   account or a closed business waits before deletion (ADR-0020); 14 was too soon (owner, 19 December
   2026). The business edits its venues' details
   from then on.

## Consequences

- ADR-0011's "only Hashikome creates further venues" is replaced by point 6; routers stay
  Hashikome's.
- ADR-0013's open question on unpaid accounts is answered by points 2 to 4.
- PRODUCT.md's data table: devices and customers are visible to a business's people for their venues,
  and to platform staff only as counts.
- The API enforces service access in one policy after authentication and scope (ADR-0003), and the
  router workers stop new vouchers and logins while a business is read-only or suspended.
- Pages: a business page has Service access (and Archive for the platform admin); a platform venue
  page is read-only, and its Venues list only finds venues across businesses; an owner's Venues page has Add a venue; Issues lists venues waiting for a
  router with the days left.
