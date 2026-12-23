import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/database/prisma.service.js";
import { addDays, businessDayOf, dateOf } from "../../core/time/business-day.js";
import { IssuesService } from "../../platform/issues/issues.service.js";

/** How many days ahead a bill falling due becomes an issue. */
const DUE_SOON_DAYS = 3;

/**
 * A supplier's bill due within 3 days or overdue is an issue for whoever keeps the whole business's books
 * (`supplier_bill_due`, one per bill); paying it in full or voiding it closes it. Nothing goes to the
 * supplier. Run every hour, and safe to run again: it keeps each bill's issue in step.
 */
@Injectable()
export class SupplierBillIssues {
  constructor(
    private readonly db: PrismaService,
    private readonly issues: IssuesService,
  ) {}

  async sync(now = new Date()): Promise<void> {
    const today = businessDayOf(now);
    const soon = new Date(`${addDays(today, DUE_SOON_DAYS)}T00:00:00Z`);
    const bills = await this.db.expense.findMany({
      where: { paid: "owed", voidedAt: null, correctedBy: null, dueOn: { lte: soon } },
      select: {
        id: true,
        firstId: true,
        businessId: true,
        venueId: true,
        amountTsh: true,
        dueOn: true,
      },
    });
    const firsts = bills.map((b) => b.firstId ?? b.id);
    const paid = await this.db.expensePayment.groupBy({
      by: ["expenseId"],
      where: { expenseId: { in: firsts } },
      _sum: { amountTsh: true },
    });
    const paidOn = new Map(paid.map((p) => [p.expenseId, p._sum.amountTsh ?? 0]));
    const wanted = new Map<
      string,
      { businessId: string; venueId: string | null; cause: "due" | "overdue" }
    >();
    for (const b of bills) {
      const first = b.firstId ?? b.id;
      if (b.amountTsh - (paidOn.get(first) ?? 0) <= 0 || b.dueOn === null) continue;
      wanted.set(`bill:${first}`, {
        businessId: b.businessId,
        venueId: b.venueId,
        cause: dateOf(b.dueOn) < today ? "overdue" : "due",
      });
    }
    const open = await this.db.issue.findMany({
      where: { kind: "supplier_bill_due", status: "open" },
      select: { id: true, key: true, businessId: true, cause: true },
    });
    for (const [key, bill] of wanted) {
      await this.issues.keep(
        { scope: "business", businessId: bill.businessId },
        key,
        open.find((i) => i.key === key && i.businessId === bill.businessId) ?? null,
        {
          kind: "supplier_bill_due",
          venueId: bill.venueId,
          routerId: null,
          holderId: null,
          cause: bill.cause,
        },
        { reason: "paid" },
      );
    }
    // A bill no longer owed (paid, voided, corrected away) closes its issue.
    for (const issue of open.filter((i) => !wanted.has(i.key))) {
      await this.issues.resolve({ scope: "business", businessId: issue.businessId }, issue.key, {
        reason: "paid",
      });
    }
  }
}
