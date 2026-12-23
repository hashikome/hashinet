import type { MembershipRole, PersonState } from "./people.ts";

/** ISO 8601 timestamp in UTC. */
export type Timestamp = string;
/** Decimal amount in whole or fractional TSH, serialised as a string. */
export type DecimalString = string;

/** Every error the API answers with. */
export interface ApiError {
  /** Stable and machine-readable, such as `VALIDATION_FAILED` or `NOT_FOUND`. */
  code: string;
  message: string;
  /** Field problems for `VALIDATION_FAILED`, keyed by field path; otherwise null. */
  details: Record<string, string> | null;
}

/** Every action the audit log records (ADR-0012): a closed list, each with its own bounded change. */
export const AUDIT_ACTIONS = [
  "membership.switch",
  "membership.role",
  "membership.remove",
  "membership.admin_transfer",
  "profile.update",
  "authenticator.add",
  "authenticator.remove",
  "passkey.add",
  "passkey.remove",
  "password.set",
  "account.name",
  "account.email",
  "account.leave",
  "account.leave_cancel",
  "account.deactivate",
  "account.reactivate",
  "account.delete",
  "account.verify",
  "business.close",
  "business.archive",
  "business.restore",
  "business.hand_over",
  "business.delete",
  "account.sign_out",
  "venue.create",
  "venue.update",
  "venue.delete",
  // Recorded before ways to pay moved to the business; kept so those rows still read.
  "venue.payment_details.update",
  "venue.payment_way.choose",
  "venue.site.add",
  "venue.site.remove",
  "payment_way.create",
  "payment_way.update",
  "payment_way.delete",
  "money_account.create",
  "money_account.move",
  "money_account.transfer",
  "money_account.check",
  "money_account.explain",
  "month.close",
  "month.reopen",
  "expense.create",
  "expense.correct",
  "expense.void",
  "expense.pay",
  "expense.cash",
  "expense.approve",
  "expense.decline",
  "cash.return",
  "cash.hand_over",
  "cash.count",
  "cash.settle",
  "cash.limit",
  "bill_claim.create",
  "bill_claim.confirm",
  "bill_payment.account",
  "router.create",
  "router.update",
  "router.delete",
  "router.bootstrap",
  "router.unreachable",
  "router.sync_failed",
  "router.time_given_back",
  "package.create",
  "package.update",
  "package.delete",
  // Recorded before a venue's prices: kept so those rows still read.
  "package.venue.assign",
  "package.venue.unassign",
  "package.venue.set",
  "voucher.read",
  "voucher.refund",
  "voucher.release",
  // Kept for rows recorded before vouchers existed only by their sale (ADR-0017); nothing records them now.
  "voucher.print",
  "voucher.revoke",
  "session.terminate",
  "device.block",
  "device.unblock",
  "device.delete",
  "sale.record",
  "portal.defaults.update",
  "portal.defaults.reset",
  "portal.theme.add",
  "portal.theme.default",
  "portal.theme.remove",
  "portal.business.update",
  "business.profile.update",
  "business.logo.upload",
  "business.logo.remove",
  "portal.business.reset",
  "fees.update",
  "billing.payment",
  "billing.remind",
  "billing.invoice.void",
  "billing.credit_note.create",
  "cost.add",
  "brand.update",
  "brand.reset",
  "brand.image.upload",
  "brand.image.remove",
  "invitation.issue",
  "invitation.resend",
  "invitation.revoke",
  "invitation.accept",
  "business.create",
  "business.access",
  "onboarding.prefer",
  "onboarding.confirm",
  // Slice 3's payments by hand, before invoices; kept for the rows already in the log.
  "onboarding.pay",
  "onboarding.schedule",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
/** A refused attempt: the policy action that was refused, such as `package.manage.denied`. */
export type DeniedAction = `${string}.denied`;

/**
 * The kinds the Audit log groups events into, by the start of their action's name (one list for the
 * filter and the icons): `package.update` and `package.manage.denied` are both packages.
 */
export const AUDIT_KINDS = {
  signin: ["auth.", "session."],
  security: ["authenticator.", "passkey.", "password.", "account."],
  people: ["membership.", "invitation.", "team.", "profile."],
  sales: ["voucher.", "sale.", "payment", "billing.", "bill_claim.", "customer.", "cost."],
  // A business's books: never shown to HashiNet's team (workspace business-money.md, 9).
  books: ["money_account.", "expense.", "cash.", "month.", "bill_payment."],
  packages: ["package."],
  routers: ["router.", "device."],
  venues: ["venue.", "portal.", "brand.", "business.profile", "business.logo"],
  access: [
    "business.access",
    "business.suspend",
    "business.create",
    "business.invite",
    "onboarding.",
    "fees.",
  ],
} as const satisfies Record<string, readonly string[]>;
export type AuditKind = keyof typeof AUDIT_KINDS | "other";

/** The kind an action belongs to; "other" when no kind claims it. */
export function auditKindOf(action: string): AuditKind {
  for (const [kind, starts] of Object.entries(AUDIT_KINDS)) {
    if (starts.some((s) => action.startsWith(s))) return kind as keyof typeof AUDIT_KINDS;
  }
  return "other";
}
export type AuditCategory = "change" | "read" | "auth";
export type AuditOutcome = "success" | "no_change" | "failed" | "denied";
/** A bounded before and after: statuses, prices, roles, counts. Never names, emails, codes,
 * tokens or addresses. */
export type AuditChange = Record<string, string | number | boolean | null>;

/** One audit row as the Audit log page shows it. Names are read when answering. */
export interface AuditEntry {
  id: string;
  createdAt: Timestamp;
  /** Null for HashiNet itself. For a business reader, HashiNet's staff are `masked`: no name, no
   * session, shown as HashiNet's team. */
  actor: {
    name: string | null;
    role: MembershipRole;
    masked: boolean;
    signedInWith: "password" | "authenticator" | "passkey" | null;
    session: string | null;
    /** Removed when their role here is gone, otherwise where their account stands; null when masked. */
    state: PersonState | null;
  } | null;
  action: AuditAction | DeniedAction;
  category: AuditCategory;
  /** `label` names a venue, router, package, business or person; null for everything else. */
  target: { type: string; id: string | null; label: string | null };
  /** Null for HashiNet's own events. */
  business: { id: string; name: string } | null;
  venue: { id: string; name: string } | null;
  outcome: AuditOutcome;
  change: { before: AuditChange; after: AuditChange } | null;
  /** Why it was refused or failed, in the API's own words; null otherwise. */
  reason: string | null;
}

export interface AuditList {
  entries: AuditEntry[];
  nextBefore: string | null;
}

/** A device on a router's hotspot right now, as the router reports it. */
export interface LiveClient {
  id: string;
  /** The voucher code the device signed in with. */
  user: string;
  mac: string;
  ip: string;
  uptime: string;
  idleTime: string;
  bytesIn: number;
  bytesOut: number;
}

/**
 * A message on the live socket (`/ws/live`). Hotspot updates reach admins and the managers of
 * that venue; provisioning transcripts reach admins only.
 */
export type LiveMessage =
  | {
      type: "hotspot_update";
      routerId: string;
      routerName: string;
      venueId: string;
      venueName: string;
      timestamp: Timestamp;
      clients: LiveClient[];
    }
  | {
      type: "provision_log";
      event: {
        runId: string;
        seq: number;
        at: Timestamp;
        level: "debug" | "info" | "warn" | "error";
        phase: "connect" | "command" | "step" | "summary";
        scope: string;
        message: string;
        /** The RouterOS command, with secret parameters already redacted (`password=***`). */
        command: string | null;
        params: string[] | null;
        durationMs: number | null;
        outcome: "ok" | "failed" | "unsupported" | "skipped" | null;
      };
    };

/** A business's and a venue's region is chosen from these, never typed. */
export const REGIONS = [
  "Arusha",
  "Dar es Salaam",
  "Dodoma",
  "Geita",
  "Iringa",
  "Kagera",
  "Kaskazini Pemba",
  "Kaskazini Unguja",
  "Katavi",
  "Kigoma",
  "Kilimanjaro",
  "Kusini Pemba",
  "Kusini Unguja",
  "Lindi",
  "Manyara",
  "Mara",
  "Mbeya",
  "Mjini Magharibi",
  "Morogoro",
  "Mtwara",
  "Mwanza",
  "Njombe",
  "Pwani",
  "Rukwa",
  "Ruvuma",
  "Shinyanga",
  "Simiyu",
  "Singida",
  "Songwe",
  "Tabora",
  "Tanga",
] as const;
export type Region = (typeof REGIONS)[number];
