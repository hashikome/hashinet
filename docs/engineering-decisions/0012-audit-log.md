# ADR-0012: The audit log, scoped like everything else

Status: accepted, 4 November 2026. Follows ntumie.'s audit log (its ADR-0015 and ADR-0021).

## Context

The admin showed "recent activity" as loose sentences, and `audit_logs` stored a staff id, a free
action string and arbitrary JSON metadata. With businesses, owners, managers and operators
(ADR-0011), people need to answer "who changed this, when, and what did it do?" for their own
scope, and HashiFi's team for everything, from evidence rather than prose.

## Decision

- **A management tool, not a view of anyone's account** (owner, 7 December 2026): HashiNet's team
  reads the platform's log, a business's owner and business managers its log, and a venue manager
  their venues' part; operators have none. A person's own account history (sign-ins, changes to how
  they sign in) is the account's, so auth's account page shows it for every product, never HashiNet.
- **One append-only `audit_logs` table**, written in the same transaction as the change; if the
  audit write fails, the change rolls back. Rows are never edited or deleted by the application.
- **Each row records:** time (database, UTC), actor (membership id and user id, or null for the
  system), business id and venue id when the event belongs to one, a typed action from a closed union
  in `@hashifi/types` (`router.offline`, `package.price.set`, `voucher.print`, `member.invite`,
  `auth.sign_in.failed`, ...), its category (`change`, `read` or `auth`), the target's type and id,
  the outcome (`success`, `no_change`, `failed` or `denied`), and a bounded change: before and after
  values validated per action (a status, a price, a role, a count). No free JSON, no names, emails,
  voucher codes, tokens or IP addresses in the change. It also records the session the actor acted
  from and how that session signed in, and for a refusal the API's reason; no IP address or device
  (owner, 7 December 2026).
- **Every refusal is recorded** (owner, 7 December 2026): a refused attempt is the route's policy
  action with `.denied` (`package.manage.denied`), with the reason, whether the access check refuses
  it or a service does after (`refusals.interceptor.ts`). Recording one never changes the answer.
- **A business sees HashiNet's staff as HashiNet's team**: who it was, how they signed in and their
  session stay private, and a search by name doesn't find them.
- **Labels are read, not stored.** The API resolves actor and target labels (a person's current
  name, a venue's current name) when it answers; ids stay the evidence.
- **Scope comes from the principal** (ADR-0011): platform roles see everything, or one business when
  the scope filter is set; a business owner sees the business; a manager sees their venues; operators
  have no audit log. Platform-only events (a platform member's authenticator reset) belong to no
  business.
- **Reads that reveal something are recorded** (showing voucher codes, opening the audit log) for
  investigation. They are noise most of the time, so `GET /api/audit` leaves them out unless asked
  with `include=reads`; the page lists only actions that change something and has no switch for them
  (owner's decision, 5 November 2026).
- **One page, `Audit log`, the same in every product** (owner, 7 December 2026, as ntumie's; only
  the scope is HashiNet's): one row of filters (Search, the kind, the date range: All time, Today,
  Last 7 days, Last 30 days or Custom; Business or Venue where the reader has several); days as
  headings; one sentence a row with an icon for its kind (`AUDIT_KINDS`), sign-in events standing
  out, the time and a chevron; a refusal reads "tried to … · denied". A row opens its details in
  place: the outcome, What happened (on what, the event's name, business and venue), What changed
  (Field, Before, After), Who (person, role, how they signed in) and When (local and UTC), and a
  Reference (event and session, "show this session's events"). The address follows the open event
  (`/audit/<event id>`) and Escape closes it. Cursor pagination with Load more; the API filters
  before it paginates.

## Consequences

Every service that changes state calls the audit writer with a typed action and its bounded change;
a new action needs its type and validation first. The existing `audit_logs` model is replaced in the
new baseline (business-scopes M1). Retention: kept while the business exists; sign-in events for 90
days.
