import type { VerifyCheck, VerifyState } from "@hashinet/types";
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { outranks } from "../../core/access/rank.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { parseInput } from "../../core/http/validation.js";
import { businessDayOf } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";

const CHECKS_A_DAY = 3;
const MATCHES_NEEDED = 2;
const NO_CHECKS_LEFT = "No checks left today for this account: try again tomorrow.";

const answers = z
  .object({
    name: z.string().trim().max(160).default(""),
    paid: z.string().trim().max(80).default(""),
    digits: z.string().trim().max(20).default(""),
  })
  .refine((a) => [a.name, a.paid, a.digits].filter((x) => x.length > 0).length >= MATCHES_NEEDED, {
    message: "Type what they told you: at least two answers.",
    path: ["name"],
  });

/** What the account's businesses hold, compared and never shown. */
interface Facts {
  names: string[];
  /** HashiNet's newest payment from any of them; null with none. */
  amount: number | null;
  /** The last 3 digits of the number it last paid HashiNet from, as its confirmed "I've paid" says. */
  digits: string | null;
}

const onRecord = (f: Facts) =>
  [f.names.length > 0, f.amount !== null, f.digits !== null].filter(Boolean).length;

/** A name as compared: lower case, letters and digits only, single spaces. */
const plain = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * The one amount in what was typed ("TSh 45,000 on 4 Nov" gives 45000): numbers under 1,000 are the
 * date's. More than one amount gives none, so listing guesses never matches.
 */
function amountIn(t: string): number | null {
  const amounts = (t.replace(/(\d)[,\s.](?=\d{3}\b)/g, "$1").match(/\d+/g) ?? [])
    .map(Number)
    .filter((n) => n >= 1000);
  return amounts.length === 1 ? (amounts[0] ?? null) : null;
}

/** Each fact matches one exact value: the whole name of the business or a venue, the one amount, the digits. */
function matched(f: Facts, a: { name: string; paid: string; digits: string }): number {
  const name = plain(a.name);
  const digits = a.digits.replace(/\D/g, "");
  return [
    name.length > 0 && f.names.some((n) => plain(n) === name),
    f.amount !== null && amountIn(a.paid) === f.amount,
    f.digits !== null && digits.length === 3 && digits === f.digits,
  ].filter(Boolean).length;
}

/**
 * Verify identity (ADR-0020, 6): before support resets someone's sign-in in the sign-in service, the
 * platform admin or a manager types the three answers the person wrote, and the API says only how many
 * matched what their businesses hold, never the records. Two must; 3 checks per account a business day,
 * each audited. Never on themselves or anyone at or above them; it changes nothing, so it asks no Confirm
 * it's you. Someone with fewer than two facts on record is confirmed in person or by a call instead.
 */
@Injectable()
export class VerifyIdentity {
  private readonly audit: AuditLog;

  constructor(private readonly db: PrismaService) {
    this.audit = new AuditLog(db);
  }

  async state(staff: Principal, userId: string, now = new Date()): Promise<VerifyState> {
    const { user, facts } = await this.reach(staff, userId);
    const checks = await this.checks(userId);
    const today = checks.filter((c) => businessDayOf(c.at) === businessDayOf(now)).length;
    const first = user.name.split(" ")[0] ?? user.name;
    const business = user.memberships.some((m) => m.businessId !== null);
    const why =
      onRecord(facts) < MATCHES_NEEDED
        ? business
          ? `There's too little on record for ${first} to check here. Call them back on the number they gave HashiNet.`
          : `${first} is only on HashiNet's team, so there's nothing on record to check. Confirm it's them in person or by a call.`
        : today >= CHECKS_A_DAY
          ? NO_CHECKS_LEFT
          : null;
    const last = checks[0];
    return {
      open: why === null,
      why,
      left: Math.max(0, CHECKS_A_DAY - today),
      last: last ? { at: last.at.toISOString(), matched: last.matched } : null,
      needed: MATCHES_NEEDED,
    };
  }

  async check(
    staff: Principal,
    userId: string,
    body: unknown,
    now = new Date(),
  ): Promise<VerifyCheck> {
    const typed = parseInput(answers, body);
    const state = await this.state(staff, userId, now);
    if (!state.open) {
      if (state.why === null) throw new Error("Verify identity closed without saying why");
      throw new ForbiddenException(apiError("VERIFY_CLOSED", state.why));
    }
    const { facts } = await this.reach(staff, userId);
    const n = matched(facts, typed);
    // Checks sent at once are counted one at a time, so the day's limit holds.
    const left = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`account.verify:${userId}`}))`;
      const today = (await this.checks(userId, tx)).filter(
        (c) => businessDayOf(c.at) === businessDayOf(now),
      ).length;
      if (today >= CHECKS_A_DAY) {
        throw new ForbiddenException(apiError("VERIFY_CLOSED", NO_CHECKS_LEFT));
      }
      await this.audit.record(
        staff,
        {
          action: "account.verify",
          businessId: null,
          venueId: null,
          target: { type: "user", id: userId },
          change: { before: {}, after: { matched: n } },
        },
        tx,
      );
      return CHECKS_A_DAY - today - 1;
    });
    return { matched: n, needed: MATCHES_NEEDED, left };
  }

  /** The account, if the reader may verify it, with the facts its active businesses hold. */
  private async reach(staff: Principal, userId: string) {
    const user = await this.db.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { memberships: { where: { status: "active" } } },
    });
    if (user === null)
      throw new NotFoundException(apiError("NOT_FOUND", "That account isn't on HashiNet."));
    const team = user.memberships.find((m) => m.scope === "platform")?.role ?? null;
    if (user.id === staff.userId || (team !== null && !outranks(staff.role, team))) {
      throw new ForbiddenException(
        apiError("OUT_OF_REACH", "You can't verify yourself, or someone at or above you."),
      );
    }
    const ids = [...new Set(user.memberships.flatMap((m) => (m.businessId ? [m.businessId] : [])))];
    const [businesses, paid, claim] = await Promise.all([
      this.db.business.findMany({
        where: { id: { in: ids } },
        select: { name: true, venues: { select: { name: true } } },
      }),
      this.db.billPayment.findFirst({
        where: { businessId: { in: ids } },
        orderBy: [{ receivedOn: "desc" }, { createdAt: "desc" }],
        select: { amountTsh: true },
      }),
      this.db.billClaim.findFirst({
        where: { businessId: { in: ids }, state: "confirmed" },
        orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }],
        select: { account: { select: { number: true, ways: { select: { id: true }, take: 1 } } } },
      }),
    ]);
    // An account a way to be paid lands in may show its number to guests: its digits prove nothing.
    const number =
      claim && claim.account.ways.length === 0
        ? (claim.account.number?.replace(/\D/g, "") ?? "")
        : "";
    const facts: Facts = {
      names: businesses
        .flatMap((b) => [b.name, ...b.venues.map((v) => v.name)])
        .map((n) => n.toLowerCase()),
      amount: paid?.amountTsh ?? null,
      digits: number.length >= 3 ? number.slice(-3) : null,
    };
    return { user, facts };
  }

  /** Its checks, newest first, as the audit log keeps them. */
  private async checks(userId: string, db: Pick<Prisma.TransactionClient, "auditLog"> = this.db) {
    const rows = await db.auditLog.findMany({
      where: { action: "account.verify", targetType: "user", targetId: userId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { createdAt: true, change: true },
    });
    return rows.map((r) => ({ at: r.createdAt, matched: matchedOf(r.change) }));
  }
}

const recorded = z.object({ after: z.object({ matched: z.number() }) });
const matchedOf = (change: unknown) => recorded.parse(change).after.matched;
