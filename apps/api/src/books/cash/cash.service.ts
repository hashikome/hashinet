import type {
  CashHolder,
  CashMovement,
  CashNotice,
  CashView,
  CostToApprove,
  HandoverTarget,
  HandoverToCount,
  MembershipRole,
  ReceiptUpload,
} from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { allows } from "../../core/access/policy.js";
import type { Principal } from "../../core/access/principal.js";
import { outranks } from "../../core/access/rank.js";
import { reachesAll } from "../../core/access/venue-scope.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { oneLine, parseInput, shillings } from "../../core/http/validation.js";
import { businessDayOf, businessDayStart, dateOf } from "../../core/time/business-day.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import { tsh } from "../../platform/billing/invoice-emails.js";
import { IssuesService } from "../../platform/issues/issues.service.js";
import { bookOn, closedMonths } from "../months/closed.js";
import { cashHeld, freeOf, type Held, heldBy } from "./held.js";
import { Receipts, receiptRoute } from "./receipts.js";

/** What a cost paid from cash can be: the small ones (prototype `pettyDialog`). */
const CASH_CATEGORIES = ["transport", "utilities", "general"] as const;

const handOverInput = z.object({
  /** A person's membership, or an account: one of them. */
  toId: z.uuid().nullable().default(null),
  accountId: z.uuid().nullable().default(null),
  amountTsh: shillings(),
});
const countInput = z.object({
  gotTsh: z.number("must be a number").int("must be whole shillings").min(0, "can't be below zero"),
});
const declineInput = z.object({ reason: oneLine(240).min(1, "is required") });
const noticeKind = z.enum(["declined", "returned"]);
const settleInput = z.object({
  how: z.enum(["recover", "write_off"], "choose recover or write off"),
});
const costInput = z.object({
  what: oneLine(160).min(1, "is required"),
  category: z.enum(CASH_CATEGORIES, "choose a category"),
  venueId: z.uuid("choose a venue"),
  amountTsh: shillings(),
  receiptKey: z.string("add a photo of the receipt").min(1, "add a photo of the receipt"),
});
const limitInput = z.object({
  pettyLimitTsh: z
    .number("must be a number")
    .int("must be whole shillings")
    .min(0, "can't be below zero")
    .max(2_147_483_647, "is too large"),
});

const invalid = (fields: Record<string, string>) =>
  new BadRequestException(apiError("VALIDATION_FAILED", "Check the highlighted fields.", fields));
const conflict = (message: string) => new ConflictException(apiError("CONFLICT", message));
const noHandover = () =>
  new NotFoundException(apiError("NOT_FOUND", "There is no such handover waiting."));
const noCost = () => new NotFoundException(apiError("NOT_FOUND", "There is no such cost waiting."));

const businessOf = (staff: Principal): string => {
  if (staff.businessId === null) {
    throw new NotFoundException(apiError("NOT_FOUND", "Cash is a business's own."));
  }
  return staff.businessId;
};
const reaches = (staff: Principal, venueId: string | null) =>
  staff.venueIds === null || (venueId !== null && staff.venueIds.includes(venueId));
const firstName = (name: string) => name.split(" ")[0] ?? name;
/**
 * Whether the reader may count cash in another's place: only for someone they outrank, all of whose
 * venues are theirs, as removing them asks (TeamService), since they hold the cash afterwards.
 */
const mayStandIn = (staff: Principal, role: MembershipRole, venueIds: string[]) =>
  outranks(staff.role, role) && reachesAll(staff, venueIds);
const NOTHING: Held = { heldTsh: 0, handedOutTsh: 0, waitingCostsTsh: 0 };
/** Who cash can be handed to: whoever keeps a venue's or the business's money. */
const RECEIVERS = ["owner", "business_manager", "venue_manager"] as const;
const NAME = { select: { user: { select: { name: true } } } } as const;

/**
 * Cash in people's hands (business-books.md; business-money.md §3). Cash stays with whoever took it
 * until it is handed over, counted by whoever receives it, or paid into an account; a small cost is paid
 * from it with its receipt, and above the business's limit waits for approval first. A short count stays
 * the giver's, until the owner recovers it or writes it off. Every figure is worked out from the records.
 */
@Injectable()
export class CashService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly issues: IssuesService,
    private readonly receipts: Receipts,
  ) {}

  async view(staff: Principal, now = new Date()): Promise<CashView> {
    const businessId = businessOf(staff);
    const holdsCash = allows(staff.role, "cash.hand_over");
    const seesPeople = allows(staff.role, "books.read");
    const [business, held, members, waitingHandovers] = await Promise.all([
      this.db.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { pettyLimitTsh: true },
      }),
      cashHeld(this.db, businessId),
      this.db.membership.findMany({
        where: { businessId },
        select: {
          id: true,
          role: true,
          status: true,
          user: { select: { name: true, state: true } },
          venues: { select: { venueId: true } },
        },
      }),
      this.db.cashHandover.findMany({
        where: { businessId, gotTsh: null },
        select: { id: true, fromId: true, toId: true, amountTsh: true, createdAt: true, to: NAME },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    // Only those counted short and not settled yet: a handover counted in full is done.
    const shorts = await this.db.cashHandover.findMany({
      where: { businessId, settled: null, gotTsh: { lt: this.db.cashHandover.fields.amountTsh } },
      select: { id: true, fromId: true, amountTsh: true, gotTsh: true },
    });
    const nameOf = (id: string) => members.find((m) => m.id === id)?.user.name ?? "";
    const holder = (id: string): CashHolder => {
      const h = held.get(id) ?? NOTHING;
      const out = waitingHandovers.find((x) => x.fromId === id) ?? null;
      const short = shorts.find((x) => x.fromId === id) ?? null;
      return {
        membershipId: id,
        name: nameOf(id),
        heldTsh: h.heldTsh,
        handedOutTsh: h.handedOutTsh,
        waitingCostsTsh: h.waitingCostsTsh,
        freeTsh: freeOf(h),
        state: out ? "handed_out" : short ? "short" : "holding",
        short: short
          ? { handoverId: short.id, shortTsh: short.amountTsh - (short.gotTsh ?? 0) }
          : null,
        handedTo: out?.to?.user.name ?? null,
        countFor:
          out !== null && out.toId !== null && mayCountFor(id, out.toId)
            ? { handoverId: out.id, amountTsh: out.amountTsh }
            : null,
      };
    };
    // A manager counts a handover in its receiver's place: never their own, given or received, and a
    // venue manager only for someone at their venues.
    const mayCountFor = (fromId: string, toId: string) => {
      const to = members.find((m) => m.id === toId);
      return (
        allows(staff.role, "cash.count") &&
        fromId !== staff.membershipId &&
        toId !== staff.membershipId &&
        to !== undefined &&
        mayStandIn(
          staff,
          to.role,
          to.venues.map((v) => v.venueId),
        )
      );
    };
    // A venue manager sees the people who work at their venues, and themselves.
    const inView = (m: (typeof members)[number]) =>
      staff.venueIds === null ||
      m.id === staff.membershipId ||
      m.venues.some((v) => staff.venueIds?.includes(v.venueId));
    // Who holds cash now; today's movements count everyone in view, whatever they hold now.
    const inViewIds = members.filter(inView).map((m) => m.id);
    const peopleIds = seesPeople ? inViewIds.filter((id) => held.has(id)) : null;
    const toCount: HandoverToCount[] = waitingHandovers
      .filter((h) => h.toId === staff.membershipId)
      .map((h) => ({
        id: h.id,
        fromId: h.fromId,
        from: nameOf(h.fromId),
        amountTsh: h.amountTsh,
        at: h.createdAt.toISOString(),
      }));
    const [toApprove, movements, targets, notices] = await Promise.all([
      allows(staff.role, "cash.approve") ? this.toApprove(staff, businessId) : null,
      seesPeople ? this.movements(businessId, members, inViewIds, staff.venueIds, now) : null,
      holdsCash ? this.targets(staff, businessId, members) : [],
      holdsCash ? this.notices(staff, businessId) : [],
    ]);
    return {
      me: holdsCash ? holder(staff.membershipId) : null,
      toCount,
      toApprove,
      notices,
      people: peopleIds === null ? null : peopleIds.map(holder),
      movements,
      pettyLimitTsh: business.pettyLimitTsh,
      targets,
      canSettle: allows(staff.role, "cash.settle"),
    };
  }

  /** Costs from cash waiting for approval at the reader's venues, never their own (another approves). */
  private async toApprove(staff: Principal, businessId: string): Promise<CostToApprove[]> {
    const rows = await this.db.expense.findMany({
      where: {
        businessId,
        paid: "cash",
        approvedAt: null,
        voidedAt: null,
        correctedBy: null,
        ...(staff.venueIds === null ? {} : { venueId: { in: staff.venueIds } }),
        ...(staff.role === "owner" ? {} : { heldById: { not: staff.membershipId } }),
      },
      select: {
        id: true,
        what: true,
        category: true,
        amountTsh: true,
        heldBy: NAME,
        venue: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((e) => ({
      id: e.id,
      from: e.heldBy?.user.name ?? "",
      what: e.what,
      category: e.category,
      amountTsh: e.amountTsh,
      venue: e.venue,
      receipt: receiptRoute(e.id),
    }));
  }

  /** Who the reader may hand cash to: whoever keeps money, and the business's accounts for a manager. */
  private async targets(
    staff: Principal,
    businessId: string,
    members: { id: string; role: string; status: string; user: { name: string; state: string } }[],
  ): Promise<HandoverTarget[]> {
    const people: HandoverTarget[] = members
      .filter(
        (m) =>
          m.id !== staff.membershipId &&
          m.status === "active" &&
          m.user.state === "active" &&
          (RECEIVERS as readonly string[]).includes(m.role),
      )
      .sort((a, b) => RECEIVERS.indexOf(a.role as never) - RECEIVERS.indexOf(b.role as never))
      .map((m) => ({ kind: "person", id: m.id, name: m.user.name }));
    if (!allows(staff.role, "money_account.choose")) return people;
    const accounts = await this.db.moneyAccount.findMany({
      where: { businessId },
      select: { id: true, name: true },
      orderBy: { createdAt: "asc" },
    });
    return [...people, ...accounts.map((a) => ({ kind: "account" as const, ...a }))];
  }

  /** How cash moved today, for the people in view: sales and refunds in cash, costs from cash, handovers. */
  private async movements(
    businessId: string,
    members: { id: string; user: { name: string } }[],
    peopleIds: string[],
    venueIds: string[] | null,
    now: Date,
  ): Promise<CashMovement[]> {
    const since = businessDayStart(businessDayOf(now));
    // A venue manager reads what happened at their venues: a person shared with another venue keeps
    // that venue's sales and costs to themselves. The cash itself, and its handovers, are the person's.
    const atVenues = venueIds === null ? {} : { venueId: { in: venueIds } };
    const nameOf = (id: string | null) => members.find((m) => m.id === id)?.user.name ?? "";
    // Read only where it is set: a movement without its moment is a broken query, never "now".
    const stamped = (at: Date | null) => {
      if (at === null) throw new Error("A cash movement was read without its time.");
      return at.toISOString();
    };
    const [sales, refunds, costs, handovers] = await Promise.all([
      this.db.payment.findMany({
        where: {
          recordedById: { in: peopleIds },
          ...atVenues,
          status: "paid",
          provider: { in: ["cash", "manual"] },
          paidAt: { gte: since },
        },
        select: {
          paidAt: true,
          recordedById: true,
          amountTsh: true,
          package: { select: { name: true } },
        },
      }),
      this.db.refund.findMany({
        where: {
          refundedById: { in: peopleIds },
          ...atVenues,
          method: "cash",
          createdAt: { gte: since },
        },
        select: {
          createdAt: true,
          refundedById: true,
          amountTsh: true,
          package: { select: { name: true } },
        },
      }),
      this.db.expense.findMany({
        where: {
          businessId,
          paid: "cash",
          heldById: { in: peopleIds },
          ...atVenues,
          approvedAt: { gte: since },
          voidedAt: null,
          // As it stands now: a corrected cost is its correction.
          correctedBy: null,
        },
        select: { approvedAt: true, heldById: true, what: true, amountTsh: true },
      }),
      this.db.cashHandover.findMany({
        where: {
          businessId,
          createdAt: { gte: since },
          OR: [{ fromId: { in: peopleIds } }, { toId: { in: peopleIds } }],
        },
        select: {
          createdAt: true,
          fromId: true,
          amountTsh: true,
          gotTsh: true,
          settled: true,
          settledAt: true,
          to: NAME,
          countedBy: NAME,
          account: { select: { name: true } },
        },
      }),
    ]);
    const moves: CashMovement[] = [
      ...sales.map((p) => ({
        at: stamped(p.paidAt),
        who: nameOf(p.recordedById),
        kind: "sale" as const,
        what: `Sold ${p.package?.name ?? "a voucher"}`,
        amountTsh: Number(p.amountTsh),
      })),
      ...refunds.map((r) => ({
        at: r.createdAt.toISOString(),
        who: nameOf(r.refundedById),
        kind: "refund" as const,
        what: `Refunded ${r.package?.name ?? "a voucher"}`,
        amountTsh: -Number(r.amountTsh),
      })),
      ...costs.map((e) => ({
        at: stamped(e.approvedAt),
        who: nameOf(e.heldById),
        kind: "cost" as const,
        what: e.what,
        amountTsh: -e.amountTsh,
      })),
      ...handovers.flatMap((h): CashMovement[] => {
        const to = h.to?.user.name ?? "";
        const given: CashMovement = {
          at: h.createdAt.toISOString(),
          who: nameOf(h.fromId),
          kind: h.account ? "banked" : "handover",
          what: h.account
            ? `Paid into ${h.account.name}`
            : `Handed to ${to}${
                h.settled === "returned"
                  ? ""
                  : h.gotTsh === null
                    ? ", not counted yet"
                    : `${h.countedBy ? `, counted by ${h.countedBy.user.name} for them` : ""}${
                        h.gotTsh < h.amountTsh ? `, ${tsh(h.amountTsh - h.gotTsh)} short` : ""
                      }`
              }`,
          amountTsh: -h.amountTsh,
        };
        // Back with its giver: whoever it went to left before counting it.
        return h.settled === "returned" && h.settledAt !== null
          ? [
              given,
              {
                at: h.settledAt.toISOString(),
                who: nameOf(h.fromId),
                kind: "handover",
                what: `Back from ${to}, who left before counting it`,
                amountTsh: h.amountTsh,
              },
            ]
          : [given];
      }),
    ];
    return moves.sort((a, b) => b.at.localeCompare(a.at));
  }

  /** Hands cash the reader holds to a person, who counts it, or pays it into an account. */
  async handOver(staff: Principal, body: unknown): Promise<void> {
    const input = parseInput(handOverInput, body);
    const businessId = businessOf(staff);
    if ((input.toId === null) === (input.accountId === null)) {
      throw invalid({ toId: "choose who, or which account" });
    }
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const free = freeOf(await heldBy(tx, businessId, staff.membershipId));
      if (input.amountTsh > free) {
        throw invalid({ amountTsh: `is more than you hold: ${tsh(Math.max(0, free))}` });
      }
      let account: { id: string; name: string } | null = null;
      if (input.accountId !== null) {
        if (!allows(staff.role, "money_account.choose")) {
          throw invalid({ accountId: "hand it to a manager instead" });
        }
        account = await tx.moneyAccount.findFirst({
          where: { id: input.accountId, businessId },
          select: { id: true, name: true },
        });
        if (!account) throw invalid({ accountId: "isn't one of the business's accounts" });
      } else {
        const to = await tx.membership.findFirst({
          where: {
            id: input.toId ?? "",
            businessId,
            status: "active",
            role: { in: [...RECEIVERS] },
            // Never someone who has left or been deactivated: their cash went back as they went.
            user: { state: "active" },
          },
          select: { id: true },
        });
        if (!to || to.id === staff.membershipId) {
          throw invalid({ toId: "choose the owner or a manager" });
        }
      }
      const now = new Date();
      const handover = await tx.cashHandover.create({
        data: {
          businessId,
          fromId: staff.membershipId,
          toId: input.toId,
          accountId: account?.id ?? null,
          amountTsh: input.amountTsh,
          on: new Date(`${businessDayOf(now)}T00:00:00Z`),
          // Paid into an account, it is counted as it is recorded.
          ...(account ? { gotTsh: input.amountTsh, countedAt: now } : {}),
        },
      });
      if (input.toId !== null) {
        await this.issues.open(
          {
            scope: "business",
            businessId,
            kind: "cash_to_count",
            key: `handover:${handover.id}`,
            venueId: null,
            routerId: null,
            holderId: input.toId,
            cause: null,
          },
          tx,
        );
      }
      await this.audit.record(
        staff,
        {
          action: "cash.hand_over",
          businessId,
          venueId: null,
          target: { type: "cash_handover", id: handover.id },
          change: {
            before: {},
            after: { amountTsh: input.amountTsh, ...(account ? { account: account.name } : {}) },
          },
        },
        tx,
      );
    });
  }

  /** The receiver confirms what they counted; less than was handed leaves the rest with the giver. */
  async count(staff: Principal, id: string, body: unknown): Promise<void> {
    await this.counted(staff, id, body, false);
  }

  /**
   * A manager counts a handover in its receiver's place (the receiver is away), and holds it
   * since; never their own, given or received. A venue manager, for someone at their venues.
   */
  async countFor(staff: Principal, id: string, body: unknown): Promise<void> {
    await this.counted(staff, id, body, true);
  }

  private async counted(
    staff: Principal,
    id: string,
    body: unknown,
    inPlace: boolean,
  ): Promise<void> {
    const input = parseInput(countInput, body);
    const businessId = businessOf(staff);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const h = await tx.cashHandover.findFirst({
        where: inPlace
          ? {
              id,
              businessId,
              gotTsh: null,
              fromId: { not: staff.membershipId },
              toId: { not: staff.membershipId },
            }
          : { id, businessId, toId: staff.membershipId, gotTsh: null },
        select: {
          id: true,
          amountTsh: true,
          from: NAME,
          to: {
            select: { role: true, user: NAME.select.user, venues: { select: { venueId: true } } },
          },
        },
      });
      if (!h || h.to === null) throw noHandover();
      if (
        inPlace &&
        !mayStandIn(
          staff,
          h.to.role,
          h.to.venues.map((v) => v.venueId),
        )
      ) {
        throw noHandover();
      }
      if (input.gotTsh > h.amountTsh) {
        throw invalid({
          gotTsh: `${firstName(h.from.user.name)} handed over ${tsh(h.amountTsh)}: count again`,
        });
      }
      await tx.cashHandover.update({
        where: { id: h.id },
        data: {
          gotTsh: input.gotTsh,
          countedAt: new Date(),
          countedById: inPlace ? staff.membershipId : null,
        },
      });
      const workspace = { scope: "business" as const, businessId };
      await this.issues.resolve(workspace, `handover:${h.id}`, { reason: "counted" }, tx);
      if (input.gotTsh < h.amountTsh) {
        await this.issues.open(
          {
            ...workspace,
            kind: "cash_short",
            key: `short:${h.id}`,
            venueId: null,
            routerId: null,
            holderId: null,
            cause: null,
          },
          tx,
        );
      }
      await this.audit.record(
        staff,
        {
          action: "cash.count",
          businessId,
          venueId: null,
          target: { type: "cash_handover", id: h.id },
          change: {
            before: { amountTsh: h.amountTsh },
            after: {
              gotTsh: input.gotTsh,
              ...(inPlace ? { countedFor: h.to?.user.name ?? "" } : {}),
            },
          },
        },
        tx,
      );
    });
  }

  /**
   * The owner settles a short handover: recovered, the short stays the giver's cash to bring; written
   * off, it is a General cost paid from the giver's cash.
   */
  async settle(staff: Principal, id: string, body: unknown): Promise<void> {
    const input = parseInput(settleInput, body);
    const businessId = businessOf(staff);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const h = await tx.cashHandover.findFirst({
        where: { id, businessId, settled: null, gotTsh: { not: null } },
        select: { id: true, fromId: true, amountTsh: true, gotTsh: true, from: NAME },
      });
      const shortTsh = h ? h.amountTsh - (h.gotTsh ?? h.amountTsh) : 0;
      if (!h || shortTsh <= 0) throw noHandover();
      const now = new Date();
      const day = new Date(`${businessDayOf(now)}T00:00:00Z`);
      const writeOff =
        input.how === "write_off"
          ? await tx.expense.create({
              data: {
                businessId,
                venueId: null,
                what: `Cash short in ${h.from.user.name}'s handover, written off`,
                category: "general",
                amountTsh: shortTsh,
                on: day,
                bookedOn: day,
                paid: "cash",
                heldById: h.fromId,
                approvedAt: now,
                approvedById: staff.membershipId,
                recordedById: staff.membershipId,
              },
            })
          : null;
      await tx.cashHandover.update({
        where: { id: h.id },
        data: {
          settled: input.how === "recover" ? "recover" : "written_off",
          settledAt: now,
          settledById: staff.membershipId,
          writeOffId: writeOff?.id ?? null,
        },
      });
      await this.issues.resolve(
        { scope: "business", businessId },
        `short:${h.id}`,
        { reason: input.how === "recover" ? "recovering" : "written_off" },
        tx,
      );
      await this.audit.record(
        staff,
        {
          action: "cash.settle",
          businessId,
          venueId: null,
          target: { type: "cash_handover", id: h.id },
          change: { before: { shortTsh }, after: { settled: input.how } },
        },
        tx,
      );
    });
  }

  /** Stores the photo of a receipt the reader took, for the cost they are about to pay. */
  async saveReceipt(staff: Principal, upload: Uint8Array): Promise<ReceiptUpload> {
    const businessId = businessOf(staff);
    return { receiptKey: await this.receipts.save(businessId, staff.membershipId, upload) };
  }

  /** Pays a small cost from the cash the reader holds, with its receipt; above the limit it waits. */
  async payCost(staff: Principal, body: unknown): Promise<{ waiting: boolean }> {
    const input = parseInput(costInput, body);
    const businessId = businessOf(staff);
    if (!reaches(staff, input.venueId)) throw invalid({ venueId: "isn't one of your venues" });
    if (!(await this.receipts.isTheirs(businessId, staff.membershipId, input.receiptKey))) {
      throw invalid({ receiptKey: "add a photo of the receipt" });
    }
    return this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      // One photo, one cost: a correction carries it on, nothing else names it again.
      if (
        await tx.expense.findFirst({
          where: { receiptKey: input.receiptKey },
          select: { id: true },
        })
      ) {
        throw invalid({ receiptKey: "is already on another cost: take a photo of this one" });
      }
      const venue = await tx.venue.findFirst({
        where: { id: input.venueId, businessId },
        select: { id: true },
      });
      if (!venue) throw invalid({ venueId: "isn't one of your venues" });
      const free = freeOf(await heldBy(tx, businessId, staff.membershipId));
      if (input.amountTsh > free) {
        throw invalid({
          amountTsh: `is more than you hold: ${tsh(Math.max(0, free))}. Pay it some other way`,
        });
      }
      const { pettyLimitTsh } = await tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { pettyLimitTsh: true },
      });
      const waiting = input.amountTsh > pettyLimitTsh;
      const now = new Date();
      const day = new Date(`${businessDayOf(now)}T00:00:00Z`);
      const cost = await tx.expense.create({
        data: {
          businessId,
          venueId: input.venueId,
          what: input.what,
          category: input.category,
          amountTsh: input.amountTsh,
          on: day,
          bookedOn: day,
          paid: "cash",
          heldById: staff.membershipId,
          receiptKey: input.receiptKey,
          recordedById: staff.membershipId,
          ...(waiting ? {} : { approvedAt: now }),
        },
      });
      if (waiting) {
        await this.issues.open(
          {
            scope: "business",
            businessId,
            kind: "cost_to_approve",
            key: `approve:${cost.id}`,
            venueId: input.venueId,
            routerId: null,
            holderId: staff.membershipId,
            cause: null,
          },
          tx,
        );
      }
      await this.audit.record(
        staff,
        {
          action: "expense.cash",
          businessId,
          venueId: input.venueId,
          target: { type: "expense", id: cost.id },
          change: {
            before: {},
            after: {
              what: input.what,
              category: input.category,
              amountTsh: input.amountTsh,
              waiting,
            },
          },
        },
        tx,
      );
      return { waiting };
    });
  }

  /** Approves a cost waiting at the reader's venues; it leaves its payer's cash now. */
  async approve(staff: Principal, id: string): Promise<void> {
    const businessId = businessOf(staff);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const cost = await tx.expense.findFirst({
        where: {
          id,
          businessId,
          paid: "cash",
          approvedAt: null,
          voidedAt: null,
          correctedBy: null,
        },
        select: {
          id: true,
          venueId: true,
          heldById: true,
          amountTsh: true,
          what: true,
          bookedOn: true,
        },
      });
      if (!cost || !reaches(staff, cost.venueId) || cost.heldById === null) throw noCost();
      if (cost.heldById === staff.membershipId && staff.role !== "owner") {
        throw conflict("Someone else approves a cost from your own cash.");
      }
      // What they hold may have gone down since (a cash refund): it must still cover the cost.
      // Its own amount is kept back already, so what is free for it is the rest plus itself.
      const free = freeOf(await heldBy(tx, businessId, cost.heldById)) + cost.amountTsh;
      if (cost.amountTsh > free) {
        throw conflict(`They hold ${tsh(Math.max(0, free))} for it now: not enough.`);
      }
      // It counts once approved: if its month was closed meanwhile, in the open month, recorded late.
      const now = new Date();
      const booked = bookOn(
        await closedMonths(tx, businessId),
        dateOf(cost.bookedOn),
        businessDayOf(now),
      );
      await tx.expense.update({
        where: { id: cost.id },
        data: {
          approvedAt: now,
          approvedById: staff.membershipId,
          bookedOn: new Date(`${booked}T00:00:00Z`),
        },
      });
      await this.issues.resolve(
        { scope: "business", businessId },
        `approve:${cost.id}`,
        { reason: "approved" },
        tx,
      );
      await this.audit.record(
        staff,
        {
          action: "expense.approve",
          businessId,
          venueId: cost.venueId,
          target: { type: "expense", id: cost.id },
          // The owner approving a cost from their own cash is said, in the log and on the books.
          change: {
            before: {},
            after: {
              what: cost.what,
              amountTsh: cost.amountTsh,
              ...(cost.heldById === staff.membershipId
                ? { approved: "self-approved by the owner" }
                : {}),
            },
          },
        },
        tx,
      );
    });
  }

  /**
   * Declines a cost waiting at the reader's venues, with why: it never enters the books, its payer's cash
   * is free again, and they see why (`notices`). Whoever may approve it may decline it.
   */
  async decline(staff: Principal, id: string, body: unknown): Promise<void> {
    const { reason } = parseInput(declineInput, body);
    const businessId = businessOf(staff);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const cost = await tx.expense.findFirst({
        where: {
          id,
          businessId,
          paid: "cash",
          approvedAt: null,
          voidedAt: null,
          correctedBy: null,
        },
        select: { id: true, venueId: true, heldById: true, amountTsh: true, what: true },
      });
      if (!cost || !reaches(staff, cost.venueId) || cost.heldById === null) throw noCost();
      if (cost.heldById === staff.membershipId && staff.role !== "owner") {
        throw conflict("Someone else decides on a cost from your own cash.");
      }
      await tx.expense.update({
        where: { id: cost.id },
        data: { voidedAt: new Date(), voidedById: staff.membershipId, voidReason: reason },
      });
      await this.issues.resolve(
        { scope: "business", businessId },
        `approve:${cost.id}`,
        { reason: "declined" },
        tx,
      );
      await this.audit.record(
        staff,
        {
          action: "expense.decline",
          businessId,
          venueId: cost.venueId,
          target: { type: "expense", id: cost.id },
          change: { before: {}, after: { what: cost.what, amountTsh: cost.amountTsh, reason } },
        },
        tx,
      );
    });
  }

  /** What the reader was told about their cash and hasn't dismissed: a cost declined, a handover back. */
  private async notices(staff: Principal, businessId: string): Promise<CashNotice[]> {
    const [declined, returned] = await Promise.all([
      this.db.expense.findMany({
        where: {
          businessId,
          heldById: staff.membershipId,
          paid: "cash",
          approvedAt: null,
          voidedAt: { not: null },
          declineSeenAt: null,
          correctedBy: null,
        },
        select: {
          id: true,
          what: true,
          amountTsh: true,
          voidedAt: true,
          voidReason: true,
          voidedBy: NAME,
        },
      }),
      this.db.cashHandover.findMany({
        where: { businessId, fromId: staff.membershipId, settled: "returned", returnSeenAt: null },
        select: { id: true, amountTsh: true, settledAt: true, to: NAME },
      }),
    ]);
    return [
      // A void's time and reason, and a settlement's time, are set together (the tables' checks).
      ...declined.flatMap((e): CashNotice[] =>
        e.voidedAt === null || e.voidReason === null
          ? []
          : [
              {
                kind: "declined",
                id: e.id,
                amountTsh: e.amountTsh,
                what: e.what,
                // Null once whoever declined it has left and their membership is gone.
                who: e.voidedBy?.user.name ?? null,
                reason: e.voidReason,
                at: e.voidedAt.toISOString(),
              },
            ],
      ),
      ...returned.flatMap((h): CashNotice[] =>
        h.settledAt === null
          ? []
          : [
              {
                kind: "returned",
                id: h.id,
                amountTsh: h.amountTsh,
                who: h.to?.user.name ?? null,
                at: h.settledAt.toISOString(),
              },
            ],
      ),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }

  /** The reader dismisses one of their notices. */
  async dismiss(staff: Principal, kind: string, id: string): Promise<void> {
    const k = parseInput(noticeKind, kind);
    const businessId = businessOf(staff);
    const now = new Date();
    const { count } =
      k === "declined"
        ? await this.db.expense.updateMany({
            where: {
              id,
              businessId,
              heldById: staff.membershipId,
              approvedAt: null,
              voidedAt: { not: null },
              declineSeenAt: null,
            },
            data: { declineSeenAt: now },
          })
        : await this.db.cashHandover.updateMany({
            where: {
              id,
              businessId,
              fromId: staff.membershipId,
              settled: "returned",
              returnSeenAt: null,
            },
            data: { returnSeenAt: now },
          });
    if (count === 0) {
      throw new NotFoundException(apiError("NOT_FOUND", "There is no such notice."));
    }
  }

  /**
   * A cost's receipt photo: for whoever keeps the books at its venue, whoever approves there, and the
   * person whose cash paid it. Null when there is none to show.
   */
  async receipt(staff: Principal, id: string): Promise<Uint8Array> {
    const businessId = businessOf(staff);
    const cost = await this.db.expense.findFirst({
      where: { id, businessId, receiptKey: { not: null } },
      select: { venueId: true, heldById: true, receiptKey: true },
    });
    const sees =
      cost !== null &&
      (cost.heldById === staff.membershipId ||
        ((allows(staff.role, "expense.read") || allows(staff.role, "cash.approve")) &&
          reaches(staff, cost.venueId)));
    const bytes = sees && cost.receiptKey ? await this.receipts.read(cost.receiptKey) : null;
    if (bytes === null) {
      throw new NotFoundException(apiError("NOT_FOUND", "There is no such receipt."));
    }
    return bytes;
  }

  /** The owner sets the most a cost from cash may be without approval (Settings › General). */
  async setLimit(staff: Principal, body: unknown): Promise<void> {
    const input = parseInput(limitInput, body);
    const businessId = businessOf(staff);
    await this.db.$transaction(async (tx) => {
      const before = await tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { pettyLimitTsh: true },
      });
      await tx.business.update({
        where: { id: businessId },
        data: { pettyLimitTsh: input.pettyLimitTsh },
      });
      await this.audit.record(
        staff,
        {
          action: "cash.limit",
          businessId,
          venueId: null,
          target: { type: "business", id: businessId },
          change: {
            before: { pettyLimitTsh: before.pettyLimitTsh },
            after: { pettyLimitTsh: input.pettyLimitTsh },
          },
        },
        tx,
      );
    });
  }
}
