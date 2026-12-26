# Changelog

## Unreleased

- Signing in follows auth's flow, as every product does. Every step after the email shows the address with
  Not you? beside it. Choose how to sign in says "A passkey signs you in with your fingerprint, face or
  screen lock.", then Use your passkey and Use your password, words only. Enter your password and Check
  your email have a back arrow to the step before. Forgot password? sits under the field and sends the link
  at once, then Check your email names the sender and offers Send it again. The authenticator step is "Enter your authenticator code", with
  "Lost your phone? Contact support". Choosing a password is one field with Show, then Set password.
  Need help signing in? asks three questions in sign-in order, each Contact support opening auth's form.
  "By continuing, you agree to the Terms…" moves from the sign-in to the button that creates the account.
- Invitations: "Use a password"; "Sign in to accept" when the address already has an account; a page for a
  link opened while someone else is signed in, with both addresses and Sign out and continue. Their fields
  are 44px like the rest, and on a phone the footer stays on screen.
- A list's count is said once, under the page heading ("1 of 3 venues" while filtered), never as the title of
  the box below the filters; an empty result says "Nothing matches these filters." with Clear filters only in
  the filter row. Businesses lists its invitations below the businesses, under Invitations; a business's
  owners and managers are people's rows.
- Accounts: a blocked action is still a button and says why when pressed; your own account offers Account and
  security. Change role's choices are cards, the chosen one outlined.
- Sending an invitation again checks what inviting checks (already on the team, an invitation from someone
  above), never revives one a later invitation replaced, writes only if no one changed it meanwhile, and makes
  the sender its inviter.
- People and Team rows open at every width: the account (Name, Email, Role "since {date}", Status, Audit
  log) beside their place here (Venues, "Invited by {name}, on {date}", Last active), then the actions flat
  below. Memberships record when their role began and the invitation they joined by (a migration, filled
  from the audit log). Change role is a set of role cards saying what each does, "It takes effect straight
  away", and asks Confirm it's you. Status adds Invitations; the count reads "5 people · 1 invitation".
- Invitations open like people's rows and say "Expires", or in red "Expired" or "Revoked", with the date.
  Expired and revoked ones stay listed 30 days, with Resend alone; Revoke asks first and takes only a
  waiting one; one replaced by a later invitation isn't listed.
- Accounts: a Status filter (Everyone first), no title inside the list, "Changed in the sign-in service"
  under Email and "Reset in the sign-in service" under Signs in with, the actions flat with no heading,
  and Sign out says just that.
- The Audit log filters from a labelled row kept in the page's address, with Clear filters once one is
  set; an opened event leads with its Event ID, and its session sits under Where from.
- Short dates read "30 Sep 2026", never "Sept".
- Costs filter from one row (Search, Month, Kind), kept in the page's address; the count and total sit
  under the heading and the Total row follows the filters.
- A venue's and a business's pages have the name as the page heading, with Edit venue or the business's
  actions beside it, and the details card on the right. A business's bill has no card: under the heading
  it shows Billing's four figures for that business (Billed, Paid with the share collected, Due now,
  Overdue now) above its invoices. Remind asks first, saying who gets HashiNet's reminder email and what
  it says, instead of sending at once. HashiNet's team no longer sees a venue's Payments panel, which it
  couldn't load.
- Team and People filter from one row (Search, Role, Venue, Status starting on Active), kept in the
  page's address, with the count under the heading and invitations below the list; a person's state is
  marked on their row and said in words when opened, on Accounts too.
- Team and People are rows instead of a table: the role under the name, flat on a computer, opening for
  their details and actions on a tablet or phone. The Financial reports' tabs fade at the edge where
  there are more.
- Cash handed to someone and not counted goes back to its giver as soon as they leave HashiNet, even if
  they cancel, and Leave lists it first; nobody can hand cash to someone who has left or been deactivated.
  Deactivate says that uncounted cash goes back, without the amounts, which are the business's books.
- Accepting an invitation and starting a business ask for the first name and the last name each on its
  own line, so longer names and double surnames aren't cut off.
- Reports › Reliability for HashiNet's team: each router's uptime since it was set up, its drops and
  longest outage, failed setups, and how many codes typed at the portal signed a device in, with why the
  others failed. Router setups and portal sign-ins are now recorded for it (the outcome only, never the
  code or the device).

- HashiNet's own books. On the platform, Reports › Financial shows HashiNet's admin and managers its own
  accounts, from its invoices, credit notes, payments and costs: what needs attention, profit or loss by
  month, the profit and loss against the month before, what each business was billed, paid and owes, and
  the cash that came in less costs. Billing's Billed says how much of it is one-off charges still unpaid
  from earlier months, and its Overdue now counts an earlier month's overdue fees.

- The books' open questions, settled (B6). Correcting or voiding a record of a closed month books the
  difference in the open month, and the closed month keeps its figures; reopening a month reopens every
  later closed month, which the confirmation names. A cost waiting for approval can be declined with a
  reason, and its payer is told on Cash and Today; the owner's own approval is shown as self-approved.
  Cash handed to someone who leaves before counting it goes back to whoever handed it, unless a manager
  counts it for them first, and Team › Remove says so. Receipt photos are made smaller on the phone
  before they upload, up to 5 MB. A payment HashiNet records without an "I've paid" asks which account
  paid, as an issue, in Bills to pay and in Where the cash is; a mobile money refund of a cash sale asks
  which way to be paid it went back through.

- Reports › Financial and closing months (B5). Financial shows a month's accounts for running the
  business: what needs attention, profit or loss by month, where the money went, the profit and loss
  against the month before, each venue's sales, costs and profit, the cash flow with the accounts at
  each month's end, and what the business owns and owes. The month in progress carries HashiNet's fee
  to date. Export for the bank downloads the month's statements as one PDF. The owner or the accountant
  closes a month that is over, which keeps its figures; a record dated in it is booked in the open month
  and Expenses marks it recorded late, as are a HashiNet credit note or void after the close; only the
  owner reopens one, from the latest closed month back. A statement check now opens on last
  month's end, and a difference waiting for its cause shows what is left of it.
- Cash and loans (B4). Each account's balance is worked out from its opening balance and everything
  that moved through it: mobile money sales, refunds, expenses and bills paid, HashiNet's invoices, cash
  paid in, money added and taken out, and transfers. Cash and loans shows the cash today, money added
  net, loans owed and the runway; where the cash is, account by account and person by person; the cash
  flow this month and since the books began; money added and taken out; and loans with their
  repayments. The owner adds money (own money or a loan) and takes it out (drawings or a repayment); the
  owner or the accountant moves money between accounts and checks an account against its statement. A
  difference is an issue until its cause is recorded: charges become a cost, money in not recorded is
  found money, or a missing record is said in words. Each account has its page with its movements and
  running balance, and Accounts shows each one's balance today.
- Cash in people's hands (B3). Cash stays with whoever took it, across days, until they hand it over and
  the one who takes it counts it, or it is paid into an account. A count found short stays with whoever
  handed it over until the owner recovers it or writes it off. Whoever holds cash pays a small cost from
  it with a photo of the receipt; above the business's petty-cash limit, which the owner sets in Settings
  › General, a manager at its venue approves it first. Finance › Cash (Cash and loans for the whole
  books) shows where the cash is, what waits to be counted or approved, and the day's movements. Cash to
  count, a short handover and a cost to approve are issues. Today and Sales show the cash still in your
  hands, not only today's. Receipt photos are kept private beside the logos, read only through the books.
- The books' expenses and bills (B2). Finance › Expenses lists what the business spends, HashiNet's invoices
  among them by themselves (fees a cost, a router setup an investment, credit notes taken off), with the
  last whole month's costs, what is owed now and what was invested. Whoever keeps the books adds an
  expense paid from an account, with their own money (owed back to anyone but the owner), or owed to a
  supplier; Correct keeps both rows with the reason, and Void takes an expense entered in error out of the
  figures. A venue manager keeps their venues' expenses and bills. Bills to pay lists the suppliers' bills,
  paid in parts or all at once; one due within 3 days or overdue is an issue for whoever keeps the whole
  books. While anything is due, Bills to pay says how to pay HashiNet. "I've paid" tells HashiNet an invoice is paid, from which account and with what reference;
  HashiNet's admin or a manager confirms it on the business's bill page, which records the payment, and
  Verify identity then reads the last 3 digits of the number paid from. A bill's issue follows the bill to
  its venue and, once closed, says whether it was paid or voided. The accountant reads the books' issues,
  never a router's or a venue's.
- A business's books begin (ADR-0021). A new role, the accountant, keeps the whole business's books and
  changes nothing else; only the owner invites them. A business's menu has Finance (Sales, Bills to pay,
  Accounts) and Reports (Takings, Usage) in place of Payments, Billing, Analytics and Settings ›
  Payments, whose routes are gone; a venue manager's Finance holds their venues' Sales. Finance ›
  Accounts lists where the money sits, each with its opening balance; every way to be paid lands in one
  account, and the owner adds it in two steps, checking what's read out before saving. A counter sale
  records the account it landed in. Only the owner changes the ways to be paid. Each existing way became
  an account opened at TSh 0, for the owner to correct. HashiNet's team and venue managers never see a
  business's accounts, nor their lines in the Audit log. Emails about HashiNet's bills link to Bills to
  pay.
- The platform's Finance: Billing (what businesses owe HashiNet, formerly Payments) and Costs, what running
  HashiNet costs (hosting, texts, payment charges, email), which its admin and managers record and nobody
  edits. The Audit log stands on its own at the end of every menu. From 1400px a table wraps only the
  column holding a name, and a row's actions stay on one line. Someone leaving or deactivated is marked in
  one word under their name on People, and a deactivated or removed person after their name in the Audit
  log.
- A venue a business added waits 30 days for its router: its owners are emailed on day 23, and on day 30 it
  is removed (its unpaid invoices void), never sooner than a week after the reminder, unless its setup is
  scheduled or anything on it was paid or credited. Its setup page says the day. The business's first
  venue is never removed.
- Emails for the lifecycle, as the prototype has them: someone removed from their only team hears the day
  their account is deleted; a closed or archived business's whole team hears it, with the reason HashiNet's
  team gave; a hand-over tells the new owner and the former one.
- Issues someone held go back to the team when they leave HashiNet or are deactivated, as on a removal.
- An opened audit event keeps the Audit log's account filter.
- A closed business shows the exact day it is deleted: 30 days on, and not before its month is invoiced.
- Auth names each new passkey after the provider that holds it, or the browser and system: HashiNet passes
  the browser's user agent on and sends no name of its own.
- Every bulk withdrawal of invitations (a removal, a role change, Deactivate, a hand-over, transfer-admin)
  ends their links at auth too, as Team's Withdraw does; two co-owners leaving at the same moment leave
  one owner behind.
- Account and security lists passkeys from auth, with when each was added and last used, even without a
  recent Confirm it's you. HashiNet's own copy of them (the `passkeys` table, and what a sign-in kept to fill
  it) is gone.
- As the approved prototype has them: a dialog's buttons sit at the bottom right, Cancel then the action; the
  account changes (name, email, password, passkeys, the authenticator) open on their own form and ask
  Confirm it's you on top when their button is pressed, as the lifecycle's actions do (replacing the
  authenticator keeps its Step 1 of 2, the current app's code); a closed business's page no longer adds
  "Go to" buttons, since Account and security, which it links, switches workspace.
- Removing someone from a team also withdraws the invitations waiting for them in that workspace, so an
  old offer can't give the role back. Verify identity's three checks a day hold when several are sent at
  once.
- People are no longer deleted at once (ADR-0020). Leave HashiNet takes Confirm it's you, signs the person
  out and deletes their account 30 days later; signing in before then opens only the page to cancel.
  HashiNet's admin deactivates someone in Accounts, with a reason and Confirm it's you: signed out, sign-in
  refused, deleted 30 days later unless reactivated. Never the admin, nor a business's only owner, whose
  row says what to do instead. Taking away someone's last role, on HashiNet's team or in a business, takes
  Confirm it's you and schedules their deletion the same way; an invitation accepted before then keeps the
  account. Accounts lists everyone in these states, with since when, by whom and why. People who lost
  their last role before this are counted from that day. `platform:transfer-admin` refuses someone
  leaving or deactivated.
- A business's owner closes it from Settings, typing its name after Confirm it's you; HashiNet's admin
  archives one with a reason, and restores it until its day. While closed, its hotspots let nobody in and
  its guests online are signed out, it sells nothing and gets no monthly bill, an invitation to it can't be
  accepted, and its team reaches only Account and security; no router setting changes, so Restore brings
  it back as it was, provided an owner can still sign in. The admin hands a suspended business to another
  member: they become its owner, its owners business managers. On its day, an hourly job deletes a closed
  business with its records (venues, routers, packages, vouchers, guests' payments and sessions, its team's
  audit rows); HashiNet's invoices, credit notes and payments for it stay as issued, under its name.
- Invitations follow who sent them (Paul, 18 December 2026): moving the admin role or handing a business
  over keeps every invitation the old holder sent, since they held the role when they sent it; removing or
  deactivating someone withdraws the ones they sent that nobody has accepted; leaving keeps them.
- A closed business is deleted only once the month it closed in has been invoiced, so that month's fees
  are billed. A deleted person's address goes from the invitations sent to it too; Reactivate records
  where the person really ends up; a deleted account's refused sign-in no longer offers an invitation
  that can't keep it; Hand over and Reactivate give their refusals before asking Confirm it's you; a
  closed business's team can't watch its live view.
- A dialog's red action is filled deep red with white words in both themes, as Paul asked on 17 December;
  Confirm it's you, opened on top of an action, offers Cancel.
- The platform's side of a business: its page offers HashiNet's admin Archive (a reason and its name)
  and, while it is suspended, Hand to another member (business managers first); a closed business's
  page says who closed it, when, why, and the day it's deleted, with Restore, which explains itself
  when no owner is left to run it. Businesses marks a closed business Closed.
- A business's own side: its owner closes it from Settings › General, typing its name; its team then
  sees only a page saying who closed it, when, and the day it's deleted with its records (with a way
  to another workspace for someone who has one), and Account and security. A mistyped name is said
  before Confirm it's you is asked.
- The person's lifecycle on screen: Leave is its own dialog; someone leaving who signs in reaches only
  their page, with the day and Cancel deletion; a deactivated or removed person's sign-in has its own
  page, a removed person's with their deletion day. Accounts shows each account's state, and offers
  Verify identity, and for the admin Deactivate (with a reason) and Reactivate. Team's Remove names the
  deletion day when it took a last role. Confirm it's you opens on top of an action's own dialog when
  the API asks for it, then the action runs again by itself: Leave, Deactivate, Reactivate, Remove, and
  service access when it sets read-only or suspended (Paul, 17 December 2026). Every removal from a
  team asks Confirm it's you, not only a last role.
- Every role change (Change role, a venue role's venues, a hand-over, moving the admin role) keeps the
  invitations the person sent and withdraws those waiting for them in that workspace, so an old offer
  can't give back a role just taken away.
- What the screens need to draw the lifecycle, from the API: a business's page says when and by whom it
  was closed, its deletion day, and whether the reader may archive, restore (and why not) or hand it over,
  with whom it can go to; a deleted business leaves Businesses and reports, kept only for its invoices;
  Accounts says whom the reader may verify; removing someone's last role answers their deletion day; and
  a removed person's refused sign-in names it. Saving a business's service access now asks Confirm it's
  you and Restore doesn't, as the approved prototype says.
- Verify identity, for HashiNet's admin and managers before support resets someone's sign-in: the answers
  the person wrote are compared with what their businesses hold, and only how many matched comes back; two
  must, 3 checks per account a day, each audited, never on yourself or anyone at or above you. Someone with
  too little on record is confirmed by a call. The number a business pays HashiNet from isn't recorded yet,
  so for now the business or a venue, and the last payment's amount, must both match.
- On their day, an hourly job deletes the person's own details, sessions, passkeys and roles, keeping their
  name on the books and the Audit log, then asks auth to delete the account until it has.
- The first admin is invited with `platform:bootstrap-admin <email>` (it was `platform:bootstrap --email`),
  and `platform:transfer-admin <email>` moves the admin role at a terminal, after the address is typed
  again, to someone already on HashiNet's team. The old admin becomes a manager and their sessions end; the
  Audit log records both. The interface never gives the admin role (Paul, 18 December 2026, for every
  product).
- With no admin, HashiNet starts and its health stays 200; its startup log and `platform:status` say "no
  admin: run bootstrap-admin EMAIL".
- A form's button no longer greys until it's filled in, on Paul's rule for every product. It stays live,
  and pressing it puts a message under every field that's missing or wrong, then focuses the first; typing
  clears that field's message. This covers every form, the guest portal's Connect, Pay and Move it here
  included. Buttons grey only while a request is sent. Confirm sale with no way to pay by mobile money
  looks muted, and pressing it points to why.
- The API and web services restart after any exit, not only after a failure, as the platform's stack rule
  says, and a test holds every long-running service to it.
- An invitation's link lasts 7 days, not 3, as auth now gives it (auth-74eca01): the invite forms, the
  ended-link page and Help say so.
- An invitation makes no account until the person accepts it. Its page says in one sentence who invited them
  and as what, takes a first and last name, and makes the account when they choose a passkey or a password. The
  link opens again until then; an ended link, and an address that already has an account, each say so.
  Someone signed in joins in one press. Nobody is named after their email any more.
- Sign-in, password resets and invitations lose their card: the form sits on the night itself, its title at
  one height on every step.
- At sign-in a person's email and name come from auth's userinfo endpoint, the standard OpenID Connect way,
  with no fallback: the sign-in stops if it fails, names another account or has no verified email. Auth's
  `person` gives their ways in, and an answer of its without an email is refused, never stored.
- Pages take the width their content needs: one column of things (an issue, Packages, Fees, Accounts, the
  Audit log, Settings, the team, Account and security) sits centred at 64rem; records with a side card and
  many-column lists stay full width. A short table's columns share the row instead of the first taking it
  all, and a row's actions stay on one line.
- Accounts links each person to the Audit log narrowed to them ("What HashiNet's team did to this
  account"): what was done to their account or their roles, for HashiNet's team only.
- Platform › Accounts, for HashiNet's admin and managers: everyone who signs in, searchable, each
  opening in place with where they work, how they sign in (as auth last said) and when they were last
  active; a search also shows a waiting invitation to that address. One action, Sign out of HashiNet,
  ends their HashiNet sessions (never one's own or someone at or above), audited. Changing an account
  is auth's console's.
- A 6-digit code takes a paste or a password manager's fill, spaces and all ("064 522"), in every
  code entry.
- HashiNet's emails start with their headline: no dateline over it (HashiNet sends no summary, the one
  email a dateline belongs on).
- Sign-in moves to auth's sign-in service, at `hashinet.app`
  ([ADR-0019](docs/engineering-decisions/0019-sign-in-through-auths-sign-in-service.md), replacing
  ADR-0018), starting fresh: no people, credentials or sessions are carried over, and production's data
  is cleaned at the release.
  - HashiNet's own screens, one API route per step of auth's: an email, then a passkey, or a password
    then the authenticator app's code for whoever has one; a forgotten password by an emailed link,
    whose page shows the address it resets before the form. HashiNet's session starts from the OIDC
    code exchange, bound to the browser that began the sign-in; sign-out ends auth's side too.
  - Settings › Sign-in and security changes passkeys, the password, the authenticator, the name and
    the email through auth, within 10 minutes of a passkey, authenticator or invitation sign-in, or
    after Confirm it's you (the session plus a passkey or the authenticator, or the password then an
    emailed code). Removing or replacing a way in ends the person's other sessions.
  - Invitations are sent by auth, naming the business, the role and who invited them (HashiNet's own
    team names HashiNet); withdrawing one ends its link at auth too. An invitation ends with Create a
    passkey or Use a password instead; someone already signed in accepts from their account.
  - Leave HashiNet deletes the person's account, unless they are a business's only owner or the
    platform's only admin.
  - Better Auth is removed: its tables (dropped by the migration, which refuses to run while anyone is
    in `users`), its emails, its reset limits and its packages. Sign-in emails come from auth's mailer,
    from HashiNet's sender on notify.hashikome.com.
  - `hashinet.hashikome.com` redirects to `hashinet.app`; development signs in through a stand-in for
    the service (`SIGNIN_STAND_IN`), refused in production.

- The walkthrough's design findings, built from the prototype:
  - The platform's business picker in the menu ("All businesses", then each): Issues, Venues, Routers,
    Payments, Analytics and the Audit log follow it as the team moves between pages, and lists drop the
    Business column once one business is picked (`businessId` on the analytics reports and
    `GET /api/billing/overview`; a business reader's own scope always stands).
  - A business has one Routers list (its venues', following the menu's venue picker) in place of a link
    per venue; Packages and the platform's Venues follow the menu's picker, with none of their own.
  - A business's invoices and credit notes have a search and a status filter.
  - Confirm … package is one line editor (headings once, × at a line's end, the total under Amount),
    and its router names one of the models HashiNet sets up (`ROUTER_MODELS`, shared with Add a router;
    the API refuses another).
  - A form's date field writes out the day it holds ("Wednesday 9 December 2026").
- Walkthrough fixes (8 December 2026's walk):
  - Wording: Invite a business ends with "creates a passkey or a password"; a new venue is "Three
    steps and your guests are online"; a venue whose name says whose it is reads "Confirm the package
    for Juma's home", never "Juma's home's package"; an operator's package line starts with a capital.
  - The router's setup script numbers its steps in order whatever is included, and names the
    Hotspot port as the router's page does; the router page's breadcrumb is Venues, then its venue.
  - The way back from Account and security names where it goes (Issues for HashiNet's operators).
  - Step flows use the steps view: "Step n of N" above the title (the invitation adds the back arrow from
    its second step, and its button sits at the bottom right with no Back below); a step dialog fits each
    step's content instead of holding the tallest step's height.
  - The Businesses list names each business and its owner, without a line of venue names.
  - The seed gives every invented sale its voucher and ends invented sessions whose time has passed.
  - Someone who sells at a venue whose router isn't set up reads that selling starts once it is, not
    the owner's welcome; a logo that fails to load shows the initial.
  - Ending soon names each device by its name or "A device", never a bare MAC address
    (`SessionRecord.endsAt`, replacing `voucherExpiresAt`).
  - A sold voucher prints alone, whole, at the top of one page.
  - A package added, changed or removed records its terms in the audit log; a change records only
    what changed, from and to.
  - The captive portal's editor follows how the venue sells: one that sells only at the counter shows
    its own buy page and no online-buying pages, wording or "Opens on"; Where to buy says what an empty
    field reads. The signature sits on the page's colour, so the arc passes behind it.
  - Analytics: "So far" only for the week or month still going ("Part of a month: the period cuts it
    short" otherwise, "part of an hour" for hours); a calendar year is named ("Last year · 2025"); counts are grouped (1,326),
    data reaches TB, and September is "Sep".
- The platform's Overview (walkthrough finding 38): HashiNet's admin and managers start there, the
  menu's first entry: open issues at the top, devices online, businesses, venues and routers, the three
  businesses to look at first (`GET /api/businesses/overview`, `platform.overview`), the latest
  activity, and Invite a business (the dialog shared with Businesses). Operators still start at Issues.
- The Audit log names invoices and credit notes by their numbers and a payment to HashiNet by the
  invoices it settled, where it read `bill_payment`; other targets without a name read as their kind.
  Recent activity shows the day with the time.
- HashiNet's own email keeps within its daily share of the shared Resend account (10 a UTC day, as
  every product counts, so the sign-in service's codes always have room; workspace
  backlog/messaging-delivery.md). Invitations may use 6 of the 10 and one business 3, so billing notices
  always keep 4, as ntumie keeps a reserve for support. Past the share, billing notices are held and
  sent, oldest first, once a new day has room (an hourly job); past any limit an invitation is refused
  at once, before anything is written (`EMAIL_LIMIT`, saying which limit and to try again tomorrow).
  Password resets aren't counted. A held notice to an owner goes out only if they are still an owner
  when it is released. Migrations `20261213120000_email_share`, `20261213173857_held_email_owner`
  and `20261213175559_email_counts` (`email_counts`, `held_emails`).
- A month's invoice that goes out late is due a week after it went out, never at once (ADR-0013, 6).
- Sales: a refunded voucher is no sale: Vouchers sold (and Today's and each venue's sold) counts only
  sales not refunded, in the period they were sold, so a count is never below nothing; Takings says
  "n refunded, TSh x back" for the period's refunds. The average sale is a kept voucher's, to the nearest shilling;
  a share of nothing reads "–", the total too.
- The paid email names what was paid and the invoices it settled ("HashiNet recorded your payment of
  TSh 60,000 for INV-2026-11-0005 and INV-2026-12-0006").
- The owner's Billing says "Nothing due" with the last payment once everything is paid, and lists the
  payments to HashiNet with the invoices each settled (`BillingAccount.payments`).
- Payments (the platform's): the month in progress reads Open while any venue serves, sales or not;
  the cards are Due now and Overdue now, from any month, whatever the period (the period's own due and
  overdue totals are gone); a row notes "overdue
  now" from another month; the fee note names the monthly minimum.
- The logo links home with the pointer only, no hover highlight.
- The email that tells an owner their access is back says what settled the bill: a payment still
  reads "Your bill is paid"; a void or a credit note says so ("Invoice INV-… is void, so nothing is
  overdue for …"), never that they paid. The service-access history records it as "Bill corrected"
  (migration `20261208150000_bill_corrected`). A correction's reason ends as a sentence.
- Void and credit notes correct an issued invoice, the standard way (ADR-0013, 6): HashiNet's admins
  and platform managers void a month's fees issued in error, with nothing paid or credited on it, or
  issue a credit note (`CN-YYYY-MM-NNNN`, its own series and PDF) taking up to what is left off any
  invoice, from each invoice's Actions menu on a business's bill. Each needs a reason, emails the
  owner, is audited (`billing.invoice.void`, `billing.credit_note.create`), and brings the bill issue
  and service access in step at once. An invoice cleared by credit alone reads Credited; a credited
  onboarding charge counts as paid and schedules its setup; only money makes a month late (ADR-0014,
  2). "Cancelled" is "void" everywhere: migration `20261208120000_void_and_credit_notes` renames the
  columns, keeping the reasons given, and adds `credit_notes`. Billing lists credit notes beside the
  invoices; an invoice's PDF lists its credits, and a void one says when and why.
- The Audit log has the interface every product shares, its scope unchanged (ADR-0012): days as
  headings, one sentence a row, details opening in place, the address following the open event
  (`/audit/<event id>`), and Search, kind and date filters. Every refusal is recorded, as its action
  `.denied` with the reason, by the access check or after it; each event records the actor's session
  and how it signed in (no IP address or device; migration `20261207210000_audit_session_and_reason`);
  a business sees HashiNet's staff as HashiNet's team.
- Invitations show where the person will belong, in ntumie's rows (an initial, the email, "role · sent
  … · expires …" or "lapsed …", Resend and a red Revoke, or Send again): a new business's owner on
  Businesses, staff and members on Team and People. A lapsed invitation stays listed 30 days to be sent
  again (`listed()`; each record says `waiting` or `lapsed`); accepted and revoked ones drop out, and
  none is deleted. Only a waiting one can be accepted.
- A business's members are its People (menu, page title and help); Team is HashiNet's own staff, and
  Accounts, every account across the platform, is auth's console: the same names in every product.
- No recovery codes: getting back in is what auth (Zitadel) supports (ADR-0018, 10). The sign-in's
  "Use a recovery code", the codes after setting up the authenticator and Account and security's
  Recovery codes row are gone; their routes are refused, and sessions that used one count as a
  password's (`20261207200000_no_recovery_codes`). Replacing the authenticator takes its current
  code only. A lost phone means a passkey; a second factor is replaced only by another, never by
  email. Support for accounts is auth's console, once HashiNet moves onto it: the Reset sign-in
  released in hashinet-09a341d for HashiNet's admin and managers is removed, with its route, emails
  and buttons, as no product keeps support tools of its own.
- A bill is overdue from the day after its due date, as the grace period always counted: the access
  rule's `overdueSince`, the access emails, the reminder and the web now all say so ("overdue since
  8 October" for a bill due by 7 October), where the reminder and the rest named the due date itself.
- Sign-in is a passkey or a password, as approved in the prototype (ADR-0018, replacing ADR-0007's
  email codes): email, then Use a passkey or Use your password, then the authenticator app for whoever
  has one. A forgotten password is reset by an emailed link to `/reset-password`
  (its token in the fragment, stored hashed, once, for an hour; only to active members, five per person
  per fifteen minutes; signs out everywhere), and every change of password is emailed. An invitation
  ends with how the person will sign in, Create a passkey first or Use a password instead, from one
  one-time token handed to the browser that accepted it (a passkey signs in through
  `POST /api/auth/invitation/sign-in`, which takes no reset link's token and never signs past an
  authenticator app); someone who already signs in is sent to sign in. Account and security gains a
  Password row (Change, or Set a password by email), and turning on or replacing the authenticator or
  making new recovery codes asks for the password. Passwords are 12 to 128 characters; password
  sign-ins are limited per client address, with no lockout; auth routes take tokens from request
  bodies only. Sessions signed in with an email code count as password sessions
  (`20261207100000_password_sign_in`); the sign-in code email, its budget and the email-code routes are
  gone, and the per-person budget now counts reset emails. Seeded people sign in with
  `hashinet dev password`; `bun run router-sim link` prints the latest reset link.

- Emails take the workspace email standard, as approved in the product prototype: one layout
  (`core/email/layout.ts`) draws every email as HTML and its plain-text twin, sent together, with the
  logo, a dated headline, linked items, one action, and the footer (who it was sent to and why, Email
  support, the sign-off with HashiNet's address and the company's copyright). The sender is named
  (`EMAIL_FROM`, `HashiNet <hashinet@notify.hashikome.com>` in production, never `no-reply`) and
  replies go to `HASHINET_SUPPORT_INBOX`; both are required with `RESEND_API_KEY`, and the deploy
  takes the new input. The logo is served at `/email/logo.png`. The development outbox keeps each
  email's HTML beside its text.

- The sign-in page's footer has Contact support beside Send feedback.

- Support is reached at support@hashinet.app, on the sign-in, the help page and the authenticator
  reset, and HashiNet's emails reply there; support@hashikome.com retires, and `@hashikome.com`
  addresses stay internal.

- The Dokploy-era release leftovers are gone: `deploy/release.json` keeps only what the deploy agent
  reads (images, inputs, allowed inputs, the two manifests and the migration's service and command;
  HashiNet's test checks the stacks against it), and the release no longer waits on a
  `DEPLOY_ENABLED` repository variable; the application stack runs one replica of each service
  without `APP_REPLICAS`; and the API image carries the commit it was built from (`HASHINET_REVISION`,
  a build argument, as Soko's `SOKO_REVISION`), which names Sentry's release in place of the deploy's
  `RELEASE_SHA`. Every image carries the standard revision label.

- A push that changes nothing that runs (docs, prototypes' README, tooling) releases nothing: the
  release workflow's `needed` job asks `hashikome/actions/release-needed` whether the images' sources,
  the stacks, the release file or the workflows changed since the latest release. Verify still runs on
  every push. The application services no longer read `RELEASE_ATTEMPT` (the migration still does), so
  a release restarts only the services whose image changed.

- A business's Overview shows devices online today by hour, the whole day from 00:00, against the
  same weekday last week (as the prototype's), counted as Peak hours counts them; Peak hours shows
  the whole day too, since guests stay online overnight. `GET /api/analytics/today` gives
  `devicesByHour`; Peak hours and this chart share one definition of a device online in an hour.

- The paid-portal integration test waits for the sign-in and the text instead of sleeping 60ms, so
  a slow run no longer fails it.

- The deploy and rebuild runbooks describe today's release path (a GitHub release the platform's
  deploy agent applies, no longer Dokploy) and HashiNet's side only: the server, its firewall and
  addresses, and the platform's own procedures are kept privately, since this repository is public.
  Another company's project is no longer named in the docs.

- The main button is ember with midnight text everywhere, not only on the sign-in screens (owner's
  decision, 29 November 2026, walked in the prototype first). DESIGN.md's `primary` is the action
  colour, as the standard defines it.
- Charts read the point under the pointer, as Soko's does: a readout above names the series
  with its latest value at rest and the value pointed at (or tapped), with a dashed crosshair; the
  value axis is on the right. Peak hours reads the same way, the busiest hour at rest.

- PRODUCT.md and DESIGN.md follow the workspace standard: PRODUCT.md opens with the product context
  design tools read (Impeccable's product schema: Platform, Users, Product Purpose, Positioning,
  Operating Context, Capabilities and Constraints, Brand Commitments, Evidence on Hand, Product
  Principles), then the requirements renumbered 1 to 5 (Scope is 1, so §4.7 is now §1.7). DESIGN.md is
  in Google's DESIGN.md format, with the light theme's tokens as YAML front matter and the eight
  sections; nothing was dropped.

- The tunnel service reaches the API through Traefik on the same server (`API_ADDRESS`,
  `127.0.0.1:443`), not out through Cloudflare: router logins (RADIUS), the peer list and the portal
  pages no longer depend on the internet round trip. TLS still verifies the public host's certificate.

- `apps/api/src/core` imports no area: sign-in (Better Auth) is in `core/auth`, the account API in
  `people/account`, what service access allows in `core/access/service-pause.ts`, the live hub in
  `network/live`, and the router and venue records beside their areas. No behaviour changes.

- The web's largest files are split by job, and the guest portal lives in `components/guest/portal/`
  (the `/join` route and the editor's preview both use it). The router hotspot pages moved from
  `apps/api/mikrotik-files` to `apps/api/src/network/provisioning/portal-pages`. No behaviour changes.

- The API's largest files are split by job: the firewall rule placement out of the setup steps;
  invoices into issuing, reminders and Billing's reads; the counter sale and staff's payment lists
  out of the online purchase; router issues out of the issues workflow; running a router's setup out
  of the routers service. Drawing an unused voucher code is one helper. No behaviour changes.

- A guest who pays on the portal sees the voucher's switch PIN once on the receipt, as a guest who
  types a code does: made when the paying device is signed in, kept sealed on the payment until the
  paying session's next status check, then cleared (migration `20261128940000_paid_switch_pin`).
  The status answer is not cached.

- Mobile money and SMS providers are each one file behind a gateway (`sales/payments/providers/`,
  `sales/sms/providers/`), owning their API, statuses, webhook format and signature, the amounts they
  take and their settings. `PAYMENTS_PROVIDER` and `SMS_PROVIDER` choose the one in use; every
  provider set up stays built, and a payment or text records the provider that took it (migration
  `20261128930000_provider_gateways`), so a switch strands nothing in flight. Webhooks move to
  `/webhooks/payments/:provider` and `/webhooks/sms/:provider`. `FAKE_PROVIDERS` is replaced by the
  stand-in providers `fake` and `outbox`. `core/config` no longer builds the payment, SMS or brand
  adapters (ADR-0010, widened).

- The verify gate, and so CI, checks the docs (every local link and heading anchor resolves, every doc
  under `docs/` is indexed: `bun run check:docs`) and unused code (knip: `bun run check:unused`). The
  tree passes both: exports used only in their own file are no longer exported, and six names nothing
  used are removed (`currentWideEvent`, `RouterVerifyError`, `isRetryable`, the web's
  `durationShort`, `DURATION_PRESETS` and `bucketFor`), with `@nestjs/testing`.
- Local development's email and SMS outboxes and brand store default to `data/` at the repository
  root again (the restructure had moved them under `apps/data/`); production was not affected.
- The code is grouped by what the product does: `apps/api/src` is eight areas (core, people,
  platform, venues, sales, guest, network, analytics), and the integration tests, `@hashinet/types`,
  the web's components and the router sim follow them. Moves only; `services/`, `utils/` and
  `serializers/` are gone (the areas: ARCHITECTURE.md's codemap).

- Slice 7: one voucher across a venue's routers, through RADIUS (ADR-0015). Routers ask HashiNet for
  every hotspot login and report every session over RADIUS, relayed by the tunnel service on
  `10.88.0.1:1812-1813` to `/api/internal/radius`; no voucher sits on a router, and a voucher's limit
  is its devices online at once across the venue. The first sign-in gets a switch PIN, shown once; a
  new device on a voucher in use moves it only with the PIN, and the oldest device gives up its place
  and leaves the voucher. Wrong PINs count per device: three wait 15 minutes, six lock that device
  out until a release; fifteen on one voucher within the hour, from any devices, make every move
  wait 15 minutes; devices holding a place are never stopped (migration
  `20261128900000_pin_attempts`). Staff ending a session take its device off the voucher, so it signs
  in again at the portal. Guests never reach the platform's tunnel address: setup drops their
  traffic to it, and setup version 3 sets every router up again. A device comes back by its MAC address
  to a free place or its own. Blocking a device blocks the vouchers it used too. Setup is versioned:
  after a release, routers an older setup left are set up again, and one that stops opens a "needs
  setting up again" issue for HashiNet's team. `PIN_KEY` is a new required secret. Removed: the voucher push to routers, the
  voucher reconciler and its backlog route, per-user router limits, kicks by code. A package's data
  limit is enforced as a cap, counted from its sessions.
- The router sim runs two routers (or more) at one venue, `--router <n>`, on the management tunnel,
  with the tunnel service's RADIUS relay in the hub. `guest-test` proves a voucher across them
  through RADIUS: the switch PIN, a move only with it, a release at the counter, a return by MAC and
  the cut-off at expiry. A router's accounting Stop no longer replaces why HashiNet ended a session
  (moved to another device, released, a new speed) with "admin reset".
- Invoices are never deleted. Removing a site cancels its unpaid invoice, and an onboarding package
  made free cancels its unpaid one: kept with its number, shown as Cancelled on Billing and its PDF,
  never owed, reminded or paid against, and the owner is emailed why. A venue charged again gets a
  new invoice (migration `20261128600000_invoice_cancelled`).
- A row's actions are text links, not buttons: underlined in the text colour, red when they end or
  remove something.
- HashiNet's Sales across businesses, with its fees, is for platform admins and managers only, as
  Fees and Billing are; platform operators keep Usage.
- The frame is wider: the menu and the page stay centred together, up to 104rem, so a page gets up
  to 1280px instead of 1152px. Removing a passkey says to delete it from the device or password
  manager too, as the copy left there gets in the way of a new one.
- Account › Sign-in: each change takes its own proof. The session records which factor proved it:
  new recovery codes take a passkey or the authenticator app, never a recovery code; replacing the app
  takes its current code or a recovery code, given just now; someone with neither removes the app with
  the passkey that stays (`POST /api/me/authenticator/remove`), or contacts support. `/api/me` serves
  each change's rule, and Confirm offers only the factors it accepts.
- Adding a passkey has a second step, Try it: the device is asked for the new passkey alone, and "It
  works" shows once the API has seen it used. Passkeys show when they were last used
  (`GET /api/me/passkeys`), and a device that already holds one says so. Short flows like this one fit
  their content (`StepDialog`'s `fit`) at the same width and place.
- A new passkey is filed under the email its person signs in with, set by the API, so a password
  manager saves it as HashiNet and that address rather than matching it to another site's login.
- Account › Sign-in: every change opens a dialog over a wider, flat page. Its flows use one shared dialog
  with steps, `StepDialog`: one size and place through every step, where you are in a quiet line, an ×
  at every step, and a question first where closing costs something (the new recovery codes, a
  replacement whose old app has stopped). The scan step's button says "Confirm code".
- A row that opens a page holds no buttons: the prototype's Issues, Payments and SMS credits lists and
  the app's Payments lose their row buttons, and Record payment and Remind stay on the business's
  bill. HashiNet's billing overview counts extra-site invoices among one-off charges. Packages, the
  counter and the portal read a venue's packages in one query, and a business's second venue starts
  with its first venue's portal.
- Analytics (slice 5): Usage and Sales over a period, last, current or chosen dates, shown hourly,
  daily, weekly or monthly. Usage has devices, sessions, data used, peak hours and the busiest
  venues; Sales has takings, vouchers sold, the average sale, the best seller, takings by venue and
  what guests buy. HashiNet's team sees sales across businesses and its fees. A venue's page shows
  its last 7 days' sales. A week or month the period cuts short, and today, are drawn dashed, as so
  far. The old summary and revenue reports and two usage tables, which nothing showed, are gone.
- Settings › General (slice 5): the business's name, region, area and logo, changed by its owner and
  read by its business managers. The logo heads HashiNet's menu for its people and shows on the
  portal of any venue without its own. Settings lists General, Payments, Packages and Captive portal.
- The brand store is swept on start and once a day: a stored image nothing references, an hour
  old, is removed, which clears the portals' old background pictures from R2. A venue's own
  package can only be of that venue's business, in the database too. On the guest portal, a link
  that wraps keeps its full stop on its last line.
- Settings › Captive portal (slice 5): a business's owner and managers set what guests see at each
  venue, its theme or own two colours, the page it opens on, its logo, wording and terms, beside a
  phone showing the real portal page by page, and what new venues start with. HashiNet's team keeps
  the themes and what new businesses start with. Each is copied when a business or venue is
  created, so a change reaches only what comes after. Every portal keeps what its guests saw; the
  brand name, accent colour, radius, voucher label, ticket wording and background picture, which
  the portal never showed, are gone.
- Prices per venue (slice 5): a venue sells the business's packages at their price until the owner
  or a business manager gives it its own price or stops selling one there, from Packages' venue
  view; a venue's managers add packages sold only at their venue. A venue that sold only some
  packages keeps selling just those.
- A business's Venues and each venue's page (slice 5): every venue's status, routers and last 7
  days; who runs it, its takings and its way to pay; Add a venue for the owner, opening on its way
  online, and Edit venue for the owner and business managers. Venue managers get Venues in their
  menu.
- Sites open before paying (slice 5): the first comes with the venue; each more is a slot paid for
  once (TSh 10,000, set on Fees), invoiced when it is added and open once paid, on the owner's bill
  issue meanwhile. Only open sites reach a venue's routers, at once on every change. The sites a
  venue already had stay open.
- A Lipa namba names its provider, a network or a bank, and whoever sells reads it out as "M-Pesa
  Lipa namba" or "CRDB Lipa namba". Lipa nambas added before keep working until someone changes
  them and picks theirs.
- Overdue bills set a business's service access by themselves (slice 4, step g; ADR-0014 widened):
  a grace period once a month's fees are overdue, then read-only 14 days after the due date for a
  business late before. Read-only sells nothing new, at the counter or on the portal, and changes no
  packages or prices; vouchers already sold keep working. The owner's bill issue says selling is
  paused, its managers get an issue of their own, the owner is emailed at each step, and paying
  restores it at once. HashiNet's team holds a business at a state by hand from its page, with its
  history; only the platform admin suspends. An invoice is now its PDF: the invoice page and How to
  pay are gone, and Record payment says which invoice it settles.
- Invoices download as PDFs that the API makes (slice 4, step e): one A4 page with who issues it,
  the lines, payments and amount due, and how to pay, bank transfer first. Fees holds what they
  print: the Lipa namba's name, the bank's branch and SWIFT code, and the issuer's details.
- Ways to pay belong to the business (ADR-0017, 4, narrowed). Its owner and business managers keep
  them in Settings › Payments, a table of Lipa nambas, mobile money numbers and bank accounts, each
  with where it is used; one is the default, and removing another asks first and moves its venues
  to the default. Each venue's managers choose the way its counter reads out. A mobile money sale
  needs a way to pay and keeps the one read out, shown in Payments. Each venue's own ways moved to
  its business, once each, the venue keeping the one it listed first. Remove buttons in tables read
  red.
- Getting paid (slice 4, steps a to d): HashiNet invoices each business on the 1st for the month
  before (5% of each venue's net sales, 2.5% above TSh 2,000,000, a prorated minimum of TSh 5,000 a
  serving venue), due on the 7th and emailed to the owner, and invoices a venue's package when it is
  confirmed. Its admin and managers record payments (on an invoice, or the oldest first) and remind
  owners; owners are reminded on a due date left unpaid. Screens: the platform's Payments, a
  business's bill, an invoice, Fees, and the owner's Billing, with what they owe as an issue of
  theirs. A package paid by hand became its invoice and its payment.
- Router setup opens the guest WiFi: no password on the guest radio, set on that radio alone, so the
  owner's own WiFi keeps its password (slice 2, step l, stage 1). Verify warns when the guest WiFi
  may still ask for one, since a voucher's QR code joins it without.
- The guest portal shows every guest the plans (slice 2, step k). Where the business takes payments
  online, they buy there; otherwise the page lists the plans, says where to buy in person and shows
  a number to call, if the venue gives one. The voucher page's button is Connect. A voucher's QR
  code now joins the venue's WiFi, as any WiFi QR code does, and the guest types the code; the
  portal's scanner, and the page a QR link opened outside the WiFi, are gone.
- Outages (slice 2, step j): HashiNet pings from each router, and a router that answers with no
  internet says "No internet", opens an issue that says so, and pauses selling with its own reason;
  the guest portal says the WiFi has no internet and takes no code. When a router that stopped
  serving serves again, guests whose paid time ran through the outage get it back, up to what they
  had left, once; the router's issue says who got what, and the portal says how much was added back.
- Selling pauses while no router serves guests: Sell stays, quieter, and a tap says why and what to
  do. Screens show what they last loaded at once and refresh behind it. The phone's menu covers the
  tab bar, so the person at its foot shows.
- The counter (slice 2 of `build-in-slices.md`): a voucher exists only by its sale (ADR-0017).
  - Sell a voucher from the Sell button, or the Sell tab on a phone: tap the package, choose cash or
    mobile money, confirm with the money in hand. For mobile money the guest pays the venue to one of
    the ways its owner or a manager sets on the venue's page (up to three: a Lipa namba, a bank or a
    number), read out from the screen. The voucher shows at once as a QR code and a code, to send or
    print. Printed batches, Print vouchers and revoking are gone.
  - An owner or manager refunds a voucher while it is unused, recording how the money went back. A
    refund is its own row on its day: takings show gross, refunds and net, and Payments names who
    sold or refunded each row.
  - Whoever is at the counter releases a voucher in use for a guest whose phone changed.
  - An operator's Today shows who is ending soon and their own sales, with the cash to hand over.
  - Live sessions, soonest to end first, with End session. Devices, with Block, Unblock and Remove:
    a block is the business's own, at every venue, and anyone at the business can block; removing
    forgets a device for that business alone.
  - A business's team by invitation: business managers, venue managers and operators, each at the
    venues they work at. A venue manager sees the people at their venues.
  - The Audit log, filtered by who, venue, action and day. A router that stays unreachable is
    audited once, with the count of failed syncs on its page, instead of a row every poll.
  - Help for every business role. Next.js 16.4.5.
- A venue's setup shows what its owner gets ready before the visit (their protected sign-in and a
  package on sale), on the owner's Overview and on the setup issue: the owner is
  there and sells HashiNet's team the first voucher.
- Set up replaces a router's portal pages left over from an earlier install, such as a router reset
  and reused, which pointed guests at the old router. It marks the pages it installs with a file
  named by their hash, which Set up and Health check, since a stale page has the same size. Steps on
  the router page are numbered 1, 2, 3 again.
- A router's page names the port its hotspot runs on (its WiFi, or a port such as `ether2` on a board
  without WiFi), changeable before Set up, and the setup script asks for the ISP router's address
  instead of assuming the network's first one.
- Onboarding a business (slice 3 of `build-in-slices.md`):
  - HashiNet's admin invites managers and operators to its team, each only to a role below their
    own; removing someone signs them out and gives back what they held.
  - Issues: everything that needs someone, per workspace. Claim it (or act first), release it,
    hand it to a colleague, or take it over from someone below you with a reason; every step is on
    its history. A router that stops serving opens one for HashiNet's team and its business, and
    closes once it serves again or is removed. The menu shows how many are open.
  - A venue gets online through its package, then its setup. The owner says how the router should
    come (Connect, Install, Launch, or talk first); HashiNet's team agrees the package line by line,
    an onboarding fee for the business and what the plan brings, all on one bill; records its
    payment by hand; and schedules the setup for whoever goes. The setup closes when the venue's
    first guest is online. The owner's Overview walks these steps.
  - HashiNet's operators see only the issues handed to them; a handed setup lets them add its
    router and set it up, and they never see what a package costs.
  - No router is added before a venue's setup is scheduled, and no venue serves a guest before its
    owner has protected their sign-in.
  - HashiNet's team has Businesses with each business's page, Venues, Routers and Team, and sees a
    business's guests only as counts. The platform opens on Issues. Help has the guides for each.
- HashiNet is rebuilt as businesses with owners, on the approved Hearth design (slice 1 of
  `build-in-slices.md`):
  - HashiNet's admin invites a business by email; its owner gives their details, the business and
    its first venue, and signs in. The business starts with the platform's default packages.
  - Sign-in is an email code or a passkey (with the device unlock); owners and HashiNet's team
    protect their sign-in with an authenticator app or a passkey within their first 7 days.
    Changing protection asks for proof that lasts 2 hours, and recovery codes are eight easy-to-read
    codes.
  - The owner has an Overview of today, Vouchers and Print vouchers (twelve cards to an A4 sheet),
    Payments, Packages, Account and security, and Help; HashiNet's team has Businesses and each
    venue's router page.
  - The captive portal takes the 12-digit code from the voucher, in the venue's colours.
  - Voucher codes are 12 digits with no prefix (ADR-0008); TSh 500 is the lowest price of a voucher;
    removing a package stops it selling while its vouchers keep working.
  - Every action is in the audit log, showing voucher codes included; the first build's admin,
    staff and team, and the Tailwind and shadcn styling, are removed.
- PRODUCT.md opens with the problem HashiNet solves, how the platform, businesses, venues, routers and
  guests fit together, every role, and where the product stands today. The platform's top role is
  its admin; a business's is its owner (ADR-0011).
- The captive portal is at `/join`, as the voucher says "Join our WiFi": routers send guests there and
  voucher QR codes carry `/join#code=…`. Every QR is built by one helper, so the previews no longer
  lose the path when `NEXT_PUBLIC_PORTAL_URL` is set.
- HashiFi is now HashiNet, "The platform for running WiFi businesses." (ADR-0016): the copy, the
  `@hashinet/*` packages, the local database and test database `hashinet` and `hashinet_test`, the
  log category, and the routers' management interface `hashinet-mgmt`, which a router's setup script
  renames from `hashifi-mgmt`. HashiNet serves at `hashinet.hashikome.com` from 11 November 2026, on
  its own database, Docker secrets, Dokploy stacks, R2 bucket and monitors; the HashiFi host and
  everything named for it are retired.
- HashiFi wears Hashikome's bonfire: midnight ink on mist, ember on the one action and on what is
  alive, and a new mark, the open ring with the ember in its gap.
- The deployment stack file is `deploy/docker-stack.yml`, and the release's Docker actions run on
  Node 24 (buildx v4.4.1, login v4.7.0, build-push v7.4.0).
- Local development uses HashiFi's own ports, each service's default plus HashiFi's +6 offset:
  PostgreSQL 5438, API 4006 and web 3006. The database had taken 5437, the ZanLIS processor's. A
  hand-built router lab points at 4006 too.
  Production ports are unchanged.
- Adding a router asks four plain questions, and list screens lead with their list: the same counts
  as a line under the title, named actions, and Devices for what Users listed.
- A venue can list sites guests may open before paying, such as a hotel's own website.
- A venue is now a name and a location; the map and the other fields are gone.
- Every router has its own page: connect, set up and serving, with progress and a result that
  survive a refresh. Setup runs in the background, and the setup dialog is gone.
- Setting up and checking a router work: both always failed, as an absent query flag was refused.
- A router's portal pages stay exactly as rendered: Cloudflare was adding its script to them.
- A router's bootstrap sets DNS before its tunnel: on a reset router the tunnel never connected,
  as its endpoint is a host name.
- Releases run through the shared `hashikome/actions` workflow, configured by `deploy/release.json`.
- Services carry the product in their names (`hashifi-api`, `hashifi-web`, `hashifi-tunnel`).
- Errors and wide events reach Sentry in production, each marked with its release.
- One `.env.example` at the repository root replaces the API's and the deployment's, and an empty
  secret file now stops the start.
- The credentials standard: HashiFi starts from its own env values and Docker secrets alone, and
  no document names a password manager.
- The management tunnel: a `tunnel` service runs the platform's end of the routers' WireGuard
  tunnels, keeps its peers in step with the API, and relays the pages routers fetch during setup.
- Release pipeline: images, Docker stacks and CI, with every push to `main` deploying once
  production is prepared. Production is `hashifi.hashikome.com`.
- HashiFi launches on printed vouchers. Mobile money, assisted sales and SMS turn on when their
  providers' credentials are set; until then guests see the voucher form and a price list.
- Fixed: printed QR codes pointed at the API, which has no portal page, and printed cards told
  the holder to ask for a voucher.
- Guests buy WiFi on the portal with mobile money: they approve on their phone, the voucher is
  issued, the router confirms it and the device goes online. The code is on their screen and sent
  by SMS. Staff record assisted sales, and Payments shows who paid and who is owed access.
- Fixed: two guests loading a portal at the same moment could crash its settings lookup.
- Each venue has its own brand: name, logo, background, colours and wording, on its portal and
  printed vouchers, with HashiFi as the default. Images live in Cloudflare R2, and on disk in
  development. Portal Pages previews the real guest page.
- `bun run router-sim demo` runs the whole system to use in a browser.
- Design foundations in `DESIGN.md`: one provisional teal ladder, self-hosted Figtree on every page, flat surfaces and a
  sidebar on the page ground, across the admin, the guest portal and the router's pages.
- The captive portal is a web page at `/portal/login`: a guest enters a voucher and is online,
  through the API, with the router confirming before anything reports success. A device
  comes back by the router's MAC cookie, a block holds at the router, and sessions open from what
  the router reports.
- Guests are signed in by the API, and the router accepts no login from the network: a voucher
  code never crosses the WiFi to the router, and nothing can guess at it. A device must be seen
  by the router before a voucher starts, and a voucher goes active only once the router reports
  that device online.
- Fixed: the portal returned a voucher code to anyone naming a device's MAC address, trusted a
  `link-login` from the request, and put codes in URLs; a voucher could start its clock at
  another venue's router; the router's pages placed a guest's URL unescaped in a script.

- The admin web runs on the new API: staff sign in with an email code and, for admins, an
  authenticator app set up on a new page. Adding a router now saves it first, then gives its
  script. Payments is removed from the admin until payments arrive (M6).
- Fixed: saving a venue could have unassigned its manager, and editing a package would have
  reactivated it and reset its device limit.

- The live view through the NestJS API: routers' connected guests and provisioning transcripts
  pushed to signed-in staff, each manager seeing their own venues.
- Fixed: the live socket accepted anyone and sent them every venue's guests and every
  provisioning run.

- Team and audit through the NestJS API: admins add, change, suspend and remove staff and reset
  a lost authenticator app; managers may run several venues; HashiFi always keeps an active
  admin, even when two admins act on each other at once; everyone affected is emailed.

- Portal settings through the NestJS API: wording, colours and voucher defaults, with the API's
  defaults until saved, validated field by field. No uploaded branding: HashiFi's logo ships
  with the web (`apps/web/public/logo.svg`) and appears on the portal and printed vouchers.

- Analytics and revenue through the NestJS API, with one definition of revenue and every
  figure by the Dar es Salaam business day and month. Managers see their venues' usage only.
- Fixed: revenue counted vouchers that never worked, months followed the server's clock,
  revenue on days without sessions was dropped, and managers saw every venue's package and
  device shares.

- Devices and sessions through the NestJS API: managers see guests' devices and sessions only
  as their venues saw them; admins block, unblock and forget devices; managers end sessions at
  their venues. Blocking ends a device's sessions everywhere.
- Fixed: managers could list every venue's guests and their usage.

- Vouchers through the NestJS API: batches for a package the venue sells, with codes from a
  cryptographic generator; managers make and print their own venues' vouchers; admins revoke
  unused ones, which stay on record. Printing is by batch or voucher id.
- Fixed: voucher codes came from `Math.random` and could be guessed; printing put codes in the
  URL; every batch overwrote the portal's voucher prefix; deleting vouchers removed sales
  records.

- Packages through the NestJS API: admins manage one catalogue and choose what each venue
  sells; managers read what is on sale. The API enforces the price and throttle rules the form
  pre-checked, refuses throttle settings the router would ignore, and keeps packages that
  vouchers still use.

- Routers through the NestJS API: managers see their venues' routers and backlog; admins add,
  replace, delete, sync, probe, verify, set up and provision them. The bootstrap script is
  generated for a saved router and opens its management tunnel when one is configured, with
  one API password and key however often it is generated. No response carries a credential
  but the script. Venue updates are `PUT`.
- Fixed: the provisioning backlog counted every venue for managers; a connection test could
  send a router's stored password to any address typed into the form.

- Venues through the NestJS API: managers see only the venues they operate (another's is not
  found), admins manage them, every change is audited, and a venue with routers cannot be
  deleted. Every error has one shape (`code`, `message`, `details`); every request is a wide
  event, refusals included; signed-in writes from other sites are refused.
- Fixed: many routers onboarding at once could fail to get a tunnel address.

- Staff sign in with an email code through Better Auth; admins must also use an authenticator
  app, asked for at every sign-in. No sign-up (`bun run staff:add` adds people); one answer
  whether or not an email is staff; rate limits per client address and per person; codes
  stored keyed; every route requires active staff unless declared public. Email through
  Resend, or an outbox directory in development.
- Schema: `staff` (renamed from `admin_users`) holds role, status and venue scope beside
  Better Auth's tables; guests' devices are `devices` (renamed from `wifi_customers`).

- The API runs on NestJS 12 and Bun with Prisma on PostgreSQL 18 (build plan M3): a baseline
  migration with UUIDv7 keys, `timestamptz` and `CHECK` constraints keeping voucher codes
  upper-case (RouterOS compares them case-sensitively); validated configuration with Docker
  secrets; health and readiness endpoints; background jobs as LogTape and Sentry wide events,
  with voucher codes, credentials and personal data redacted.
- Router provisioning, sync, expiry, reconciliation and the live monitor run on Prisma; router
  secrets are sealed with AES-256-GCM; each router can be allocated a management tunnel once.
- Fixed: an expired voucher still waiting on router confirmation stayed `pending_activation`
  forever; it now expires. Voucher codes no longer appear in logs or audit records.
- The router sim provisions through the real database store and sells vouchers through
  `RouterSync`, in LAN and tunnel modes.
- The Express, Drizzle and MySQL backend is removed.

- HashiFi starts from a working hotspot system under `apps/api` and `apps/web`
  ([ADR-0001](docs/engineering-decisions/0001-start-from-a-working-system.md)).
- Repository structure from the Hashikome product template: product, architecture and
  design documents, decisions, ExecPlans, runbooks and policies. The empty Django skeleton
  is removed; the network architecture reference moved to `docs/design-docs/`.
- Licensed under FSL-1.1-ALv2 (Shikome Technology Limited).
- Bun manages packages: pnpm and npm files removed; packages renamed `@hashifi/api` and
  `@hashifi/web`.
- Toolchain (build plan M1): one root `bun.lock` with every dependency on its newest stable
  release, pinned (Bun 1.4.4, Next.js 16.4.3, React 19.3.1, TypeScript 7.0.2); Biome formats and
  lints; `bun run verify` runs format, lint, typecheck, the 170 tests and the web build. Type
  errors now fail the web build.
- `@hashifi/types` carries the API's JSON contract for packages, vouchers and portal settings;
  no `any`, `undefined` fields or non-null assertions in the web or the kept API services
  ([ADR-0004](docs/engineering-decisions/0004-types-without-any-or-undefined.md)).
- Fixed: printing vouchers without saved portal settings crashed; a manager whose role loaded
  late lost the preselected venue on voucher creation; the voucher preview showed the price with
  decimals.
- Removed what HashiFi does not use: the starter dashboard and its sample data, unused UI
  components and assets, 30 unused dependencies, Vercel Analytics.
- Named HashiFi throughout (interface, emails, router pages, cookie and storage keys); demo
  accounts use `example.com`. The API refuses to start without `ENCRYPTION_KEY`.
- Decided: email through Resend, BullMQ on Redis for queues, and sign-in from the shared
  Hashikome identity service; on 29 October replaced by sign-in with Better Auth inside HashiFi
  (ADR-0007, since replaced by ADR-0018, then [ADR-0019](docs/engineering-decisions/0019-sign-in-through-auths-sign-in-service.md)).
