import type {
  IssueDetail,
  IssueKind,
  IssueRecord,
  OnboardingLineKind,
  OnboardingPlan,
  OnboardingStage,
  RouterCondition,
} from "@hashinet/types";
import { CONDITION, type PillKind } from "@/components/ui/ui";
import { fullDay } from "./billing";
import { calendarDay, dayName, shortDate } from "./dates";
import { formatDuration } from "./duration";
import { tsh } from "./money";
import { ROLE_NAME } from "./nav";
import { firstName, Whose, whose } from "./words";

/** How each kind reads in a list's Kind column and filter. */
export const KIND_NAME: Record<IssueKind, string> = {
  router_offline: "Router",
  router_setup: "Setup failed",
  venue_package: "Package",
  venue_setup: "Setting up",
  bill_due: "Billing",
  supplier_bill_due: "Bill",
  selling_paused: "Selling",
  cash_to_count: "Cash",
  cash_short: "Cash",
  cost_to_approve: "Cash",
  statement_difference: "Statement",
  payment_account: "Bill",
};

/** The kinds nobody claims or hands on: whoever sees one is who it is for. */
export const FOR_READER: IssueKind[] = [
  "bill_due",
  "supplier_bill_due",
  "cash_to_count",
  "cash_short",
  "cost_to_approve",
  "statement_difference",
  "payment_account",
];

/** The plans as an owner and the team read them (ADR-0013, 2): each one goes a step further. */
export const PLAN: Record<OnboardingPlan, { name: string; text: string; needs: string }> = {
  connect: {
    name: "Connect",
    text: "The venue already has a MikroTik router on RouterOS 7. We set it up for HashiNet.",
    needs: "your own MikroTik router and an internet line",
  },
  install: {
    name: "Install",
    text: "We bring a MikroTik router for the venue, set it up and install it behind its internet router.",
    needs: "an internet line at the venue",
  },
  launch: {
    name: "Launch",
    text: "Install, plus a new internet line from a partner provider. The owner registers the line in the business's name on the day.",
    needs: "the owner there on the day, to register the line",
  },
};

export const LINE_NAME: Record<OnboardingLineKind, string> = {
  onboarding_fee: "Onboarding fee",
  mikrotik_router: "MikroTik router",
  isp_router: "ISP router",
  internet_line: "Internet line",
  other: "Other",
};

/** A router issue's title by its cause, open and resolved; any other cause reads as offline. */
const ROUTER_DOWN: Partial<Record<RouterCondition, [string, string, string]>> = {
  "no-internet": ["has", "had", "no internet"],
  "needs-attention": ["needs", "needed", "attention"],
};

/** An issue's title, open or resolved. */
export function issueTitle(i: IssueRecord): string {
  const open = i.status === "open";
  const venue = i.venue?.name ?? "A venue";
  switch (i.kind) {
    case "router_offline": {
      // Said as what took it down: "has no internet" reads truer than "offline" for a router that answers.
      const [now, then, what] = (i.cause && ROUTER_DOWN[i.cause]) || ["is", "was", "offline"];
      return `${i.router?.name ?? "A router"} ${open ? now : then} ${what}`;
    }
    case "router_setup":
      return `${i.router?.name ?? "A router"} ${open ? "needs" : "needed"} setting up again`;
    case "venue_package":
      return open ? `Confirm ${whose(venue, "package")}` : `${Whose(venue, "package")} was agreed`;
    case "venue_setup":
      return open ? `Set up ${whose(venue, "router")}` : `${venue} was set up`;
    case "bill_due":
      return !open
        ? "HashiNet's bill was paid"
        : pausedByBill(i)
          ? "Selling is paused"
          : `HashiNet's bill is ${i.overdue ? "overdue" : "due"}`;
    case "supplier_bill_due": {
      // As the prototype says it: "TSh 85,000 to TTCL is due 5 Nov".
      const b = i.bill;
      if (b === null) return open ? "A bill is due" : "A bill was paid";
      if (!open) return `The bill from ${b.owedTo} was ${b.voided ? "voided" : "paid"}`;
      return `${tsh(b.leftTsh)} to ${b.owedTo} ${billWhen(i.overdue, b.dueOn)}`;
    }
    case "selling_paused":
      return !open
        ? "Selling is back"
        : paused(i)
          ? "Selling is paused"
          : `Selling pauses on ${i.access?.pausesOn ? fullDay(i.access.pausesOn) : "its date"}`;
    // As the prototype's cash issues say them (`moneyIssues`).
    case "cash_to_count": {
      const c = i.cash;
      if (c === null) return open ? "Cash to count" : "Cash was counted";
      return open
        ? `${c.from} handed you ${tsh(c.amountTsh)}`
        : `${whose(c.from, "handover")} was counted`;
    }
    case "cash_short": {
      const c = i.cash;
      if (c === null) return open ? "A handover was short" : "A short handover was settled";
      const short = tsh(c.amountTsh - (c.gotTsh ?? c.amountTsh));
      return open
        ? `${short} short in ${whose(c.from, "handover")}`
        : `The ${short} short in ${whose(c.from, "handover")} was settled`;
    }
    case "cost_to_approve": {
      const c = i.cash;
      if (c === null) return open ? "A cost to approve" : "A cost was approved";
      return open
        ? `${c.from} asks to pay ${tsh(c.amountTsh)} from their cash`
        : `${whose(c.from, "cost")} was approved`;
    }
    case "payment_account": {
      const p = i.payment;
      const paid = p === null ? "a payment to HashiNet" : p.invoices.join(" and ");
      return open ? `Which account paid ${paid}?` : `The account that paid ${paid} was named`;
    }
    case "statement_difference": {
      const t = i.statement;
      if (t === null)
        return open ? "A statement difference" : "A statement difference was explained";
      const difference = tsh(t.statementTsh - t.booksTsh);
      return open
        ? `${difference} difference on ${t.account}`
        : `The ${difference} difference on ${t.account} was explained`;
    }
  }
}

/** What a cash or statement issue asks, under its title (prototype `moneyIssues`). */
export function cashText(i: IssueRecord): string | null {
  const t = i.statement;
  if (i.kind === "statement_difference" && t !== null) {
    return `Its statement to ${shortDate(calendarDay(t.statementOn))} says ${tsh(t.statementTsh)}; HashiNet had ${tsh(t.booksTsh)}. Record what caused it.`;
  }
  const p = i.payment;
  if (i.kind === "payment_account" && p !== null) {
    return `HashiNet's team recorded ${tsh(p.amountTsh)} paid on ${shortDate(calendarDay(p.receivedOn))}${p.reference ? ` (${p.reference})` : ""} with no "I've paid" from you. Name the account it left, so its balance is right.`;
  }
  const c = i.cash;
  if (c === null) return null;
  if (i.kind === "cash_to_count") return "Count it and confirm: until you do, it is still theirs.";
  if (i.kind === "cash_short") {
    return `${c.from} handed ${c.to ?? "someone"} ${tsh(c.amountTsh)}; ${firstName(c.to ?? "they")} counted ${tsh(c.gotTsh ?? 0)}. Recover it from ${firstName(c.from)}, or write it off as lost.`;
  }
  if (i.kind === "cost_to_approve") return `${c.what ?? "A cost"}, with the receipt.`;
  return null;
}

/** When a supplier's bill is owed: "is overdue", "is due 5 Nov". */
function billWhen(overdue: boolean, dueOn: string | null): string {
  if (overdue) return "is overdue";
  return dueOn ? `is due ${shortDate(calendarDay(dueOn))}` : "is due";
}

/** A manager's selling-paused issue, said plainly: why, and who pays (prototype `selling-paused`). */
export function sellingText(i: IssueRecord): string {
  const business = i.business?.name ?? "The business";
  if (paused(i) && i.access?.held) {
    return `HashiNet's team has paused selling at ${business}. The owner has been told. Vouchers already sold keep working.`;
  }
  return paused(i)
    ? `${business}'s bill to HashiNet is overdue, so nobody can sell until the owner pays it. Vouchers already sold keep working.`
    : `${business}'s bill to HashiNet is overdue. Selling pauses then unless the owner pays it.`;
}

/** Its business sells nothing now, as the API says (ADR-0014, 2). */
const paused = (i: IssueRecord) => i.access !== null && !i.access.selling;
/** Paused by its overdue bill, not by HashiNet's team. */
const pausedByBill = (i: IssueRecord) => paused(i) && !i.access?.held;

/** Where it is: the venue, and its business when that names something else. */
export function issueWhere(i: IssueRecord): string {
  const venue = i.venue?.name ?? "";
  const business = i.business && i.business.name !== venue ? i.business.name : "";
  return [venue, business].filter(Boolean).join(" · ");
}

export function issuePill(i: IssueRecord): [string, PillKind] {
  if (i.status === "resolved") return ["Resolved", "ok"];
  if (i.stalled) return ["Stalled", "bad"];
  if (i.kind === "bill_due" || i.kind === "supplier_bill_due")
    return i.overdue ? ["Overdue", "bad"] : ["Due", "wait"];
  if (i.kind === "selling_paused") return paused(i) ? ["Paused", "bad"] : ["Overdue", "wait"];
  if (i.kind === "cash_to_count") return ["To count", "wait"];
  if (i.kind === "cash_short") return ["Short", "bad"];
  if (i.kind === "cost_to_approve") return ["To approve", "wait"];
  if (i.kind === "statement_difference") return ["To explain", "bad"];
  if (i.kind === "payment_account") return ["To name", "wait"];
  if (i.kind === "router_setup") return ["Setup failed", "bad"];
  return i.kind === "router_offline" ? ["Offline", "bad"] : ["Waiting", "wait"];
}

type Event = IssueDetail["events"][number];

/** One line of an issue's history, from what the API recorded. */
export function eventText(e: Event): string {
  const d = e.data ?? {};
  const to = e.to?.name ?? "someone";
  switch (e.action) {
    case "opened":
      return e.to ? `Opened, for ${to}` : "Opened";
    case "claimed":
      return "Claimed it";
    case "released":
      return d.reason === "holder_removed" ? "Released it: they left the team" : "Released it";
    case "handed":
      return `Handed it to ${to}${e.note ? `: ${e.note}` : ""}`;
    case "taken_over":
      return `Took it over: ${e.note ?? ""}`;
    case "noted":
      return e.note ?? "";
    case "resolved":
      return (
        {
          serving: "The router serves again; the issue closed",
          scheduled: "Agreed and scheduled; its setup went to the team",
          first_guest: "The first guest got online; the issue closed",
          router_removed: "The router was removed; the issue closed",
          paid: "The bill was paid; the issue closed",
          void: "The bill was voided; the issue closed",
          counted: "The cash was counted; the issue closed",
          recovering: "To be recovered from whoever handed it; the issue closed",
          written_off: "Written off as lost; the issue closed",
          approved: "The cost was approved; the issue closed",
          explained: "Its cause was recorded; the issue closed",
        }[String(d.reason)] ?? "Resolved"
      );
    case "step":
      return stepText(d);
  }
}

function stepText(d: Record<string, string | number | boolean | null>): string {
  const plan = PLAN[d.plan as OnboardingPlan]?.name;
  switch (d.step) {
    case "preferred":
      return plan ? `Prefers ${plan}` : "Asked to talk to the team first";
    case "confirmed":
      return `Confirmed ${plan}: ${Number(d.totalTsh) > 0 ? tsh(Number(d.totalTsh)) : "nothing to charge"}`;
    case "paid":
      return `Paid in full: ${tsh(Number(d.amountTsh))}`;
    case "scheduled":
      return `Scheduled the setup for ${setupDay(String(d.date))}`;
    case "rescheduled":
      return `Moved the setup to ${setupDay(String(d.date))}`;
    case "time_given_back": {
      const each = String(d.minutes)
        .split(",")
        .map((m) => formatDuration(Number(m)));
      const list = each.length > 1 ? `${each.slice(0, -1).join(", ")} and ${each.at(-1)}` : each[0];
      return `Gave ${d.guests} ${d.guests === 1 ? "guest" : "guests"} their time back: ${list}`;
    }
    default:
      return "A step";
  }
}

/** Who did it: a person and their role, or HashiNet itself. */
export const actorOf = (e: Event) =>
  e.actor ? `${e.actor.name}, ${ROLE_NAME[e.actor.role].toLowerCase()}` : "HashiNet";

/** "Friday 20 November", from a business day (YYYY-MM-DD). */
export const setupDay = (date: string) => dayName(calendarDay(date));

/** How far a venue is on its way to serving guests, before its router serves. */
const STAGE: Record<Exclude<OnboardingStage, "done">, string> = {
  choose: "Choosing how its router comes",
  confirm: "Package to agree",
  pay: "Waiting for payment",
  schedule: "Setup to schedule",
  "add-router": "Router to add",
  "set-up": "Being set up",
  "first-guest": "Waiting for its first guest",
};

/** A venue's status in a list: its routers' condition once it serves, its stage until then. */
export function venueStatus(v: {
  stage: OnboardingStage;
  condition: RouterCondition;
}): [string, PillKind] {
  return v.stage === "done" ? CONDITION[v.condition] : [STAGE[v.stage], "wait"];
}
