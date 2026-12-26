import type { Timestamp } from "./core.ts";
import type { AccessLevel, SellingPause } from "./platform.ts";

/** One of the person's memberships, for the account menu's workspaces. */
export interface MembershipSummary {
  id: string;
  scope: MembershipScope;
  role: MembershipRole;
  /** Null for the platform. Its logo heads the admin for its people; null shows its initial. */
  business: {
    id: string;
    name: string;
    logoUrl: string | null;
    /** While it is closed (ADR-0020, 4): its team reaches only Account and security, and this page. */
    closed: ClosedBusiness | null;
  } | null;
}

/** A closed business, as its team's one page says it. */
export interface ClosedBusiness {
  since: Timestamp;
  /** Its owner's name when they closed it; null when HashiNet's team archived it. */
  byOwner: string | null;
  /** When it is deleted with its records, unless HashiNet's team restores it first. */
  deletesAt: Timestamp;
}

/** How the dashboard looks; `system` follows the device. */
export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/**
 * The signed-in person (`GET /api/me`). The web draws navigation and buttons from `capabilities`,
 * never from the role.
 */
export interface Me {
  id: string;
  email: string;
  name: string;
  /** Kept per person, so it follows them in every workspace and on every device. */
  theme: ThemePreference;
  /** The day an account left, deactivated or removed now is deleted (ADR-0020). */
  deletesIfNow: Timestamp;
  /** The day a business closed or archived now is deleted: 30 days on, once its month is invoiced. */
  businessDeletesIfNow: Timestamp;
  memberships: MembershipSummary[];
  active: MembershipSummary & {
    /** The venues of a venue manager or operator; null when the role reaches every venue. */
    venueIds: string[] | null;
    access: AccessLevel;
    capabilities: string[];
    /** Why its business can't sell, while it is read-only or suspended (ADR-0014, 2): an overdue
     * bill, or held so by HashiNet's team; null while it sells. Selling and package actions then
     * stay in view, paused, and say why. */
    pause: SellingPause | null;
  };
  protection: {
    /** Platform staff, owners and managers must protect their sign-in. */
    required: boolean;
    /** As HashiNet last heard from auth: at sign-in, and after each change in Settings. */
    authenticator: boolean;
    passkeys: number;
    password: boolean;
    /** While `access` is `setup`: when the 7 days to get set up without protection end. */
    setupEndsAt: Timestamp | null;
    /** Until when this session may change its sign-in without confirming it's them; null when
     * it must confirm first (ADR-0019, 4). */
    changesUntil: Timestamp | null;
  };
}

/** Where a membership acts, and its role there (ADR-0011). */
export type MembershipScope = "platform" | "business";
export type PlatformRole = "admin" | "manager" | "operator";
export type BusinessRole =
  | "owner"
  | "business_manager"
  | "accountant"
  | "venue_manager"
  | "venue_operator";
export type MembershipRole = PlatformRole | BusinessRole;
/** Every role someone can be invited to; a business's owner comes only with the business. */
export const INVITED_ROLES = [
  "manager",
  "operator",
  "business_manager",
  "accountant",
  "venue_manager",
  "venue_operator",
] as const satisfies readonly MembershipRole[];
/** Roles that work at chosen venues of their business, not all of them. */
export const VENUE_ROLES = [
  "venue_manager",
  "venue_operator",
] as const satisfies readonly BusinessRole[];

/** A pending invitation, as the platform's Businesses page lists it. */
export interface InvitationRecord {
  id: string;
  email: string;
  scope: MembershipScope;
  role: MembershipRole;
  /** Null for a new business's owner and for a platform role. */
  businessId: string | null;
  /** The venues a venue manager or venue operator is invited to; empty for every other role. */
  venueIds: string[];
  invitedBy: string | null;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  /** When it was revoked; null unless `state` is revoked. */
  revokedAt: Timestamp | null;
  /**
   * Waiting: its link works until `expiresAt`, and it can be sent again or revoked. Expired or revoked:
   * listed 30 days from that day, to be sent again. Accepted invitations are never listed.
   */
  state: InvitationState;
}

export type InvitationState = "waiting" | "expired" | "revoked";

export interface InvitationList {
  invitations: InvitationRecord[];
}

/**
 * What the invitation page shows before anything is entered: for the person signed in, or once auth
 * has confirmed that the link is one it sent.
 */
export interface InvitationPreview {
  /** The address invited. */
  email: string;
  /** Who invited them; null for the platform's first admin, whom nobody did. */
  inviter: string | null;
  /** Starting a new business, joining HashiNet's team, or joining a business's team, in `role`. */
  kind: "business_owner" | "platform_member" | "business_member";
  /** For a member: the role offered. */
  role: MembershipRole | null;
  /** For a business member: the business they join. */
  businessName: string | null;
  /** The venues the role is for, by name; empty when it covers every venue. */
  venues: string[];
}

/** One person on a team, as its Team page lists them. */
export interface TeamMember {
  membershipId: string;
  name: string;
  email: string;
  role: MembershipRole;
  /** The venues of a venue manager or venue operator; empty for a role over every venue. */
  venueIds: string[];
  /** When they were given the role they hold. */
  roleSince: Timestamp;
  /** Who invited them, and when it was sent; null for someone nobody invited. */
  invitedBy: string | null;
  invitedOn: Timestamp | null;
  /** When they last worked in this workspace; null if never yet. */
  lastUsedAt: Timestamp | null;
  /** Leaving or deactivated people keep their role until their account is deleted. */
  state: PersonState;
  /** Whether the reader may change their role or remove them (by rank, ADR-0011, 6). */
  manageable: boolean;
  /**
   * Cash handed to them and not counted yet, by whom: it goes back to its giver if they are removed
   * first, unless a manager counts it for them. Only for someone the reader may remove.
   */
  uncounted: UncountedCash[];
}

/** Cash handed to someone and not counted yet: who gave it, and how much. */
export interface UncountedCash {
  handoverId: string;
  from: string;
  amountTsh: number;
}

/** `DELETE /api/team/:id`: when the person's account is deleted, if this took their last role. */
export interface TeamRemoval {
  deletesAt: Timestamp | null;
}

/** `GET /api/team`: the reader's team and its pending invitations. */
export interface TeamList {
  members: TeamMember[];
  invitations: InvitationRecord[];
  /** The roles the reader may invite, give or take away. */
  assignable: MembershipRole[];
}

/** Where an account works: a business, with its role and, for a venue role, its venues. */
export interface AccountSeat {
  businessId: string;
  business: string;
  role: MembershipRole;
  /** The venues' names for a venue role; null for a role over the whole business. */
  venues: string[] | null;
}

/**
 * One account that signs in to HashiNet, as HashiNet's admin and managers see it on Accounts: where
 * it works and how it signs in, read-only (changing the account is auth's console's).
 */
/** A person's lifecycle (ADR-0020): every state but active is deleted on its day unless undone. */
export type PersonState = "active" | "leaving" | "deactivated" | "removed";

/**
 * `GET /api/me/leave`: why Leave is refused now (the only owner, or the admin); null when it can go. With
 * the cash handed to them and not counted yet, which goes back to its givers as they leave.
 */
export interface LeaveState {
  refused: string | null;
  uncounted: UncountedCash[];
}

/** What a leaving person's one page shows. */
export interface LeavingState {
  state: PersonState;
  /** When their data is deleted; null while active. */
  deletesAt: Timestamp | null;
  /** Whole days until then, at least 1; null while active. */
  daysLeft: number | null;
  /** Whose books keep what they recorded, by name: their businesses', or HashiNet for its own team. */
  books: string[];
}

/** Whether Verify identity can check an account now, and its last check (ADR-0020, 6). */
export interface VerifyState {
  open: boolean;
  /** Why it can't, in a sentence: too little on record, or no checks left today. */
  why: string | null;
  /** Checks left today, of 3. */
  left: number;
  last: { at: Timestamp; matched: number } | null;
  /** How many must match: 2. */
  needed: number;
}

/** A check's answer: how many matched, never what is on record. */
export interface VerifyCheck {
  matched: number;
  needed: number;
  left: number;
}

export interface AccountRecord {
  id: string;
  name: string;
  email: string;
  /** Its last sign-in or use of a session; null for one that hasn't signed in since it was recorded. */
  lastActiveAt: Timestamp | null;
  /** Its role on HashiNet's team; null for someone only in businesses. */
  team: MembershipRole | null;
  businesses: AccountSeat[];
  /** Its ways in, as auth last said. */
  password: boolean;
  passkeys: number;
  authenticator: boolean;
  /** Whether the reader may sign it out of HashiNet: never themselves or someone at or above them. */
  mayBeSignedOut: boolean;
  /** Whether the reader may run Verify identity on it (ADR-0020, 6): the same reach as signing out. */
  mayVerify: boolean;
  state: PersonState;
  /** When `state` took effect, who set it (null when they left themselves), why (Deactivate's reason),
   * and where a removal took their last role; all null while active. */
  stateSince: Timestamp | null;
  stateBy: string | null;
  stateReason: string | null;
  stateFrom: string | null;
  /** When their data is deleted; null while active. */
  deletesAt: Timestamp | null;
  /** Only HashiNet's admin deactivates and reactivates, never themselves, the admin, or a business's
   * only owner (who is suspended and handed over instead); why not, in a sentence, when it can't. */
  mayDeactivate: boolean;
  mayReactivate: boolean;
  deactivateRefused: string | null;
}

/** A waiting or lapsed invitation to the address searched for, so support sees it on its way. */
export interface AccountInvitation {
  id: string;
  email: string;
  scope: MembershipScope;
  role: MembershipRole;
  /** The business it's to; null for HashiNet's team or a new business. */
  business: string | null;
  state: InvitationState;
  expiresAt: Timestamp;
  revokedAt: Timestamp | null;
}

export interface AccountList {
  accounts: AccountRecord[];
  /** Only for a search: invitations to a matching address that has no account yet. */
  invitations: AccountInvitation[];
}
