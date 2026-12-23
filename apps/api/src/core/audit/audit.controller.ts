import {
  AUDIT_KINDS,
  type AuditAction,
  type AuditChange,
  type AuditEntry,
  type AuditList,
  type DeniedAction,
  type MembershipRole,
  type MembershipScope,
  type PersonState,
} from "@hashinet/types";
import { Controller, Get, Query } from "@nestjs/common";
import { z } from "zod";
import type { AuditLogWhereInput } from "../../generated/prisma/models.js";
import { Can, CurrentPrincipal } from "../access/access.guard.js";
import { allows } from "../access/policy.js";
import type { Principal, SignInMethod } from "../access/principal.js";
import { PrismaService } from "../database/prisma.service.js";
import { parseInput } from "../http/validation.js";
import { businessDayStart } from "../time/business-day.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KINDS = Object.keys(AUDIT_KINDS) as [
  keyof typeof AUDIT_KINDS,
  ...(keyof typeof AUDIT_KINDS)[],
];

const auditQuery = z.object({
  /** A kind of event (`AUDIT_KINDS`), or "other" for what no kind claims. */
  kind: z
    .enum([...KINDS, "other"])
    .nullable()
    .default(null),
  /** HashiNet's team narrowing the platform's log to one business. */
  businessId: z.uuid().nullable().default(null),
  venueId: z.uuid().nullable().default(null),
  /** One session's events ("show this session's events"). */
  session: z.uuid().nullable().default(null),
  /** HashiNet's team on one person's account (Accounts): what was done to them or their roles. */
  about: z.uuid().nullable().default(null),
  /** Business days, both included. */
  from: z.iso.date().nullable().default(null),
  to: z.iso.date().nullable().default(null),
  /** Who acted, by name, or what was done, by its event name. */
  search: z.string().trim().max(80).nullable().default(null),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.uuid().nullable().default(null),
  include: z.enum(["reads"]).nullable().default(null),
});

/**
 * The audit log, scoped like everything else (ADR-0012): platform roles see every row; a
 * business's owner and business managers their business; a venue manager their venues. Reads
 * are left out unless asked for.
 */
@Controller("api/audit")
export class AuditController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Can("audit.read")
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query() query: unknown,
  ): Promise<AuditList> {
    const q = parseInput(auditQuery, query);
    // One person's account: events naming them, or one of their memberships. HashiNet's team alone;
    // a business narrows by its own people's names.
    const aboutWhere: AuditLogWhereInput =
      q.about === null || principal.scope !== "platform"
        ? {}
        : {
            OR: [
              { targetType: "user", targetId: q.about },
              {
                targetType: "membership",
                targetId: {
                  in: (
                    await this.db.membership.findMany({
                      where: { userId: q.about },
                      select: { id: true },
                    })
                  ).map((m) => m.id),
                },
              },
            ],
          };
    // The calendar day after `day`, worked on the date alone.
    const next = (day: string) =>
      new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const where: AuditLogWhereInput = {
      AND: [
        scopeOf(principal),
        q.venueId === null ? {} : { venueId: q.venueId },
        q.businessId === null || principal.scope !== "platform" ? {} : { businessId: q.businessId },
        // A business can't narrow to HashiNet's staff's sessions: those stay private.
        q.session === null ? {} : { sessionId: q.session, ...visibleActor(principal) },
        q.kind === null ? {} : kindWhere(q.kind),
        aboutWhere,
        q.include === "reads" ? {} : { category: { not: "read" } },
        q.before === null ? {} : { id: { lt: q.before } },
        q.from === null ? {} : { createdAt: { gte: businessDayStart(q.from) } },
        q.to === null ? {} : { createdAt: { lt: businessDayStart(next(q.to)) } },
        q.search === null || q.search === ""
          ? {}
          : {
              OR: [
                { action: { contains: q.search, mode: "insensitive" } },
                // A name finds only someone the reader may see by name.
                {
                  actorMembership: {
                    ...(principal.scope === "business" ? { scope: "business" as const } : {}),
                    user: { name: { contains: q.search, mode: "insensitive" } },
                  },
                },
              ],
            },
      ],
    };
    const rows = await this.db.auditLog.findMany({
      where,
      include: {
        actorMembership: { include: { user: { select: { name: true, state: true } } } },
        business: { select: { id: true, name: true } },
      },
      orderBy: { id: "desc" },
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    const [venues, labels] = await Promise.all([
      this.db.venue.findMany({
        where: { id: { in: page.flatMap((r) => (r.venueId === null ? [] : [r.venueId])) } },
        select: { id: true, name: true },
      }),
      this.labels(page),
    ]);
    const venueOf = new Map(venues.map((v) => [v.id, v]));
    return {
      entries: page.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        actor: row.actorMembership ? actorOf(principal, row, row.actorMembership) : null,
        action: row.action as AuditAction | DeniedAction,
        category: row.category,
        target: {
          type: row.targetType,
          id: row.targetId,
          label: labelOf(labels.get(`${row.targetType}:${row.targetId}`) ?? null, row.businessId),
        },
        business: row.business,
        venue: row.venueId === null ? null : (venueOf.get(row.venueId) ?? null),
        outcome: row.outcome,
        change: changeOf(row.change, principal),
        reason: row.reason,
      })),
      nextBefore: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /**
   * Names for targets that have one, read now, so a renamed venue reads as it is called today.
   * Devices, vouchers, sessions and guests' payments stay unnamed: their names are MAC addresses and
   * codes. Invoices and credit notes go by their numbers, a payment to HashiNet by what it settled.
   */
  private async labels(
    rows: { targetType: string; targetId: string | null }[],
  ): Promise<Map<string, { name: string; businessId: string | null }>> {
    // A target id is free text: only a UUID can name a row.
    const ids = (type: string) =>
      rows.flatMap((r) =>
        r.targetType === type && r.targetId !== null && UUID.test(r.targetId) ? [r.targetId] : [],
      );
    const [venues, routers, packages, businesses, members, invoices, notes, billPayments, users] =
      await Promise.all([
        this.db.venue.findMany({
          where: { id: { in: ids("venue") } },
          select: { id: true, name: true, businessId: true },
        }),
        this.db.router.findMany({
          where: { id: { in: ids("router") } },
          select: { id: true, name: true, venue: { select: { businessId: true } } },
        }),
        this.db.package.findMany({
          where: { id: { in: ids("package") } },
          select: { id: true, name: true, businessId: true },
        }),
        this.db.business.findMany({
          where: { id: { in: ids("business") } },
          select: { id: true, name: true },
        }),
        this.db.membership.findMany({
          where: { id: { in: ids("membership") } },
          select: { id: true, businessId: true, user: { select: { name: true } } },
        }),
        this.db.invoice.findMany({
          where: { id: { in: ids("invoice") } },
          select: { id: true, number: true, businessId: true },
        }),
        this.db.creditNote.findMany({
          where: { id: { in: ids("credit_note") } },
          select: { id: true, number: true, businessId: true },
        }),
        // A payment to HashiNet is named by the invoices it settled.
        this.db.billPayment.findMany({
          where: { id: { in: ids("bill_payment") } },
          select: {
            id: true,
            businessId: true,
            allocations: { select: { invoice: { select: { number: true } } } },
          },
        }),
        // Someone signed out of HashiNet from Accounts: named, in no business.
        this.db.user.findMany({
          where: { id: { in: ids("user") } },
          select: { id: true, name: true },
        }),
      ]);
    return new Map([
      ...users.map((u) => [`user:${u.id}`, { name: u.name, businessId: null }] as const),
      ...venues.map((v) => [`venue:${v.id}`, { name: v.name, businessId: v.businessId }] as const),
      ...routers.map(
        (r) => [`router:${r.id}`, { name: r.name, businessId: r.venue.businessId }] as const,
      ),
      ...packages.map(
        (p) => [`package:${p.id}`, { name: p.name, businessId: p.businessId }] as const,
      ),
      ...businesses.map((b) => [`business:${b.id}`, { name: b.name, businessId: b.id }] as const),
      ...members.map(
        (m) => [`membership:${m.id}`, { name: m.user.name, businessId: m.businessId }] as const,
      ),
      ...invoices.map(
        (i) => [`invoice:${i.id}`, { name: i.number, businessId: i.businessId }] as const,
      ),
      ...notes.map(
        (n) => [`credit_note:${n.id}`, { name: n.number, businessId: n.businessId }] as const,
      ),
      ...billPayments.map(
        (p) =>
          [
            `bill_payment:${p.id}`,
            {
              name: p.allocations
                .map((a) => a.invoice.number)
                .sort()
                .join(", "),
              businessId: p.businessId,
            },
          ] as const,
      ),
    ]);
  }
}

/**
 * Who acted, as this reader may see them: a business sees HashiNet's staff as HashiNet's team, with
 * who it was and their session kept private (ADR-0012).
 */
function actorOf(
  principal: Principal,
  row: { sessionId: string | null; signedInWith: SignInMethod | null },
  membership: {
    scope: MembershipScope;
    role: MembershipRole;
    status: "active" | "removed";
    user: { name: string; state: PersonState };
  },
): NonNullable<AuditEntry["actor"]> {
  const masked = principal.scope === "business" && membership.scope === "platform";
  return {
    name: masked ? null : membership.user.name,
    role: membership.role,
    masked,
    signedInWith: masked ? null : row.signedInWith,
    session: masked ? null : row.sessionId,
    // Their role here first: removed from this workspace reads Removed whatever they do elsewhere.
    state: masked ? null : membership.status === "removed" ? "removed" : membership.user.state,
  };
}

/** For a business reader, only rows whose actor isn't HashiNet's staff; anyone else sees all. */
function visibleActor(principal: Principal): AuditLogWhereInput {
  return principal.scope === "business" ? { actorMembership: { scope: "business" } } : {};
}

/** The events of one kind: those whose action starts as the kind's do; "other", none of them. */
function kindWhere(kind: keyof typeof AUDIT_KINDS | "other"): AuditLogWhereInput {
  const starts = (k: keyof typeof AUDIT_KINDS) =>
    AUDIT_KINDS[k].map((s) => ({ action: { startsWith: s } }));
  if (kind !== "other") return { OR: starts(kind) };
  return { NOT: { OR: KINDS.flatMap(starts) } };
}

/** A name shows only when what it names belongs to the row's business, so no row reads across. */
function labelOf(
  target: { name: string; businessId: string | null } | null,
  businessId: string | null,
): string | null {
  return target !== null && target.businessId === businessId ? target.name : null;
}

/** Whoever doesn't read the business's accounts (HashiNet's team, a venue manager) never sees them in the log (ADR-0021). */
const readsBooks = (principal: Principal) => allows(principal.role, "money_account.read");
const without = (starts: readonly string[]): AuditLogWhereInput => ({
  NOT: { OR: starts.map((start) => ({ action: { startsWith: start } })) },
});

/**
 * HashiNet's team sees none of a business's books (business-money.md, 9); a venue manager sees their
 * venues' expenses but not the accounts; whoever keeps the whole business's books sees all of it.
 */
function scopeOf(principal: Principal): AuditLogWhereInput {
  if (principal.scope === "platform")
    return { AND: [whereOf(principal), without(AUDIT_KINDS.books)] };
  if (readsBooks(principal)) return whereOf(principal);
  return { AND: [whereOf(principal), without(["money_account."])] };
}

function whereOf(principal: Principal): AuditLogWhereInput {
  // HashiNet's team sees every business (workspace business-money.md, 9).
  if (principal.scope === "platform") return {};
  if (principal.venueIds === null) return { businessId: principal.businessId };
  // A venue manager's venues, and what people who work there did for the whole business, such as
  // blocking a device or inviting someone.
  const theirs = { in: principal.venueIds };
  return {
    businessId: principal.businessId,
    OR: [
      { venueId: theirs },
      { venueId: null, actorMembership: { venues: { some: { venueId: theirs } } } },
    ],
  };
}

/** What a change names of the books, such as the account a way lands in: only whoever reads the accounts sees it (ADR-0021). */
const BOOKS_VALUES = new Set(["account"]);

function changeOf(value: unknown, principal: Principal): AuditEntry["change"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { before, after } = value as { before?: unknown; after?: unknown };
  const hide = readsBooks(principal) ? new Set<string>() : BOOKS_VALUES;
  return { before: valuesOf(before, hide), after: valuesOf(after, hide) };
}

function valuesOf(value: unknown, hide: Set<string>): AuditChange {
  const out: AuditChange = {};
  if (typeof value !== "object" || value === null) return out;
  for (const [key, v] of Object.entries(value)) {
    if (hide.has(key)) continue;
    if (v === null || ["string", "number", "boolean"].includes(typeof v)) {
      out[key] = v as string | number | boolean | null;
    }
  }
  return out;
}
