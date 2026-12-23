import {
  type IssueAction,
  type IssueBill,
  type IssueCash,
  type IssueCount,
  type IssueDetail,
  type IssueEventData,
  type IssueList,
  type IssueMoved,
  type IssuePerson,
  type IssueRecord,
  type IssueStatement,
  type MembershipRole,
  ROUTER_CONDITIONS,
  type RouterCondition,
  type UnnamedPayment,
} from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { type Action, allows } from "../../core/access/policy.js";
import type { Principal } from "../../core/access/principal.js";
import { outranks } from "../../core/access/rank.js";
import { sellingStopped } from "../../core/access/service-pause.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { oneLine } from "../../core/http/validation.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import type { IssueKind } from "../../generated/prisma/enums.js";

const DAY_MS = 86_400_000;

export const PLATFORM_WORKSPACE = { scope: "platform", businessId: null } as const;

/**
 * Who sees each kind of issue, and whether people work it (claim, hand on, take over, note). A bill
 * is its business's owner's alone, and paying it is what closes it (ADR-0011, 3); selling paused by
 * it is its managers' to know, the owner having the bill, and operators find out from Sell.
 */
/**
 * What an issue's holder is: the one working it, the one it is for (only they see it), or the one it is
 * about (everyone in reach but them sees it).
 */
type HolderIs = "worker" | "for" | "about";
const KINDS: Record<IssueKind, { seenBy: Action | null; worked: boolean; holder: HolderIs }> = {
  router_offline: { seenBy: "issue.network.read", worked: true, holder: "worker" },
  // Opened only in the platform's workspace, so HashiNet's team alone sees it.
  router_setup: { seenBy: "issue.network.read", worked: true, holder: "worker" },
  venue_package: { seenBy: "issue.network.read", worked: true, holder: "worker" },
  venue_setup: { seenBy: "issue.network.read", worked: true, holder: "worker" },
  bill_due: { seenBy: "issue.bill.read", worked: false, holder: "worker" },
  selling_paused: { seenBy: "issue.selling.read", worked: false, holder: "worker" },
  // Paying the bill, or voiding it, is what closes it.
  supplier_bill_due: { seenBy: "issue.books.read", worked: false, holder: "worker" },
  // Cash handed to someone is theirs alone to count: its holder is the person it was handed to.
  cash_to_count: { seenBy: "cash.count", worked: false, holder: "for" },
  // Settling the short, or approving the cost, is what closes them.
  cash_short: { seenBy: "cash.settle", worked: false, holder: "worker" },
  // Its holder is whoever paid the cost: it is for those who may approve it, never them (the owner aside).
  cost_to_approve: { seenBy: "cash.approve", worked: false, holder: "about" },
  // Recording its cause is what closes it.
  statement_difference: { seenBy: "money_account.check", worked: false, holder: "worker" },
  // Naming the account is what closes it.
  payment_account: { seenBy: "bill.claim", worked: false, holder: "worker" },
};
const holderIs = (is: HolderIs) =>
  (Object.keys(KINDS) as IssueKind[]).filter((k) => KINDS[k].holder === is);
/** Kinds only their holder sees. */
const PERSONAL = holderIs("for");
/** Kinds whose holder is who they are about, not who works them. */
const ABOUT = holderIs("about");
/** The kinds a role doesn't see, by the policy's own actions. */
const hiddenFrom = (role: MembershipRole) =>
  (Object.keys(KINDS) as IssueKind[]).filter((k) => {
    const action = KINDS[k].seenBy;
    return action !== null && !allows(role, action);
  });
type Workspace = { scope: "platform" | "business"; businessId: string | null };

/** The kinds an issue can be handed to a platform operator in: a venue's package is for the
 * admin and managers only (ADR-0013, 2). */
const PLATFORM_KINDS_FOR_OPERATORS: IssueKind[] = ["router_offline", "router_setup", "venue_setup"];

type Db = Prisma.TransactionClient;
/** What each issue's row is about, read once for a page of them. */
type Facts = {
  bills: Map<string, IssueBill>;
  cash: Map<string, IssueCash>;
  statements: Map<string, IssueStatement>;
  payments: Map<string, UnnamedPayment>;
};

export const handInput = z.object({ to: z.uuid(), note: oneLine(500).nullable().default(null) });
export const takeOverInput = z.object({ reason: oneLine(500).min(1, "is required") });
export const noteInput = z.object({ note: oneLine(500).min(1, "is required") });
export const listQuery = z.object({
  status: z.enum(["open", "resolved", "all"]).default("open"),
  /** One business's issues, as its page lists them. */
  businessId: z.uuid().nullable().default(null),
});

const notFound = () => new NotFoundException(apiError("NOT_FOUND", "No such issue."));
const heldByOther = () =>
  new ForbiddenException(
    apiError("FORBIDDEN", "Someone else is responsible for this issue. Take it over to act."),
  );

const include = {
  business: {
    select: { id: true, name: true, access: true, accessHeld: true, accessPausesOn: true },
  },
  venue: {
    select: {
      id: true,
      name: true,
      business: { select: { id: true, name: true } },
      // A setup stalls by its date (ADR-0011, 11).
      onboarding: { select: { setupDate: true } },
      routers: { select: { lastSeenAt: true, status: true } },
    },
  },
  router: { select: { id: true, name: true } },
  holder: { include: { user: { select: { name: true } } } },
  events: { orderBy: { at: "desc" }, take: 1, select: { at: true } },
} as const satisfies Prisma.IssueInclude;

type Row = Prisma.IssueGetPayload<{ include: typeof include }>;

/** Who may hold an issue for a move: nobody, the reader, or a named holder. */
type Holder = { is: "nobody" } | { is: "reader" } | { is: "nobody_or_reader" } | { is: string };

/** An event on an issue's log: who did what, to whom, with what note or facts. */
interface Event {
  action: IssueAction;
  actorId: string | null;
  toId: string | null;
  note: string | null;
  data: IssueEventData | null;
}

/**
 * Issues (redesign-admin, Issues; ADR-0011, 11): everything that needs someone, kept per workspace.
 * Someone claims an issue (or acting first does), releases it or hands it on; only someone above
 * the holder takes it over, with a reason. Every step is on its log. Router issues come and go with
 * the router's state; the others are opened and resolved by the journeys they belong to.
 */
@Injectable()
export class IssuesService {
  constructor(private readonly db: PrismaService) {}

  async list(staff: Principal, query: z.infer<typeof listQuery>): Promise<IssueList> {
    const { status, businessId } = query;
    // A platform issue belongs to a business through its venue.
    const where: Prisma.IssueWhereInput = {
      AND: [
        this.inReach(staff),
        businessId ? { OR: [{ businessId }, { venue: { businessId } }] } : {},
      ],
    };
    const [rows, count] = await Promise.all([
      this.db.issue.findMany({
        where: { ...where, ...(status === "all" ? {} : { status }) },
        include,
        orderBy: [{ status: "asc" }, { openedAt: "desc" }],
        take: 200,
      }),
      this.count(staff),
    ]);
    const facts = await this.factsOf(rows);
    return {
      issues: rows.map((row) => this.record(staff, row, facts)),
      kinds: (Object.keys(KINDS) as IssueKind[]).filter((k) => !hiddenFrom(staff.role).includes(k)),
      openCount: count.openCount,
    };
  }

  /** The open issues in the reader's reach, for the menu. */
  async count(staff: Principal): Promise<IssueCount> {
    return {
      openCount: await this.db.issue.count({ where: { ...this.inReach(staff), status: "open" } }),
    };
  }

  async detail(staff: Principal, id: string): Promise<IssueDetail> {
    const row = await this.row(staff, id);
    const open = row.status === "open";
    const schedules =
      open && row.kind === "venue_package" && (staff.role === "admin" || staff.role === "manager");
    const [events, people, goesTo, owner] = await Promise.all([
      this.db.issueEvent.findMany({
        where: { issueId: id },
        include: {
          actor: { include: { user: { select: { name: true } } } },
          to: { include: { user: { select: { name: true } } } },
        },
        orderBy: [{ at: "asc" }, { id: "asc" }],
      }),
      open ? this.workspacePeople(staff, row.kind, row.venueId) : [],
      schedules ? this.workspacePeople(staff, "venue_setup", row.venueId) : [],
      staff.scope === "platform" && row.venueId
        ? this.db.membership.findFirst({
            where: {
              role: "owner",
              status: "active",
              business: { venues: { some: { id: row.venueId } } },
            },
            select: { user: { select: { name: true, email: true, phone: true } } },
          })
        : null,
    ]);
    return {
      issue: this.record(staff, row, await this.factsOf([row])),
      events: events.map((e) => ({
        at: e.at.toISOString(),
        actor: e.actor ? person(e.actor) : null,
        action: e.action as IssueAction,
        to: e.to ? person(e.to) : null,
        note: e.note,
        data: (e.data ?? null) as IssueEventData | null,
      })),
      handTo: people.filter((p) => p.membershipId !== staff.membershipId),
      goesTo,
      contact: owner ? owner.user : null,
    };
  }

  async claim(staff: Principal, id: string): Promise<IssueDetail> {
    const row = await this.openRow(staff, id);
    if (row.holderId !== staff.membershipId) {
      await this.move(id, { is: "nobody" }, staff.membershipId, [event(staff, "claimed")]);
    }
    return this.detail(staff, id);
  }

  /** Gives the issue back; an operator no longer sees it then. */
  async release(staff: Principal, id: string): Promise<IssueMoved> {
    await this.openRow(staff, id);
    await this.move(id, { is: "reader" }, null, [event(staff, "released")], staff.membershipId);
    return { visible: this.keepsSight(staff) };
  }

  /** The holder, or anyone while nobody holds it, hands it to someone else in the workspace. */
  async hand(staff: Principal, id: string, input: z.infer<typeof handInput>): Promise<IssueMoved> {
    const row = await this.openRow(staff, id);
    const people = await this.workspacePeople(staff, row.kind, row.venueId);
    if (input.to === staff.membershipId || !people.some((p) => p.membershipId === input.to)) {
      throw new BadRequestException(
        apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
          to: "must be someone else who can work on it",
        }),
      );
    }
    await this.move(
      id,
      { is: "nobody_or_reader" },
      input.to,
      [{ ...event(staff, "handed"), note: input.note, toId: input.to }],
      staff.membershipId,
    );
    return { visible: this.keepsSight(staff) };
  }

  /** Someone above the holder takes it over, with a reason the holder sees. */
  async takeOver(
    staff: Principal,
    id: string,
    input: z.infer<typeof takeOverInput>,
  ): Promise<IssueDetail> {
    const row = await this.openRow(staff, id);
    if (!row.holder || row.holderId === staff.membershipId) {
      throw new ConflictException(apiError("CONFLICT", "Nobody else holds this issue."));
    }
    if (!outranks(staff.role, row.holder.role)) {
      throw new ForbiddenException(
        apiError("FORBIDDEN", "Only someone above them takes an issue over."),
      );
    }
    await this.move(id, { is: row.holder.id }, staff.membershipId, [
      { ...event(staff, "taken_over"), note: input.reason },
    ]);
    return this.detail(staff, id);
  }

  /** A note on its log. Acting first claims an issue nobody holds. */
  async note(staff: Principal, id: string, input: z.infer<typeof noteInput>): Promise<IssueDetail> {
    const row = await this.openRow(staff, id);
    const noted = { ...event(staff, "noted"), note: input.note };
    await this.move(
      id,
      { is: "nobody_or_reader" },
      staff.membershipId,
      row.holderId === null ? [event(staff, "claimed"), noted] : [noted],
      staff.membershipId,
    );
    return this.detail(staff, id);
  }

  /**
   * Gives back every issue a removed person holds, so the rest of their team can pick them up;
   * the log says who removed them.
   */
  async releaseAllHeldBy(holderId: string, by: Principal, db: Db): Promise<void> {
    await this.releaseHeld({ holderId }, by, db);
  }

  /** Releases what any of a person's roles holds: they left HashiNet or were deactivated. */
  async releaseAllHeldByPerson(userId: string, by: Principal, db: Db): Promise<void> {
    await this.releaseHeld({ holder: { userId } }, by, db);
  }

  private async releaseHeld(holder: Prisma.IssueWhereInput, by: Principal, db: Db): Promise<void> {
    // A personal issue stays with its person (nobody else may count cash handed to them), and one about a
    // person keeps naming them.
    const where = {
      ...holder,
      status: "open",
      kind: { notIn: [...PERSONAL, ...ABOUT] },
    } satisfies Prisma.IssueWhereInput;
    // Cleared on the same facts it was found by, in one statement: an issue claimed or resolved meanwhile
    // keeps its new holder, and only what was released gets an event.
    const held = await db.issue.updateManyAndReturn({
      where,
      data: { holderId: null },
      select: { id: true },
    });
    if (held.length === 0) return;
    await db.issueEvent.createMany({
      data: held.map((i) => ({
        issueId: i.id,
        ...event(by, "released"),
        data: { reason: "holder_removed" },
      })),
    });
  }

  /** Opens an issue unless one is open for its key in the workspace; idempotent. */
  open(input: IssueOpening, db: Db = this.db): Promise<void> {
    return openIssue(db, input);
  }

  /**
   * Keeps an issue that follows a state in step with it: opens it, updates its cause and venue, or resolves
   * it with `why` when `wanted` is null. `open` is the open issue for its key, read by the caller
   * (once for many businesses, as the billing runs do).
   */
  async keep(
    workspace: Workspace,
    key: string,
    open: { id: string; cause: string | null; venueId: string | null } | null,
    wanted: Omit<IssueOpening, keyof Workspace | "key"> | null,
    why: IssueEventData,
  ): Promise<void> {
    if (wanted === null) {
      if (open) await this.resolve(workspace, key, why);
      return;
    }
    if (!open) await this.open({ ...workspace, key, ...wanted });
    else if (open.cause !== wanted.cause || open.venueId !== wanted.venueId) {
      await this.db.issue.update({
        where: { id: open.id },
        data: { cause: wanted.cause, venueId: wanted.venueId },
      });
    }
  }

  /** Resolves the open issue for a key in a workspace, if there is one, with why it ended. */
  async resolve(
    workspace: Workspace,
    key: string,
    why: IssueEventData,
    db: Db = this.db,
  ): Promise<void> {
    const found = await db.issue.findFirst({
      where: { scope: workspace.scope, businessId: workspace.businessId, key, status: "open" },
      select: { id: true },
    });
    if (!found) return;
    await db.issue.update({
      where: { id: found.id },
      data: {
        status: "resolved",
        resolvedAt: new Date(),
        events: { create: { action: "resolved", data: why } },
      },
    });
  }

  /**
   * A step of the journey an open platform issue belongs to, on its log. The holder takes steps;
   * taking one claims an issue nobody holds. `anyone` lets the step through whoever holds it, as
   * recording a payment is (ADR-0013, 2).
   */
  async step(
    staff: Principal,
    key: string,
    data: IssueEventData,
    options: { anyone: boolean },
    db: Db,
  ): Promise<void> {
    const issue = await db.issue.findFirst({
      where: { ...PLATFORM_WORKSPACE, key, status: "open" },
      select: { id: true, holderId: true },
    });
    if (!issue) throw new ConflictException(apiError("CONFLICT", "This step is done already."));
    const done = { ...event(staff, "step"), data };
    if (options.anyone) {
      await db.issueEvent.create({ data: { issueId: issue.id, ...done } });
      return;
    }
    await this.move(
      issue.id,
      { is: "nobody_or_reader" },
      staff.membershipId,
      issue.holderId === null ? [event(staff, "claimed"), done] : [done],
      staff.membershipId,
      db,
    );
  }

  /**
   * Whether an operator holds an open issue at a venue: their pass to install a router there
   * (ADR-0013, 2). The admin and managers reach every venue; nobody else installs.
   */
  async handedAt(staff: Principal, venueId: string): Promise<boolean> {
    if (staff.scope !== "platform") return false;
    if (staff.role !== "operator") return true;
    const held = await this.db.issue.findFirst({
      where: { ...PLATFORM_WORKSPACE, venueId, status: "open", holderId: staff.membershipId },
      select: { id: true },
    });
    return held !== null;
  }

  /** The reader's workspace: the platform's issues, or their business's within their venues. */
  private inReach(staff: Principal): Prisma.IssueWhereInput {
    if (staff.scope === "platform") {
      // Operators are the technicians who go to venues: they see an issue once it is handed to
      // them, as a pass to go ahead with it.
      return this.keepsSight(staff)
        ? PLATFORM_WORKSPACE
        : { ...PLATFORM_WORKSPACE, holderId: staff.membershipId };
    }
    return {
      scope: "business",
      businessId: staff.businessId ?? "",
      AND: [
        staff.venueIds === null
          ? {}
          : { OR: [{ venueId: null }, { venueId: { in: staff.venueIds } }] },
        { OR: [{ kind: { notIn: PERSONAL } }, { holderId: staff.membershipId }] },
        // The owner approves their own costs; nobody else sees a cost of theirs waiting to be approved.
        staff.role === "owner"
          ? {}
          : { NOT: { kind: { in: ABOUT }, holderId: staff.membershipId } },
      ],
      kind: { notIn: hiddenFrom(staff.role) },
    };
  }

  /** Whether the reader sees issues nobody hands them: everyone but a platform operator. */
  private keepsSight(staff: Principal): boolean {
    return !(staff.scope === "platform" && staff.role === "operator");
  }

  private async row(staff: Principal, id: string): Promise<Row> {
    const row = await this.db.issue.findFirst({ where: { id, ...this.inReach(staff) }, include });
    if (!row) throw notFound();
    return row;
  }

  private async openRow(staff: Principal, id: string): Promise<Row> {
    const row = await this.row(staff, id);
    if (row.status !== "open") {
      throw new ConflictException(apiError("CONFLICT", "This issue is resolved."));
    }
    if (!KINDS[row.kind].worked) {
      throw new ConflictException(
        apiError("CONFLICT", "This closes once HashiNet records the payment."),
      );
    }
    return row;
  }

  /**
   * Moves an open issue to `to` and logs it, only while it is still held as `from` expects: one
   * conditional write, so two people claiming at once never both get it.
   */
  private async move(
    id: string,
    from: Holder,
    to: string | null,
    events: Event[],
    reader: string | null = null,
    db: Db | null = null,
  ): Promise<void> {
    const holder: Prisma.IssueWhereInput =
      from.is === "nobody"
        ? { holderId: null }
        : from.is === "reader"
          ? { holderId: reader }
          : from.is === "nobody_or_reader"
            ? { OR: [{ holderId: null }, { holderId: reader }] }
            : { holderId: from.is };
    const write = async (tx: Db) => {
      const { count } = await tx.issue.updateMany({
        where: { id, status: "open", ...holder },
        data: { holderId: to },
      });
      if (count === 0) throw heldByOther();
      await tx.issueEvent.createMany({
        data: events.map((e) => ({ issueId: id, ...e, data: e.data ?? Prisma.DbNull })),
      });
    };
    if (db) await write(db);
    else await this.db.$transaction(write);
  }

  /** Who in the reader's workspace can work on an issue of this kind at this venue. */
  private async workspacePeople(
    staff: Principal,
    kind: IssueKind,
    venueId: string | null,
  ): Promise<IssuePerson[]> {
    const roles: MembershipRole[] =
      staff.scope === "platform"
        ? PLATFORM_KINDS_FOR_OPERATORS.includes(kind)
          ? ["admin", "manager", "operator"]
          : ["admin", "manager"]
        : ["owner", "business_manager", "venue_manager"];
    const rows = await this.db.membership.findMany({
      where: {
        status: "active",
        scope: staff.scope,
        businessId: staff.scope === "platform" ? null : staff.businessId,
        role: { in: roles },
        // A venue manager works only on their venues' issues.
        ...(staff.scope === "business" && venueId
          ? {
              OR: [
                { role: { in: ["owner", "business_manager"] } },
                { venues: { some: { venueId } } },
              ],
            }
          : {}),
      },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(person);
  }

  /**
   * Held with nothing done for a day; a scheduled setup instead waits for its date, and stalls
   * only once the date has passed and its router hasn't reached HashiNet (ADR-0011, 11).
   */
  private stalled(row: Row, lastActivity: Date): boolean {
    if (row.holderId === null) return false;
    const setupDate = row.venue?.onboarding?.setupDate ?? null;
    if (row.kind === "venue_setup" && setupDate) {
      const reached = (row.venue?.routers ?? []).some(
        (r) => r.lastSeenAt !== null || r.status === "online",
      );
      return !reached && setupDate.toISOString().slice(0, 10) < businessDayOf(new Date());
    }
    return Date.now() - lastActivity.getTime() > DAY_MS;
  }

  /**
   * What each supplier bill issue is about (`bill:<first row of its chain>`): the bill as it stands, its
   * newest correction, and what is left on it.
   */
  private async factsOf(rows: Row[]): Promise<Facts> {
    const [bills, cash, statements, payments] = await Promise.all([
      this.billsOf(rows),
      this.cashOf(rows),
      this.statementsOf(rows),
      this.paymentsOf(rows),
    ]);
    return { bills, cash, statements, payments };
  }

  /** A payment to HashiNet with no account named, by its payment (`payment:<billPaymentId>`). */
  private async paymentsOf(rows: Row[]): Promise<Map<string, UnnamedPayment>> {
    const ids = rows
      .filter((r) => r.kind === "payment_account")
      .map((r) => r.key.slice("payment:".length));
    if (ids.length === 0) return new Map();
    const payments = await this.db.billPayment.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        amountTsh: true,
        receivedOn: true,
        allocations: { select: { invoice: { select: { number: true } } } },
      },
    });
    return new Map(
      payments.map((p) => [
        `payment:${p.id}`,
        {
          paymentId: p.id,
          invoices: p.allocations.map((a) => a.invoice.number),
          amountTsh: p.amountTsh,
          receivedOn: dateOf(p.receivedOn),
        },
      ]),
    );
  }

  /** A statement difference's account and figures, by its check (`statement:<checkId>`). */
  private async statementsOf(rows: Row[]): Promise<Map<string, IssueStatement>> {
    const ids = rows
      .filter((r) => r.kind === "statement_difference")
      .map((r) => r.key.slice("statement:".length));
    if (ids.length === 0) return new Map();
    const checks = await this.db.statementCheck.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        statementOn: true,
        statementTsh: true,
        booksTsh: true,
        account: { select: { id: true, name: true } },
      },
    });
    return new Map(
      checks.map((c) => [
        `statement:${c.id}`,
        {
          accountId: c.account.id,
          account: c.account.name,
          statementOn: dateOf(c.statementOn),
          statementTsh: c.statementTsh,
          booksTsh: c.booksTsh,
        },
      ]),
    );
  }

  /**
   * What each cash issue is about: a handover (`handover:<id>`, `short:<id>`) or a cost from someone's
   * cash (`approve:<expense id>`), as it stands.
   */
  private async cashOf(rows: Row[]): Promise<Map<string, IssueCash>> {
    const ids = (kinds: IssueKind[], prefix: string) =>
      rows.filter((r) => kinds.includes(r.kind)).map((r) => r.key.slice(prefix.length));
    const handoverIds = [...ids(["cash_to_count"], "handover:"), ...ids(["cash_short"], "short:")];
    const costIds = ids(["cost_to_approve"], "approve:");
    if (handoverIds.length === 0 && costIds.length === 0) return new Map();
    const name = { select: { user: { select: { name: true } } } } as const;
    const [handovers, costs] = await Promise.all([
      this.db.cashHandover.findMany({
        where: { id: { in: handoverIds } },
        select: { id: true, amountTsh: true, gotTsh: true, from: name, to: name },
      }),
      this.db.expense.findMany({
        where: { id: { in: costIds } },
        select: { id: true, what: true, amountTsh: true, heldBy: name },
      }),
    ]);
    const out = new Map<string, IssueCash>();
    for (const h of handovers) {
      const fact = {
        from: h.from.user.name,
        to: h.to?.user.name ?? null,
        amountTsh: h.amountTsh,
        gotTsh: h.gotTsh,
        what: null,
      };
      out.set(`handover:${h.id}`, fact);
      out.set(`short:${h.id}`, fact);
    }
    for (const e of costs) {
      out.set(`approve:${e.id}`, {
        from: e.heldBy?.user.name ?? "",
        to: null,
        amountTsh: e.amountTsh,
        gotTsh: null,
        what: e.what,
      });
    }
    return out;
  }

  private async billsOf(rows: Row[]): Promise<Map<string, IssueBill>> {
    const firsts = rows
      .filter((r) => r.kind === "supplier_bill_due")
      .map((r) => r.key.replace(/^bill:/, ""));
    if (firsts.length === 0) return new Map();
    const [bills, paid] = await Promise.all([
      this.db.expense.findMany({
        where: { OR: [{ id: { in: firsts } }, { firstId: { in: firsts } }], correctedBy: null },
        select: {
          id: true,
          firstId: true,
          what: true,
          owedTo: true,
          invoiceNo: true,
          amountTsh: true,
          dueOn: true,
          voidedAt: true,
        },
      }),
      this.db.expensePayment.groupBy({
        by: ["expenseId"],
        where: { expenseId: { in: firsts } },
        _sum: { amountTsh: true },
      }),
    ]);
    return new Map(
      bills.map((b) => {
        const first = b.firstId ?? b.id;
        const paidTsh = paid.find((p) => p.expenseId === first)?._sum.amountTsh ?? 0;
        return [
          `bill:${first}`,
          {
            what: b.what,
            owedTo: b.owedTo ?? "",
            invoiceNo: b.invoiceNo,
            leftTsh: Math.max(0, b.amountTsh - paidTsh),
            dueOn: b.dueOn ? dateOf(b.dueOn) : null,
            voided: b.voidedAt !== null,
          },
        ];
      }),
    );
  }

  private record(staff: Principal, row: Row, facts: Facts): IssueRecord {
    const lastActivity = row.events[0]?.at ?? row.openedAt;
    const open = row.status === "open";
    const about = KINDS[row.kind].holder === "about";
    const mine = !about && row.holderId === staff.membershipId;
    const held = open && KINDS[row.kind].worked;
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      // A platform issue names the business through its venue.
      business: row.business
        ? { id: row.business.id, name: row.business.name }
        : (row.venue?.business ?? null),
      venue: row.venue ? { id: row.venue.id, name: row.venue.name } : null,
      router: row.router,
      cause: ROUTER_CONDITIONS.find((c) => c === row.cause) ?? null,
      overdue:
        (row.kind === "bill_due" || row.kind === "supplier_bill_due") && row.cause === "overdue",
      bill: row.kind === "supplier_bill_due" ? (facts.bills.get(row.key) ?? null) : null,
      cash: facts.cash.get(row.key) ?? null,
      statement: facts.statements.get(row.key) ?? null,
      payment: facts.payments.get(row.key) ?? null,
      access:
        (row.kind === "bill_due" || row.kind === "selling_paused") && row.business
          ? {
              state: row.business.access,
              selling: !sellingStopped(row.business.access),
              held: row.business.accessHeld,
              pausesOn: row.business.accessPausesOn ? dateOf(row.business.accessPausesOn) : null,
            }
          : null,
      holder: row.holder && !about ? person(row.holder) : null,
      mine,
      canClaim: held && row.holderId === null,
      canTakeOver: held && row.holder !== null && !mine && outranks(staff.role, row.holder.role),
      canRelease: held && mine,
      canNote: held && (mine || row.holderId === null),
      stalled: open && this.stalled(row, lastActivity),
      openedAt: row.openedAt.toISOString(),
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
    };
  }
}

export type IssueOpening = Workspace & {
  kind: IssueKind;
  key: string;
  venueId: string | null;
  routerId: string | null;
  holderId: string | null;
  /** What took a router issue's router down, or a bill's "due" or "overdue"; null for other kinds. */
  cause: RouterCondition | "due" | "overdue" | null;
};

/** Opens an issue unless one is open for its key in the workspace; idempotent. */
export async function openIssue(db: Db | PrismaClient, input: IssueOpening): Promise<void> {
  const where = { scope: input.scope, businessId: input.businessId, key: input.key };
  if (await db.issue.findFirst({ where: { ...where, status: "open" }, select: { id: true } })) {
    return;
  }
  try {
    await db.issue.create({
      data: {
        ...where,
        kind: input.kind,
        cause: input.cause,
        venueId: input.venueId,
        routerId: input.routerId,
        holderId: input.holderId,
        // Opened for its holder, unless the holder is only who it is about.
        events: {
          create: {
            action: "opened",
            toId: KINDS[input.kind].holder === "about" ? null : input.holderId,
          },
        },
      },
    });
  } catch (err) {
    // Opened at the same moment elsewhere (`issues_open_key`): it is open, which is the point.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }
}

function event(staff: Principal, action: IssueAction): Event {
  return { action, actorId: staff.membershipId, toId: null, note: null, data: null };
}

function person(m: { id: string; role: MembershipRole; user: { name: string } }): IssuePerson {
  return { membershipId: m.id, name: m.user.name, role: m.role };
}
