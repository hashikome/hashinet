import type { AuditAction, AuditChange, AuditEntry, AuditKind } from "@hashinet/types";
import type { IconName } from "@/components/ui/icons";

const ACTION_NAME: Record<AuditAction, string> = {
  "membership.switch": "Switched workspace",
  "membership.role": "Changed a role",
  "membership.remove": "Removed from the team",
  "membership.admin_transfer": "Admin role moved, at the server",
  "account.leave_cancel": "Cancelled leaving HashiNet",
  "account.deactivate": "Deactivated an account",
  "account.reactivate": "Reactivated an account",
  "account.delete": "Account deleted, 30 days on",
  "account.verify": "Verified an identity",
  "business.close": "Closed the business",
  "business.archive": "Archived a business",
  "business.restore": "Restored a business",
  "business.hand_over": "Handed a business to a new owner",
  "business.delete": "Business deleted, 30 days after closing",
  "profile.update": "Updated their profile",
  "authenticator.add": "Set up their authenticator",
  "authenticator.remove": "Removed their authenticator",
  "passkey.add": "Added a passkey",
  "passkey.remove": "Removed a passkey",
  "password.set": "Set a new password",
  "account.name": "Changed their name",
  "account.email": "Changed their email",
  "account.leave": "Left HashiNet",
  "account.sign_out": "Signed someone out of HashiNet",
  "venue.create": "Added a venue",
  "venue.update": "Changed a venue",
  "venue.delete": "Removed a venue",
  "venue.payment_details.update": "Changed payment details",
  "venue.payment_way.choose": "Chose a venue's way to be paid",
  "venue.site.add": "Added a site open before paying",
  "venue.site.remove": "Removed a site open before paying",
  "payment_way.create": "Added a way to be paid",
  "payment_way.update": "Changed a way to be paid",
  "payment_way.delete": "Removed a way to be paid",
  "router.create": "Added a router",
  "router.update": "Changed a router",
  "router.delete": "Removed a router",
  "router.bootstrap": "Made a router's setup script",
  "router.unreachable": "Router could not be reached",
  "router.sync_failed": "Router could not be brought up to date",
  "router.time_given_back": "Gave guests back the time an outage took",
  "package.create": "Added a package",
  "package.update": "Changed a package",
  "package.delete": "Took a package off sale",
  "package.venue.assign": "Put a package on sale at a venue",
  "package.venue.unassign": "Took a package off sale at a venue",
  "package.venue.set": "Changed a package at a venue",
  "voucher.read": "Looked at voucher codes",
  "voucher.refund": "Refunded a voucher",
  "voucher.release": "Released a voucher",
  "voucher.print": "Printed vouchers",
  "voucher.revoke": "Revoked a voucher",
  "session.terminate": "Ended a session",
  "device.block": "Blocked a device",
  "device.unblock": "Unblocked a device",
  "device.delete": "Removed a device",
  "sale.record": "Sold a voucher",
  "portal.defaults.update": "Changed what new businesses' portals start with",
  "portal.defaults.reset": "Restored HashiNet's portal defaults",
  "portal.theme.add": "Added a portal theme",
  "portal.theme.default": "Changed the default portal theme",
  "portal.theme.remove": "Removed a portal theme",
  "business.profile.update": "Changed the business's name or address",
  "business.logo.upload": "Uploaded the business's logo",
  "business.logo.remove": "Removed the business's logo",
  "portal.business.update": "Changed what new venues' portals start with",
  "portal.business.reset": "Restored the portal defaults for new venues",
  "fees.update": "Changed the fees or where businesses pay",
  "billing.payment": "Recorded a payment to HashiNet",
  "billing.remind": "Reminded an owner what is owed",
  "billing.invoice.void": "Voided an invoice",
  "billing.credit_note.create": "Issued a credit note",
  "cost.add": "Added a cost",
  "money_account.create": "Added an account",
  "money_account.move": "Added or took out money",
  "money_account.transfer": "Moved money between accounts",
  "money_account.check": "Checked an account against its statement",
  "money_account.explain": "Recorded what caused a statement difference",
  "month.close": "Closed a month",
  "month.reopen": "Reopened a month",
  "expense.create": "Recorded an expense",
  "expense.correct": "Corrected an expense",
  "expense.void": "Voided an expense",
  "expense.pay": "Paid a bill",
  "expense.cash": "Paid a cost from cash held",
  "expense.approve": "Approved a cost",
  "expense.decline": "Declined a cost",
  "cash.return": "Gave cash back to its giver, uncounted",
  "cash.hand_over": "Handed over cash",
  "cash.count": "Confirmed a cash handover",
  "cash.settle": "Settled a short handover",
  "cash.limit": "Changed the petty-cash limit",
  "bill_claim.create": "Told HashiNet a bill is paid",
  "bill_claim.confirm": "Confirmed a payment to HashiNet",
  "bill_payment.account": "Named the account that paid HashiNet",
  "brand.update": "Changed a venue's captive portal",
  "brand.reset": "Restored a venue's captive portal",
  "brand.image.upload": "Uploaded a venue's logo",
  "brand.image.remove": "Removed a venue's logo",
  "invitation.issue": "Sent an invitation",
  "invitation.resend": "Sent an invitation again",
  "invitation.revoke": "Revoked an invitation",
  "invitation.accept": "Accepted an invitation",
  "business.create": "Started a business",
  "business.access": "Changed service access",
  "onboarding.prefer": "Chose how the router comes",
  "onboarding.confirm": "Confirmed a venue's package",
  // Before invoices: a package's payment recorded by hand.
  "onboarding.pay": "Recorded a package's payment",
  "onboarding.schedule": "Scheduled a setup",
};

/** What a target without a name is called: its kind. */
const KIND: Record<string, string> = {
  voucher: "A voucher",
  fees: "Fees",
  device: "A device",
  session: "A session",
  payment: "A payment",
  invitation: "An invitation",
  portal: "The portal",
  user: "Their account",
  voucher_batch: "A batch of vouchers",
  bill_payment: "A payment to HashiNet",
  invoice: "An invoice",
  credit_note: "A credit note",
  payment_way: "A way to be paid",
  money_account: "An account",
  money_move: "Money added or taken out",
  account_transfer: "A move between accounts",
  statement_check: "A statement check",
  month_close: "A month of the books",
  expense: "An expense",
  expense_payment: "A bill's payment",
  cash_handover: "A cash handover",
  bill_claim: "A payment to HashiNet",
  package: "A package",
  membership: "A person",
  router: "A router",
  venue: "A venue",
  business: "A business",
};

export const targetOf = (e: AuditEntry) => e.target.label ?? KIND[e.target.type] ?? e.target.type;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Audit log's kinds (`AUDIT_KINDS`), for its filter and its row icons. */
export const KIND_LABEL: Record<AuditKind, string> = {
  signin: "Sign-ins",
  security: "Sign-in protection",
  people: "People and invitations",
  sales: "Sales and payments",
  books: "The books",
  packages: "Packages",
  routers: "Routers and devices",
  venues: "Venues and portals",
  access: "Businesses and service access",
  other: "Everything else",
};
export const KIND_ICON: Record<AuditKind, IconName> = {
  signin: "profile",
  security: "profile",
  people: "team",
  sales: "payments",
  books: "billing",
  packages: "packages",
  routers: "routers",
  venues: "venues",
  access: "businesses",
  other: "audit",
};

/** What someone tried to do when a refusal names the policy action refused. */
const TRIED: Record<string, string> = {
  account: "change their sign-in",
  route: "do something no role may",
  "cost.read": "see what running HashiNet costs",
  "cost.add": "add a cost",
  "books.platform.read": "see HashiNet's own books",
  "venue.read": "open a venue",
  "venue.list": "list the venues",
  "venue.site.manage": "change a venue's free sites",
  "venue.create": "add a venue",
  "venue.update": "change a venue",
  "venue.delete": "remove a venue",
  "payment_way.read": "see the ways to be paid",
  "payment_way.manage": "change the ways to be paid",
  "books.read": "see the books",
  "money_account.read": "see the business's accounts",
  "money_account.manage": "add an account",
  "money_account.choose": "choose an account",
  "money_account.move": "add or take out money",
  "money_account.transfer": "move money between accounts",
  "money_account.check": "check an account against its statement",
  "month.close": "close a month",
  "month.reopen": "reopen a month",
  "expense.read": "see the expenses",
  "expense.record": "record an expense",
  "bill.claim": "tell HashiNet a bill is paid",
  "cash.read": "see the cash in people's hands",
  "cash.hand_over": "hand over cash",
  "cash.count": "count a cash handover",
  "cash.pay_cost": "pay a cost from cash",
  "cash.approve": "approve a cost",
  "cash.settle": "settle a short handover",
  "cash.limit": "change the petty-cash limit",
  "bill.confirm": "confirm a payment to HashiNet",
  "venue.payment_way.read": "see a venue's way to be paid",
  "venue.payment_way.choose": "choose a venue's way to be paid",
  "router.read": "open a router",
  "router.check": "check a router",
  "router.manage": "change a router",
  "router.install": "set up a router",
  "package.read": "see the packages",
  "package.manage": "change the packages",
  "package.venue.assign": "change a venue's packages",
  "package.venue.own": "add a venue's own package",
  "voucher.read": "see voucher codes",
  "voucher.refund": "refund a voucher",
  "voucher.release": "release a voucher",
  "session.read": "see who is online",
  "session.terminate": "end a guest's session",
  "device.read": "see the devices",
  "device.block": "block a device",
  "device.delete": "remove a device",
  "payment.read": "see the payments",
  "sale.record": "sell a voucher",
  "customer.read": "see the customers",
  "analytics.read": "open analytics",
  "analytics.platform.read": "open the platform's analytics",
  "analytics.reliability.read": "open Reliability",
  "portal.defaults.read": "see the default portal",
  "portal.defaults.update": "change the default portal",
  "portal.business.update": "change the portal",
  "brand.read": "see the brand",
  "brand.update": "change the brand",
  "fees.read": "see the fees",
  "fees.update": "change the fees",
  "billing.read": "open billing",
  "billing.overview": "see what businesses owe",
  "billing.record": "record a payment",
  "billing.remind": "send a reminder",
  "billing.correct": "correct an invoice",
  "business.read": "open a business",
  "business.profile.read": "see the business's details",
  "business.profile.update": "change the business's details",
  "business.invite": "invite a business",
  "business.access": "change service access",
  "business.suspend": "suspend a business",
  "business.access.override": "override service access",
  "issue.bill.read": "see a bill's issue",
  "issue.selling.read": "see why selling paused",
  "team.read": "see the team",
  "issue.read": "open the issues",
  "issue.books.read": "see a bill falling due",
  "issue.network.read": "see a router's or a venue's issue",
  "issue.work": "work on an issue",
  "team.manage": "change the team",
  "onboarding.read": "see a venue's setup",
  "onboarding.prefer": "choose how a router comes",
  "onboarding.manage": "manage a setup",
  "audit.read": "open the audit log",
};

/** A refused attempt's action without its ".denied"; null for an event that wasn't refused. */
export const refusedOf = (action: string): string | null =>
  action.endsWith(".denied") ? action.slice(0, -".denied".length) : null;

/** What an event says it did, as the rest of a sentence after who did it. */
export const didOf = (e: AuditEntry): string => {
  const refused = refusedOf(e.action);
  if (refused !== null) return `tried to ${TRIED[refused] ?? refused.replaceAll(/[._]/g, " ")}`;
  const name = ACTION_NAME[e.action as AuditAction] ?? e.action;
  return name.charAt(0).toLowerCase() + name.slice(1);
};

/** Who did it, as the reader may see them. */
export const whoOf = (e: AuditEntry): string =>
  e.actor === null ? "HashiNet" : e.actor.masked ? "HashiNet's team" : (e.actor.name ?? "Someone");

/** One word for someone no longer here, after their name; null for everyone else. */
export const goneOf = (e: AuditEntry): string | null =>
  e.actor?.state === "deactivated"
    ? "Deactivated"
    : e.actor?.state === "removed"
      ? "Removed"
      : null;

/** Each field that changed, its before and after; an id means nothing to a reader. */
export const changeRows = (e: AuditEntry): [string, string, string][] => {
  if (e.change === null) return [];
  const { before, after } = e.change;
  const value = (side: AuditChange, k: string) => (k in side ? side[k] : null) ?? null;
  const shown = (v: string | number | boolean | null) =>
    v === null ? "—" : String(v).replaceAll("_", " ");
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => ![value(before, k), value(after, k)].some((v) => UUID.test(String(v))))
    .map((k) => [
      k.charAt(0).toUpperCase() + k.slice(1).replaceAll("_", " "),
      shown(value(before, k)),
      shown(value(after, k)),
    ]);
};
