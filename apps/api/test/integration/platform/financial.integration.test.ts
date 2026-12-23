import { describe, expect, test } from "bun:test";
import type { BillingOverview, PlatformFinancialView } from "@hashinet/types";
import { businessDayOf } from "../../../src/core/time/business-day.js";
import { estimateFees } from "../../../src/platform/billing/month-fees.js";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, sellingVenue, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

const thisMonth = () => businessDayOf(new Date()).slice(0, 7);
const lastMonth = () => {
  const [y, m] = thisMonth().split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
const day = (month: string, d: number) =>
  new Date(`${month}-${String(d).padStart(2, "0")}T00:00:00Z`);

async function staff(role: "admin" | "manager" | "operator"): Promise<Client> {
  const email = `${role}@example.com`;
  await platformMember(t.db, { email, name: `Asha ${role}`, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

/**
 * Last month as HashiNet recorded it: the business's fees (40,000), invoiced on this month's first and
 * 10,000 credited since; an onboarding (250,000) paid in full; an extra site (10,000) left unpaid and
 * one voided; hosting (210,000). This month: texts (64,000), nothing invoiced yet.
 */
async function setUp() {
  const businessId = await testBusinessId(t.db);
  const m = lastMonth();
  const now = thisMonth();
  const invoice = (
    number: string,
    kind: "monthly_fees" | "onboarding" | "site_slot",
    totalTsh: number,
    issuedAt: Date,
    voidedAt: Date | null = null,
  ) =>
    t.db.invoice.create({
      data: {
        number,
        businessId,
        kind,
        period: kind === "monthly_fees" ? day(m, 1) : null,
        issuedAt,
        dueOn: day(m, 28),
        totalTsh,
        voidedAt,
        voidReason: voidedAt === null ? null : "Issued in error",
        lines: { create: [{ position: 0, label: "Home", amountTsh: totalTsh }] },
      },
    });
  const fees = await invoice("INV-T-0001", "monthly_fees", 40_000, day(now, 1));
  const onboarding = await invoice("INV-T-0002", "onboarding", 250_000, day(m, 3));
  await invoice("INV-T-0003", "site_slot", 10_000, day(m, 5));
  await invoice("INV-T-0004", "site_slot", 10_000, day(m, 6), day(m, 7));
  await t.db.invoiceRun.create({ data: { period: day(m, 1), completedAt: day(now, 1) } });
  await t.db.creditNote.create({
    data: {
      number: "CN-T-0001",
      businessId,
      invoiceId: fees.id,
      amountTsh: 10_000,
      reason: "A weekend without selling",
      issuedAt: new Date(),
    },
  });
  await t.db.billPayment.create({
    data: {
      businessId,
      amountTsh: 250_000,
      receivedOn: day(m, 10),
      method: "mobile_money",
      allocations: { create: { invoiceId: onboarding.id, amountTsh: 250_000 } },
    },
  });
  await t.db.platformCost.createMany({
    data: [
      { occurredOn: day(m, 28), kind: "hosting", what: "Server", amountTsh: 210_000 },
      { occurredOn: day(now, 1), kind: "sms", what: "Texts", amountTsh: 64_000 },
    ],
  });
  return { businessId };
}

describe("HashiNet's own books", () => {
  test("a month is what was billed, less credit notes and costs, each in the month it is dated", async () => {
    const { businessId } = await setUp();
    const admin = await staff("admin");
    const res = await admin.request("GET", "/api/platform/financial");
    expect(res.status).toBe(200);
    const v = res.body as PlatformFinancialView;
    // It opens on the month before this one, the last whole month.
    expect(v.month).toBe(lastMonth());
    expect(v.current).toBe(thisMonth());
    const p = v.figures;
    // A void invoice was never billed; the onboarding and the unpaid extra site count when issued.
    expect(p.billed).toEqual([
      { kind: "monthly_fees", amountTsh: 40_000 },
      { kind: "onboarding", amountTsh: 250_000 },
      { kind: "site_slot", amountTsh: 10_000 },
    ]);
    // The credit note was issued this month: it counts in this month, never back in the fees' month.
    expect(p.creditsTsh).toBe(0);
    expect(p.netTsh).toBe(300_000);
    // Only the kinds this month or the month before it has: no texts were bought last month.
    expect(p.costs).toEqual([{ kind: "hosting", amountTsh: 210_000 }]);
    expect(p.costsTsh).toBe(210_000);
    expect(p.costCount).toBe(1);
    expect(p.profitTsh).toBe(90_000);
    expect(p.feeToDate).toBe(false);
    // The first month billed has none before it to compare.
    expect(v.before === null).toBe(v.months.at(-1) === lastMonth());

    const q = (
      (await admin.request("GET", `/api/platform/financial?month=${thisMonth()}`))
        .body as PlatformFinancialView
    ).figures;
    expect(q.creditsTsh).toBe(10_000);
    expect(q.costsTsh).toBe(64_000);
    // This month's fees are its fee to date: none for a business with no venue serving.
    expect(q.feeToDate).toBe(true);
    expect(q.profitTsh).toBe(-74_000);
    expect(v.byMonth.slice(-2)).toEqual([
      { month: lastMonth(), profitTsh: 90_000 },
      { month: thisMonth(), profitTsh: -74_000 },
    ]);

    // What is owed now: the fees less their credit, and the unpaid extra site, both past their date.
    expect(v.owedNowTsh).toBe(40_000);
    expect(v.overdueNowTsh).toBe(40_000);
    expect(v.overdue.map((o) => [o.kind, o.amountTsh])).toEqual(
      expect.arrayContaining([
        ["monthly_fees", 30_000],
        ["site_slot", 10_000],
      ]),
    );
    expect(v.businesses).toEqual([
      expect.objectContaining({
        businessId,
        netTsh: 300_000,
        paidTsh: 250_000,
        owedTsh: 40_000,
        overdueTsh: 40_000,
      }),
    ]);
    expect(v.cashFlow.month).toEqual({
      receivedTsh: 250_000,
      costsTsh: 210_000,
      changeTsh: 40_000,
    });

    // It agrees with Billing: Due now is what is owed; this month's Billed carries the unpaid extra site
    // from last month, and says so.
    const billing = (await admin.request("GET", "/api/billing/overview")).body as BillingOverview;
    expect(billing.totals.owedNowTsh).toBe(v.owedNowTsh);
    // Overdue now is from any month, so last month's fees count in this month's Billing too.
    expect(billing.totals.overdueNowTsh).toBe(v.overdueNowTsh);
    expect(billing.totals.carriedTsh).toBe(10_000);
    const last = (
      await admin.request("GET", `/api/billing/overview?from=${lastMonth()}&to=${lastMonth()}`)
    ).body as BillingOverview;
    expect(last.totals.carriedTsh).toBe(0);
  });

  test("the month in progress counts a business's fee to date once: estimated, or as invoiced", async () => {
    const businessId = await testBusinessId(t.db);
    const venue = await t.db.venue.create({
      data: { businessId, name: "Lodge", region: "Mwanza", area: "Kirumba" },
    });
    await sellingVenue(t.db, venue.id);
    await t.db.payment.create({
      data: {
        provider: "cash",
        status: "paid",
        paidAt: new Date(),
        amountTsh: 200_000,
        venueId: venue.id,
      },
    });
    const admin = await staff("admin");
    const fees = async () =>
      (
        (await admin.request("GET", `/api/platform/financial?month=${thisMonth()}`))
          .body as PlatformFinancialView
      ).figures.billed.find((b) => b.kind === "monthly_fees")?.amountTsh ?? 0;
    // Its sales so far are priced as the run would price them.
    const estimate = [
      ...(await estimateFees(t.db, businessId, `${thisMonth()}-01`, new Date())).values(),
    ].reduce((s, n) => s + n, 0);
    expect(estimate).toBeGreaterThan(0);
    expect(await fees()).toBe(estimate);
    // Once its fees for the month are invoiced, the invoice counts and the estimate doesn't.
    await t.db.invoice.create({
      data: {
        number: "INV-T-0101",
        businessId,
        kind: "monthly_fees",
        period: day(thisMonth(), 1),
        issuedAt: new Date(),
        dueOn: day(thisMonth(), 28),
        totalTsh: 7_777,
        lines: { create: [{ position: 0, label: "Lodge", amountTsh: 7_777 }] },
      },
    });
    expect(await fees()).toBe(7_777);
  });

  test("a charge or credit issued late on a month's last night in UTC counts in Dar es Salaam's month", async () => {
    const businessId = await testBusinessId(t.db);
    // 22:00 UTC on last month's last day is 01:00 on this month's first in Dar es Salaam.
    const lateNight = new Date(day(thisMonth(), 1).getTime() - 2 * 3_600_000);
    const charge = await t.db.invoice.create({
      data: {
        number: "INV-T-0201",
        businessId,
        kind: "site_slot",
        issuedAt: lateNight,
        dueOn: day(thisMonth(), 8),
        totalTsh: 10_000,
        lines: { create: [{ position: 0, label: "Extra site", amountTsh: 10_000 }] },
      },
    });
    await t.db.creditNote.create({
      data: {
        number: "CN-T-0201",
        businessId,
        invoiceId: charge.id,
        amountTsh: 2_000,
        reason: "Opened late",
        issuedAt: lateNight,
      },
    });
    const admin = await staff("admin");
    const of = async (m: string) =>
      (
        (await admin.request("GET", `/api/platform/financial?month=${m}`))
          .body as PlatformFinancialView
      ).figures;
    const now = await of(thisMonth());
    expect(now.billed.find((b) => b.kind === "site_slot")?.amountTsh).toBe(10_000);
    expect(now.creditsTsh).toBe(2_000);
    const before = await of(lastMonth());
    expect(before.billed.find((b) => b.kind === "site_slot")?.amountTsh ?? 0).toBe(0);
    expect(before.creditsTsh).toBe(0);
  });

  test("a month outside the books is refused", async () => {
    const admin = await staff("admin");
    expect((await admin.request("GET", "/api/platform/financial?month=2020-01")).status).toBe(400);
    expect((await admin.request("GET", "/api/platform/financial?month=soon")).status).toBe(400);
  });

  test("its managers read it; its operators and every business's members don't", async () => {
    const manager = await staff("manager");
    expect((await manager.request("GET", "/api/platform/financial")).status).toBe(200);
    const operator = await staff("operator");
    expect((await operator.request("GET", "/api/platform/financial")).status).toBe(403);
    const businessId = await testBusinessId(t.db);
    await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId,
    });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "neema@example.com");
    expect((await owner.request("GET", "/api/platform/financial")).status).toBe(403);
  });
});
