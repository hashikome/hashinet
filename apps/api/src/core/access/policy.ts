import type { MembershipRole } from "@hashinet/types";

/**
 * The one place that says which role may take which action (ADR-0011, 8). Controllers name an
 * action with `@Can`; nothing else compares role names. Scope (which business, which venues) is
 * the principal's, applied by `venueScope`; this table says only whether the role may act at all.
 */
const PLATFORM_ALL = ["admin", "manager", "operator"] as const;
const PLATFORM_STAFF = ["admin", "manager"] as const;
const BUSINESS_ALL = [
  "owner",
  "business_manager",
  "accountant",
  "venue_manager",
  "venue_operator",
] as const;
const BUSINESS_MANAGERS = ["owner", "business_manager", "venue_manager"] as const;
const WHOLE_BUSINESS = ["owner", "business_manager"] as const;
/** Who keeps the books: the whole business's, and a venue manager their venues' (business-books.md). */
const BOOKS = ["owner", "business_manager", "accountant", "venue_manager"] as const;
/** Who keeps the whole business's books. */
const WHOLE_BOOKS = ["owner", "business_manager", "accountant"] as const;

const POLICY = {
  // Venues and routers: HashiNet adds and configures routers (ADR-0011, 5); its operators run
  // connection checks; a business reads its own.
  "venue.read": [...PLATFORM_ALL, ...BUSINESS_ALL],
  // Venues in the menu: who looks after venues. Operators work the counter, and read their venue
  // through what they sell there (owner, 27 November 2026).
  "venue.list": [...PLATFORM_ALL, ...BUSINESS_MANAGERS],
  // A venue's sites open before paying: its owner and managers add and remove them (slice 5).
  "venue.site.manage": BUSINESS_MANAGERS,
  "venue.create": [...PLATFORM_STAFF, "owner"],
  "venue.update": [...PLATFORM_STAFF, ...WHOLE_BUSINESS],
  "venue.delete": PLATFORM_STAFF,
  // Where guests pay at the counter (ADR-0017, 4): the business's ways are kept by those who reach
  // the whole business, since every venue may read one out; a venue's managers choose its way, and
  // whoever sells there reads it. The accountant reads them beside the accounts they land in.
  "payment_way.read": [...BUSINESS_MANAGERS, "accountant"],
  "payment_way.manage": ["owner"],
  "venue.payment_way.read": [...BUSINESS_MANAGERS, "venue_operator"],
  "venue.payment_way.choose": BUSINESS_MANAGERS,
  "router.read": [...PLATFORM_ALL, ...BUSINESS_ALL],
  "router.check": PLATFORM_ALL,
  "router.manage": PLATFORM_STAFF,
  // Installing: adding a router, its script and its setup. An operator does it only for a venue's
  // setup handed to them (`routers.service`'s `checkInstall`).
  "router.install": PLATFORM_ALL,
  // Packages: business-wide prices are the owner's alone (ADR-0011, 3).
  "package.read": [...PLATFORM_ALL, ...BUSINESS_ALL],
  "package.manage": ["owner"],
  "package.venue.assign": WHOLE_BUSINESS,
  // A venue manager adds packages sold only at their own venues (ADR-0011, 4); the owner and
  // business managers may too.
  "package.venue.own": BUSINESS_MANAGERS,
  // A business's guests: codes, sessions and devices are the business's; the platform sees
  // counts only (ADR-0014).
  "voucher.read": [...BUSINESS_MANAGERS, "venue_operator"],
  // Refunds give money back, so they are an owner's or a manager's (ADR-0017, 7).
  "voucher.refund": BUSINESS_MANAGERS,
  // Whoever is at the counter frees a voucher for a guest whose phone changed (ADR-0015, 6).
  "voucher.release": [...BUSINESS_MANAGERS, "venue_operator"],
  "session.read": [...BUSINESS_MANAGERS, "venue_operator"],
  "session.terminate": [...BUSINESS_MANAGERS, "venue_operator"],
  "device.read": [...BUSINESS_MANAGERS, "venue_operator"],
  // Whoever is at the counter keeps a misusing device off; the block is the business's, at every
  // venue. Forgetting a device stays with those who reach the whole business.
  "device.block": [...BUSINESS_MANAGERS, "venue_operator"],
  "device.delete": WHOLE_BUSINESS,
  // Sales: whoever sells reads their own; the accountant reads them all and never sells (business-money.md, 8).
  "payment.read": BUSINESS_ALL,
  "sale.record": [...BUSINESS_MANAGERS, "venue_operator"],
  // Finance and Reports › Financial: who keeps the books (business-books.md).
  "books.read": BOOKS,
  // Finance › Accounts: where the whole business's money sits; its owner adds accounts and ways to be
  // paid (business-books.md, the owner keeps the big ones).
  "money_account.read": WHOLE_BOOKS,
  "money_account.manage": ["owner"],
  // Paying something: whoever records an expense or pays a bill chooses the account it left, by name.
  "money_account.choose": BOOKS,
  // Finance › Expenses and the bills the business owes its suppliers: who keeps the books records them,
  // corrects and voids them, and pays a bill, a part or all of it; a venue manager at their venues.
  "expense.read": BOOKS,
  "expense.record": BOOKS,
  // "I've paid" on one of HashiNet's invoices: whoever keeps the whole business's books tells HashiNet.
  "bill.claim": WHOLE_BOOKS,
  // Cash in people's hands (business-books.md). Whoever sells holds the cash they take, hands it
  // over and pays small costs from it with the receipt; whoever is handed it counts it. The cash page
  // shows a seller their own, a venue manager their venues' people, the whole business's keepers everyone.
  "cash.read": [...BUSINESS_MANAGERS, "venue_operator", "accountant"],
  "cash.hand_over": [...BUSINESS_MANAGERS, "venue_operator"],
  "cash.count": BUSINESS_MANAGERS,
  "cash.pay_cost": [...BUSINESS_MANAGERS, "venue_operator"],
  // A cost above the petty-cash limit waits for the owner or a manager, a venue manager at their
  // venues; a short handover is the owner's to recover or write off, as is the limit itself.
  "cash.approve": BUSINESS_MANAGERS,
  "cash.settle": ["owner"],
  "cash.limit": ["owner"],
  // Cash and loans (business-books.md): money added or taken out (own money, a loan, drawings, a
  // repayment) is the owner's; moving money between accounts and checking one against its statement
  // are the owner's and the accountant's.
  "money_account.move": ["owner"],
  "money_account.transfer": ["owner", "accountant"],
  "money_account.check": ["owner", "accountant"],
  // Closing a month keeps its figures as they were (business-books.md): the owner or the
  // accountant closes one; only the owner reopens it.
  "month.close": ["owner", "accountant"],
  "month.reopen": ["owner"],
  "customer.read": BUSINESS_MANAGERS,
  "analytics.read": [...PLATFORM_ALL, ...BUSINESS_MANAGERS, "accountant"],
  // Sales across businesses and HashiNet's fees: the platform's admins and managers, as Fees and
  // Billing are; its operators support businesses and need no money figures. A business reads its
  // own sales from scoped routes.
  "analytics.platform.read": PLATFORM_STAFF,
  // Whether HashiNet works, for its whole team, operators included (prototype `reliability`).
  "analytics.reliability.read": PLATFORM_ALL,
  // The captive portal (ADR-0009): what new businesses start with and the themes are the
  // platform's (ADR-0011, 3); what a business's new venues start with is changed by whoever reaches
  // the whole business; a venue's own by its owner and managers.
  "portal.defaults.read": PLATFORM_ALL,
  "portal.defaults.update": PLATFORM_STAFF,
  "portal.business.update": WHOLE_BUSINESS,
  "brand.read": BUSINESS_MANAGERS,
  "brand.update": BUSINESS_MANAGERS,
  // What businesses pay HashiNet: its admin and managers read the terms and where to pay; only the
  // admin changes them, and a change reaches only businesses added after it (ADR-0013, 3).
  "fees.read": PLATFORM_STAFF,
  "fees.update": ["admin"],
  // A business's invoices: HashiNet's admin and managers, and the business's owner alone, who
  // pays them (ADR-0011, 3).
  // A business's Bills to pay hold HashiNet's invoices for whoever keeps the whole business's books.
  "billing.read": [...PLATFORM_STAFF, ...WHOLE_BOOKS],
  // Recording what came in and reminding an owner are HashiNet's admin's and managers' (ADR-0014, 4).
  // Every business's bills together: the platform's Payments.
  "billing.overview": PLATFORM_STAFF,
  // What running HashiNet costs: its admin and managers keep it; operators don't see it.
  "cost.read": PLATFORM_STAFF,
  "cost.add": PLATFORM_STAFF,
  // HashiNet's own books, read from its invoices, payments and costs: whoever keeps those.
  "books.platform.read": PLATFORM_STAFF,
  "billing.record": PLATFORM_STAFF,
  // Confirming a business's "I've paid" records the payment, as recording one does (ADR-0013, 6).
  "bill.confirm": PLATFORM_STAFF,
  "billing.remind": PLATFORM_STAFF,
  // Correcting an issued invoice, by voiding it or with a credit note: the admin and managers,
  // as recording payments is (ADR-0013, 6).
  "billing.correct": PLATFORM_STAFF,
  // Businesses: only HashiNet invites them (ADR-0011, 5); its whole team sees who is pending.
  "business.read": PLATFORM_ALL,
  // The platform's Overview: how every business serves, for the admin and managers; operators start
  // at the issues handed to them.
  "platform.overview": PLATFORM_STAFF,
  // Accounts: everyone who signs in, and signing someone out of HashiNet, for the admin and managers;
  // changing an account is auth's console's.
  "account.read": PLATFORM_STAFF,
  "account.sign_out": PLATFORM_STAFF,
  // Only the admin ends or restores someone's access (ADR-0020, 3).
  "account.deactivate": ["admin"],
  // Verify identity: the admin and managers, before support resets a sign-in (ADR-0020, 6).
  "account.verify": PLATFORM_STAFF,
  // A business's own profile, its name, address and logo (ADR-0009, 1): those who reach the whole
  // business read it; its owner alone changes it.
  "business.profile.read": WHOLE_BUSINESS,
  "business.profile.update": ["owner"],
  "business.invite": PLATFORM_STAFF,
  // Service access by hand (ADR-0014, 4): the admin and managers hold and restore along the allowed
  // transitions; only the admin suspends, or makes any other change, as an audited override.
  "business.access": PLATFORM_STAFF,
  "business.suspend": ["admin"],
  "business.access.override": ["admin"],
  // Closing a business is its owner's; archiving, restoring and handing it over are the admin's
  // (ADR-0020, 4 and 5).
  "business.close": ["owner"],
  "business.archive": ["admin"],
  // Who sees a business's bill issues: the bill is the owner's; selling paused by it is its
  // managers' to know (operators find out from Sell).
  "issue.bill.read": ["owner"],
  "issue.selling.read": ["business_manager", "venue_manager"],
  // A supplier's bill falling due: whoever keeps the whole business's books.
  "issue.books.read": WHOLE_BOOKS,
  // Routers and venue setups: everyone who reads issues but the accountant, who keeps only the books.
  "issue.network.read": [...PLATFORM_ALL, ...BUSINESS_MANAGERS],
  // A team's admin or owner and managers see and invite it; who may give which role is by rank
  // (access/rank.ts).
  "team.read": [...PLATFORM_STAFF, ...BUSINESS_MANAGERS],
  // Issues: everything that needs someone, worked in each workspace by its own people; operators
  // of a business see what is theirs on Today instead.
  "issue.read": [...PLATFORM_ALL, ...BUSINESS_MANAGERS, "accountant"],
  "issue.work": [...PLATFORM_ALL, ...BUSINESS_MANAGERS],
  "team.manage": [...PLATFORM_STAFF, ...BUSINESS_MANAGERS],
  // A venue's way to serving guests (ADR-0013, 2): its owner says how the router should come;
  // HashiNet's admin and managers agree the package, record its payment and schedule the setup.
  "onboarding.read": [...PLATFORM_ALL, ...BUSINESS_MANAGERS],
  "onboarding.prefer": WHOLE_BUSINESS,
  "onboarding.manage": PLATFORM_STAFF,
  // The audit log: everyone but operators, HashiNet's included (ADR-0012).
  "audit.read": [...PLATFORM_STAFF, ...BUSINESS_MANAGERS, "accountant"],
} as const satisfies Record<string, readonly MembershipRole[]>;

export type Action = keyof typeof POLICY;

/**
 * Actions that make something sellable or serving. Until an owner or manager protects their
 * sign-in they may set up for 7 days, but not these (ADR-0011, 9).
 */
const NEEDS_PROTECTION: ReadonlySet<Action> = new Set(["sale.record"]);

/**
 * Actions that sell or change what is sold: refused while the business is read-only or suspended
 * (ADR-0014, 2). Refunds and everything else stay open.
 */
const PAUSED_WHILE_READ_ONLY: ReadonlySet<Action> = new Set([
  "sale.record",
  "package.manage",
  "package.venue.assign",
  "package.venue.own",
]);

export function pausedWhileReadOnly(action: Action): boolean {
  return PAUSED_WHILE_READ_ONLY.has(action);
}

export function allows(role: MembershipRole, action: Action): boolean {
  return (POLICY[action] as readonly MembershipRole[]).includes(role);
}

export function needsProtectedSession(action: Action): boolean {
  return NEEDS_PROTECTION.has(action);
}

/** Every action the role may take: what the web draws navigation and buttons from. */
export function capabilitiesOf(role: MembershipRole): Action[] {
  return (Object.keys(POLICY) as Action[]).filter((action) => allows(role, action));
}
