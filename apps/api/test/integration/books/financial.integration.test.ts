import { describe, expect, test } from "bun:test";
import type { AuditList, ExpenseList, FinancialView, MoneyAccountList } from "@hashinet/types";
import { businessDayOf } from "../../../src/core/time/business-day.js";
import { businessFeeTerms } from "../../../src/platform/billing/billing-settings.js";
import { feeOnSales } from "../../../src/platform/billing/fee.js";
import { browser, type Client, enrollAuthenticatorFor, signIn, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, sellingVenue, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();
const today = () => businessDayOf(new Date());
const thisMonth = () => today().slice(0, 7);
/** The month before this one, YYYY-MM, and a day in it. */
const lastMonth = () => {
  const [y, m] = thisMonth().split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
const monthBefore = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
const dayIn = (month: string, d: number) => `${month}-${String(d).padStart(2, "0")}`;
const at = (day: string, hour = 12) =>
  new Date(`${day}T${String(hour - 3).padStart(2, "0")}:00:00Z`);

type Role = "owner" | "business_manager" | "accountant" | "venue_manager" | "venue_operator";
async function person(role: Role, email: string, venueIds: string[] = []): Promise<Client> {
  const name = (email.split("@")[0] ?? email).replace(/^./, (c) => c.toUpperCase());
  await businessMember(t.db, { email, name: `${name} Test`, role, venueIds });
  const c = browser(api);
  if (role === "venue_operator") await signIn(api, c, email);
  else await enrollAuthenticatorFor(api, c, email);
  return c;
}

/**
 * Neema's business with two venues and a bank account opened before last month, and last month's
 * records written as they happened: sales at each venue, a refund, costs in each group, a UPS (an
 * investment), and HashiNet's invoice for the month with a credit note.
 */
async function setUp() {
  const businessId = await testBusinessId(t.db);
  const owner = await person("owner", "neema@example.com");
  await owner.request("POST", "/api/money-accounts", {
    name: "CRDB current account",
    kind: "bank_account",
    provider: "CRDB Bank",
    number: "0150 3381 4420",
    holder: "NEEMA HOSPITALITY LTD",
    openingTsh: 500_000,
    openingOn: "2026-08-01",
  });
  const bank =
    ((await owner.request("GET", "/api/money-accounts")).body as MoneyAccountList).accounts.find(
      (a) => a.kind === "bank_account",
    )?.id ?? "";
  const venue = async (name: string) => {
    const v = await t.db.venue.create({
      data: { businessId, name, region: "Mwanza", area: "Kirumba" },
    });
    await sellingVenue(t.db, v.id);
    return v.id;
  };
  const lodge = await venue("Lodge");
  const cafe = await venue("Café");
  const pkg = await t.db.package.create({
    data: {
      businessId,
      name: "1 day",
      durationMinutes: 1440,
      downloadSpeedMbps: 10,
      priceTsh: 1500,
    },
  });
  const m = lastMonth();
  const sale = (venueId: string, amountTsh: number, day: number) =>
    t.db.payment.create({
      data: {
        provider: "cash",
        status: "paid",
        paidAt: at(dayIn(m, day)),
        amountTsh,
        venueId,
      },
    });
  await sale(lodge, 600_000, 3);
  await sale(cafe, 400_000, 4);
  const refunded = await sale(cafe, 20_000, 5);
  const voucher = await t.db.voucher.create({
    data: {
      venueId: cafe,
      packageId: pkg.id,
      code: "WIFI-REFUND",
      status: "unused",
      durationMinutes: 1440,
      priceTsh: 20_000,
    },
  });
  await t.db.refund.create({
    data: {
      voucherId: voucher.id,
      paymentId: refunded.id,
      venueId: cafe,
      packageId: pkg.id,
      amountTsh: 20_000,
      method: "cash",
      createdAt: at(dayIn(m, 6)),
    },
  });
  const cost = (
    what: string,
    category: string,
    amountTsh: number,
    venueId: string | null,
    day = 10,
  ) => {
    const on = new Date(`${dayIn(m, day)}T00:00:00Z`);
    return t.db.expense.create({
      data: {
        businessId,
        venueId,
        what,
        category: category as "internet",
        amountTsh,
        on,
        bookedOn: on,
        paid: "business",
        accountId: bank,
      },
    });
  };
  await cost("Fibre", "internet", 85_000, lodge);
  await cost("Fibre", "internet", 85_000, cafe);
  await cost("Allowance", "labour", 50_000, null);
  await cost("Loan interest", "loan_interest", 18_750, null);
  await cost("UPS", "buildings_equipment", 180_000, cafe);
  // HashiNet's invoice for the month, issued on this month's first, 10,000 credited of 40,000.
  const invoice = await t.db.invoice.create({
    data: {
      number: "INV-TEST-0100",
      businessId,
      kind: "monthly_fees",
      period: new Date(`${m}-01T00:00:00Z`),
      issuedAt: at(`${thisMonth()}-01`, 7),
      dueOn: new Date(`${thisMonth()}-07T00:00:00Z`),
      totalTsh: 40_000,
      lines: {
        create: [
          { position: 0, label: "Lodge", venueId: lodge, amountTsh: 24_000 },
          { position: 1, label: "Café", venueId: cafe, amountTsh: 16_000 },
        ],
      },
    },
  });
  await t.db.creditNote.create({
    data: {
      number: "CN-TEST-0100",
      businessId,
      invoiceId: invoice.id,
      amountTsh: 10_000,
      reason: "Router down three days",
      issuedAt: at(`${thisMonth()}-02`),
    },
  });
  // The monthly run priced last month and the one before: their fees are invoiced.
  await t.db.invoiceRun.createMany({
    data: [m, monthBefore(m)].map((x) => ({
      period: new Date(`${x}-01T00:00:00Z`),
      completedAt: new Date(),
    })),
    skipDuplicates: true,
  });
  return { businessId, owner, bank, lodge, cafe, month: m };
}

const financialOf = async (c: Client, month = lastMonth()) =>
  (await c.request("GET", `/api/books/financial?month=${month}`)).body as FinancialView;

describe("Reports › Financial", () => {
  test("a month's profit and loss: net sales, gross, operating and net profit, venue by venue", async () => {
    const { owner, lodge, cafe } = await setUp();
    const view = await financialOf(owner);
    expect(view.figures).toMatchObject({
      salesTsh: 1_020_000,
      refundsTsh: 20_000,
      netTsh: 1_000_000,
      // HashiNet's 40,000 less the 10,000 credited.
      directTsh: 30_000,
      grossTsh: 970_000,
      overheadsTsh: 220_000,
      operatingTsh: 750_000,
      financeTsh: 18_750,
      profitTsh: 731_250,
      feeToDate: false,
    });
    // The UPS is an investment, never a cost of the month.
    expect(view.figures.costs.map((c) => c.category)).not.toContain("buildings_equipment");
    // Venue by venue, each with its share of HashiNet's fees; the business-wide costs apart.
    const of = (id: string) => view.venues.find((v) => v.id === id);
    expect(of(lodge)).toMatchObject({ salesTsh: 600_000, costsTsh: 85_000 + 18_000 });
    expect(of(cafe)).toMatchObject({ salesTsh: 400_000, costsTsh: 85_000 + 12_000 });
    expect(view.sharedTsh).toBe(68_750);
    const venuesProfit = view.venues.reduce((s, v) => s + v.profitTsh, 0);
    expect(venuesProfit - (view.sharedTsh ?? 0)).toBe(view.figures.profitTsh);
    expect(view.cashFlow?.month.investedTsh).toBe(180_000);
    expect(view.owns?.equipmentTsh).toBe(180_000);

    // A venue manager reads their venue's: no business-wide costs, cash flow or months.
    const daudi = await person("venue_manager", "daudi@example.com", [lodge]);
    const theirs = await financialOf(daudi);
    expect(theirs.venues.map((v) => v.id)).toEqual([lodge]);
    expect(theirs.figures).toMatchObject({ netTsh: 600_000, directTsh: 18_000, financeTsh: 0 });
    expect(theirs.cashFlow).toBeNull();
    expect(theirs.owns).toBeNull();
    expect(theirs.closes).toBeNull();
    // An operator, and HashiNet's team, never read it.
    const musa = await person("venue_operator", "musa@example.com", [lodge]);
    expect((await musa.request("GET", "/api/books/financial")).status).toBe(403);
  });

  test("the month in progress carries HashiNet's fee to date, as the monthly run would price it", async () => {
    const { owner, businessId, lodge } = await setUp();
    await t.db.payment.create({
      data: {
        provider: "cash",
        status: "paid",
        paidAt: new Date(),
        amountTsh: 250_000,
        venueId: lodge,
      },
    });
    const view = await financialOf(owner, thisMonth());
    const business = await t.db.business.findUniqueOrThrow({ where: { id: businessId } });
    expect(view.figures.feeToDate).toBe(true);
    expect(view.figures.directTsh).toBe(feeOnSales(250_000, businessFeeTerms(business)));
  });

  test("one venue in view, and the statements for the bank", async () => {
    const { owner, lodge, month } = await setUp();
    const view = (await owner.request("GET", `/api/books/financial?month=${month}&venue=${lodge}`))
      .body as FinancialView;
    // One venue: its own sales and costs, nothing business-wide, no cash flow or owns and owes.
    expect(view.venues.map((v) => v.id)).toEqual([lodge]);
    expect(view.figures).toMatchObject({
      netTsh: 600_000,
      directTsh: 18_000,
      overheadsTsh: 85_000,
    });
    expect(view.sharedTsh).toBeNull();
    expect(view.cashFlow).toBeNull();
    expect(view.owns).toBeNull();
    // The months are still the owner's to close.
    expect(view.closes).not.toBeNull();
    const elsewhere = "01a274b5-0000-7000-8000-000000000000";
    expect((await owner.request("GET", `/api/books/financial?venue=${elsewhere}`)).status).toBe(
      400,
    );

    // The statements, for whoever keeps the whole business's books; never a venue manager.
    const pdf = await owner.request("GET", `/api/books/financial/statements?month=${month}`);
    expect(pdf.status).toBe(200);
    expect(String(pdf.body).startsWith("%PDF")).toBe(true);
    const daudi = await person("venue_manager", "daudi@example.com", [lodge]);
    expect(
      (await daudi.request("GET", `/api/books/financial/statements?month=${month}`)).status,
    ).toBe(403);
  });

  test("a close holds against a late credit note, a bill paid in it and a cost approved after it", async () => {
    const { owner, bank, lodge, month, businessId } = await setUp();
    const close = () => owner.request("POST", `/api/books/months/${month}/close`);
    // Not before the books begin, and not before its HashiNet fees are invoiced.
    expect((await owner.request("POST", "/api/books/months/2026-01/close")).status).toBe(409);
    const period = new Date(`${month}-01T00:00:00Z`);
    await t.db.invoiceRun.delete({ where: { period } });
    expect((await close()).status).toBe(409);
    await t.db.invoiceRun.create({ data: { period, completedAt: new Date() } });

    // Before the close: a bill owed in the month and paid in part in it, and the owner's cash cost
    // waiting for approval, from cash they took at the counter.
    const neema = await t.db.membership.findFirstOrThrow({
      where: { businessId, user: { email: "neema@example.com" } },
    });
    await t.db.payment.create({
      data: {
        provider: "cash",
        status: "paid",
        paidAt: at(dayIn(month, 24)),
        amountTsh: 20_000,
        venueId: lodge,
        recordedById: neema.id,
      },
    });
    await owner.request("POST", "/api/expenses", {
      venueId: lodge,
      on: dayIn(month, 21),
      category: "utilities",
      what: "Water",
      amountTsh: 30_000,
      paid: "owed",
      owedTo: "MWAUWASA",
      invoiceNo: "W-100",
      dueOn: dayIn(month, 28),
    });
    const water = await t.db.expense.findFirstOrThrow({ where: { what: "Water" } });
    const paidPart = await owner.request("POST", `/api/expenses/${water.id}/payments`, {
      amountTsh: 10_000,
      on: dayIn(month, 22),
      reference: "",
      accountId: bank,
    });
    expect(paidPart.status).toBe(204);
    const waiting = await t.db.expense.create({
      data: {
        businessId,
        venueId: lodge,
        what: "Padlock",
        category: "general",
        amountTsh: 3_000,
        on: new Date(`${dayIn(month, 25)}T00:00:00Z`),
        bookedOn: new Date(`${dayIn(month, 25)}T00:00:00Z`),
        paid: "cash",
        heldById: neema.id,
      },
    });
    const before = await financialOf(owner);
    expect((await close()).status).toBe(204);

    // HashiNet credits 4,000 of last month's invoice after the close: it counts this month.
    const invoice = await t.db.invoice.findFirstOrThrow({ where: { number: "INV-TEST-0100" } });
    await t.db.creditNote.create({
      data: {
        number: "CN-TEST-0101",
        businessId,
        invoiceId: invoice.id,
        amountTsh: 4_000,
        reason: "A day without service",
        issuedAt: new Date(),
      },
    });
    // The cash cost, approved after the close, counts today.
    expect((await owner.request("POST", `/api/cash/costs/${waiting.id}/approve`)).status).toBe(204);
    const approved = await t.db.expense.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(approved.bookedOn.toISOString().slice(0, 10)).toBe(today());

    const after = await financialOf(owner);
    expect(after.figures).toEqual(before.figures);
    expect(after.cashFlow?.month).toEqual(before.cashFlow?.month);
    const list = (await owner.request("GET", "/api/expenses")).body as ExpenseList;
    expect(list.lines.find((l) => l.id === invoice.id)?.amountTsh).toBe(30_000);
    expect(
      list.lines.find((l) => l.what === "Credit note CN-TEST-0101 on INV-TEST-0100"),
    ).toMatchObject({
      amountTsh: -4_000,
      bookedOn: today(),
      recordedLate: true,
      status: "credited",
    });
    const thisOne = (await financialOf(owner, thisMonth())).figures;
    expect(thisOne.costs.find((c) => c.category === "general")?.amountTsh).toBe(3_000);

    // The bill paid on in the closed month is corrected in the open one: November keeps it as booked,
    // December takes it back and books it as corrected.
    expect(list.lines.find((l) => l.id === water.id)?.fixable).toBe(true);
    expect(
      (
        await owner.request("POST", `/api/expenses/${water.id}/correct`, {
          venueId: lodge,
          category: "buildings_equipment",
          what: "Water tank",
          amountTsh: 30_000,
          reason: "It was a tank",
        })
      ).status,
    ).toBe(204);
    const corrected = await financialOf(owner);
    expect(corrected.figures).toEqual(before.figures);
    expect(corrected.cashFlow?.month).toEqual(before.cashFlow?.month);
    expect(corrected.venues).toEqual(before.venues);
    const late = (await owner.request("GET", `/api/expenses?month=${thisMonth()}`))
      .body as ExpenseList;
    expect(late.lines.find((l) => l.what === "Water, reversed (recorded late)")).toMatchObject({
      amountTsh: -30_000,
      category: "utilities",
      bookedOn: today(),
      fixable: false,
    });
    expect(late.lines.find((l) => l.what === "Water tank")).toMatchObject({
      amountTsh: 30_000,
      category: "buildings_equipment",
      bookedOn: today(),
      recordedLate: true,
      leftTsh: 20_000,
      fixable: true,
    });
    // It is owed once: only its current line has anything left, under Overdue and in Bills to pay.
    const owing = async (query: string) =>
      ((await owner.request("GET", `/api/expenses?${query}`)).body as ExpenseList).lines
        .filter((l) => l.what.startsWith("Water"))
        .map((l) => l.what);
    expect(await owing("status=overdue")).toEqual(["Water tank"]);
    // Its lines as booked before read "due" for the month they were due in, but none of them owes now.
    expect(await owing("status=due")).toEqual([]);
    expect(await owing("owed=true")).toEqual(["Water tank"]);
    // Paying the rest of it now is booked now.
    const tank = late.lines.find((l) => l.what === "Water tank")?.id ?? "";
    expect(
      (
        await owner.request("POST", `/api/expenses/${tank}/payments`, {
          amountTsh: 20_000,
          on: dayIn(month, 26),
          reference: "",
          accountId: bank,
        })
      ).status,
    ).toBe(204);
    expect((await financialOf(owner)).cashFlow?.month).toEqual(before.cashFlow?.month);
  });

  test("a fee invoice voided after its month closed is taken back in the open month", async () => {
    const { owner, month } = await setUp();
    const invoice = await t.db.invoice.findFirstOrThrow({ where: { number: "INV-TEST-0100" } });
    await t.db.creditNote.deleteMany({ where: { invoiceId: invoice.id } });
    expect((await owner.request("POST", `/api/books/months/${month}/close`)).status).toBe(204);
    const fees = async (m: string) =>
      (await financialOf(owner, m)).figures.costs.find((c) => c.category === "hashinet_fees")
        ?.amountTsh ?? 0;
    const before = await financialOf(owner, month);
    const openBefore = await financialOf(owner, thisMonth());
    const nowBefore = await fees(thisMonth());
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const admin = browser(api);
    await enrollAuthenticatorFor(api, admin, "admin@example.com");
    expect(
      (
        await admin.request("POST", `/api/billing/invoices/${invoice.id}/void`, {
          reason: "Wrong venue",
        })
      ).status,
    ).toBe(204);
    const after = await financialOf(owner, month);
    expect(after.figures).toEqual(before.figures);
    expect(after.cashFlow?.month).toEqual(before.cashFlow?.month);
    // Nothing was paid on it: the open month's cash flow doesn't move either.
    expect((await financialOf(owner, thisMonth())).cashFlow?.month).toEqual(
      openBefore.cashFlow?.month,
    );
    expect(await fees(thisMonth())).toBe(nowBefore - 40_000);
    const list = (await owner.request("GET", "/api/expenses")).body as ExpenseList;
    expect(list.lines.find((l) => l.id === invoice.id)).toMatchObject({
      amountTsh: 40_000,
      leftTsh: 0,
      status: "void",
    });
    expect(list.lines.find((l) => l.what === "INV-TEST-0100 voided")).toMatchObject({
      amountTsh: -40_000,
      status: "void",
      bookedOn: today(),
      recordedLate: true,
    });
  });

  test("a month before the first account opened is reported, never offered to close", async () => {
    const { owner, businessId, lodge } = await setUp();
    const neema = await t.db.membership.findFirstOrThrow({
      where: { businessId, user: { email: "neema@example.com" } },
    });
    // A sale in June; the account opened on 1 August.
    await t.db.payment.create({
      data: {
        provider: "cash",
        status: "paid",
        paidAt: at("2026-06-15"),
        amountTsh: 5_000,
        venueId: lodge,
        recordedById: neema.id,
      },
    });
    const view = await financialOf(owner);
    expect(view.byMonth[0]?.month).toBe("2026-06");
    expect(view.closes?.some((c) => c.month < "2026-08")).toBe(false);
    expect(view.closes?.some((c) => c.month === "2026-08")).toBe(true);
  });

  test("a bill typed with a HashiNet invoice's number still counts", async () => {
    const { owner, lodge, month } = await setUp();
    const before = (await financialOf(owner, month)).figures;
    await owner.request("POST", "/api/expenses", {
      venueId: lodge,
      on: dayIn(month, 21),
      category: "utilities",
      what: "Generator service",
      amountTsh: 15_000,
      paid: "owed",
      owedTo: "Fundi Juma",
      invoiceNo: "INV-TEST-0100",
      dueOn: dayIn(month, 28),
    });
    const after = (await financialOf(owner, month)).figures;
    expect(after.costs.find((c) => c.category === "utilities")?.amountTsh).toBe(
      (before.costs.find((c) => c.category === "utilities")?.amountTsh ?? 0) + 15_000,
    );
  });

  test("HashiNet's fees on a removed venue's line count as the whole business's", async () => {
    const { owner, month } = await setUp();
    const invoice = await t.db.invoice.findFirstOrThrow({ where: { number: "INV-TEST-0100" } });
    await t.db.invoiceLine.updateMany({
      where: { invoiceId: invoice.id, label: "Café" },
      data: { venueId: null },
    });
    const view = await financialOf(owner, month);
    // Still 30,000 in all: the café's share (12,000 after the credit) is business-wide now.
    expect(view.figures.directTsh).toBe(30_000);
    expect(view.sharedTsh).toBe(68_750 + 12_000);
    expect(view.venues.reduce((s, v) => s + v.profitTsh, 0) - (view.sharedTsh ?? 0)).toBe(
      view.figures.profitTsh,
    );
  });

  test("a bill paid in full in its closed month and corrected later is paid once, and can't be voided", async () => {
    const { owner, bank, lodge, month } = await setUp();
    expect(
      (
        await owner.request("POST", "/api/expenses", {
          venueId: lodge,
          on: dayIn(month, 12),
          category: "utilities",
          what: "Electricity",
          amountTsh: 40_000,
          paid: "owed",
          owedTo: "TANESCO",
          invoiceNo: "TN-1",
        })
      ).status,
    ).toBe(204);
    const bill = await t.db.expense.findFirstOrThrow({ where: { what: "Electricity" } });
    expect(
      (
        await owner.request("POST", `/api/expenses/${bill.id}/payments`, {
          amountTsh: 40_000,
          on: dayIn(month, 20),
          reference: "",
          accountId: bank,
        })
      ).status,
    ).toBe(204);
    const flowNow = async () => (await financialOf(owner, thisMonth())).cashFlow?.month;
    const before = await flowNow();
    expect((await owner.request("POST", `/api/books/months/${month}/close`)).status).toBe(204);
    expect(
      (
        await owner.request("POST", `/api/expenses/${bill.id}/correct`, {
          venueId: lodge,
          category: "utilities",
          what: "Electricity, lodge meter",
          amountTsh: 40_000,
          reason: "Named the meter",
        })
      ).status,
    ).toBe(204);
    // Its money left in the closed month: the open month pays nothing for it again.
    expect(await flowNow()).toEqual(before);
    const now = (
      (await owner.request("GET", `/api/expenses?month=${thisMonth()}`)).body as ExpenseList
    ).lines.find((l) => l.what === "Electricity, lodge meter");
    expect(now).toMatchObject({ status: "paid", fixable: true, voidable: false });
  });

  test("a cost paid from own money or from cash keeps its closed month when voided or corrected", async () => {
    const { owner, lodge, month, businessId } = await setUp();
    expect(
      (
        await owner.request("POST", "/api/expenses", {
          venueId: lodge,
          on: dayIn(month, 15),
          category: "transport",
          what: "Taxi from own money",
          amountTsh: 4_000,
          paid: "own_money",
        })
      ).status,
    ).toBe(204);
    const own = await t.db.expense.findFirstOrThrow({ where: { what: "Taxi from own money" } });
    // A cost from cash is recorded on the day it is paid: one from that month, approved then.
    const neema = await t.db.membership.findFirstOrThrow({ where: { businessId, role: "owner" } });
    const on = new Date(`${dayIn(month, 15)}T00:00:00Z`);
    const cash = await t.db.expense.create({
      data: {
        businessId,
        venueId: lodge,
        what: "Taxi from cash",
        category: "transport",
        amountTsh: 4_000,
        on,
        bookedOn: on,
        paid: "cash",
        heldById: neema.id,
        approvedAt: on,
        approvedById: neema.id,
      },
    });
    const before = (await financialOf(owner, month)).figures;
    const beforeFlow = (await financialOf(owner, month)).cashFlow?.month;
    expect((await owner.request("POST", `/api/books/months/${month}/close`)).status).toBe(204);

    expect(
      (await owner.request("POST", `/api/expenses/${own.id}/void`, { reason: "Mistake" })).status,
    ).toBe(204);
    expect(
      (
        await owner.request("POST", `/api/expenses/${cash.id}/correct`, {
          venueId: lodge,
          category: "transport",
          what: "Taxi from cash",
          amountTsh: 3_000,
          reason: "Less than written",
        })
      ).status,
    ).toBe(204);
    // The closed month still paid both, from where they were paid.
    const after = await financialOf(owner, month);
    expect(after.figures).toEqual(before);
    expect(after.cashFlow?.month).toEqual(beforeFlow);
    // The open month takes them back and books the corrected one again.
    const now = (
      (await owner.request("GET", `/api/expenses?month=${thisMonth()}`)).body as ExpenseList
    ).lines
      .filter((l) => l.what.startsWith("Taxi"))
      .map((l) => [l.what, l.amountTsh]);
    expect(now).toEqual(
      expect.arrayContaining([
        ["Taxi from own money, reversed (recorded late)", -4_000],
        ["Taxi from cash, reversed (recorded late)", -4_000],
        ["Taxi from cash", 3_000],
      ]),
    );
    expect(now).toHaveLength(3);
  });

  test("a closed month keeps its figures: a record dated in it is booked in the open month", async () => {
    const { owner, bank, lodge, month, businessId } = await setUp();
    const upendo = await person("accountant", "upendo@example.com");
    const grace = await person("business_manager", "grace@example.com");
    const close = (c: Client, m = month) => c.request("POST", `/api/books/months/${m}/close`);
    const reopen = (c: Client, m = month) => c.request("POST", `/api/books/months/${m}/reopen`);
    expect((await close(grace)).status).toBe(403);
    expect((await close(upendo, thisMonth())).status).toBe(400);
    const before = (await financialOf(owner)).figures;
    const beforeFlow = (await financialOf(owner, month)).cashFlow?.month;
    expect((await close(upendo)).status).toBe(204);
    expect((await close(upendo)).status).toBe(409);
    expect((await financialOf(owner)).closes?.find((c) => c.month === month)?.closed).toBe(true);

    // A cost dated in the closed month is booked today, recorded late; the closed month is unchanged.
    expect(
      (
        await owner.request("POST", "/api/expenses", {
          venueId: lodge,
          on: dayIn(month, 20),
          category: "transport",
          what: "Boda with the spare router",
          amountTsh: 6_000,
          paid: "business",
          accountId: bank,
        })
      ).status,
    ).toBe(204);
    const late = await t.db.expense.findFirstOrThrow({
      where: { what: "Boda with the spare router" },
    });
    expect(late.bookedOn.toISOString().slice(0, 10)).toBe(today());
    expect((await financialOf(owner)).figures).toEqual(before);
    const listed = (await owner.request("GET", `/api/expenses?month=${thisMonth()}`))
      .body as ExpenseList;
    expect(listed.lines.find((l) => l.id === late.id)).toMatchObject({
      on: dayIn(month, 20),
      bookedOn: today(),
      recordedLate: true,
    });
    // HashiNet's invoice for a closed month, issued after the close, counts in the open month too.
    const earlier = monthBefore(month);
    expect((await close(upendo, earlier)).status).toBe(204);
    const feesNow = async () =>
      (await financialOf(owner, thisMonth())).figures.costs.find(
        (c) => c.category === "hashinet_fees",
      )?.amountTsh ?? 0;
    const feesBefore = await feesNow();
    await t.db.invoice.create({
      data: {
        number: "INV-TEST-0101",
        businessId,
        kind: "monthly_fees",
        period: new Date(`${earlier}-01T00:00:00Z`),
        issuedAt: new Date(),
        dueOn: new Date(`${today()}T00:00:00Z`),
        totalTsh: 7_000,
        lines: { create: [{ position: 0, label: "Lodge", venueId: lodge, amountTsh: 7_000 }] },
      },
    });
    expect((await financialOf(owner)).figures).toEqual(before);
    expect(await feesNow()).toBe(feesBefore + 7_000);
    const now = (await financialOf(owner, thisMonth())).figures;
    expect(now.costs.find((c) => c.category === "transport")?.amountTsh).toBe(6_000);
    // The money still left the account on the day it did.
    const ledger = await t.db.expense.count({
      where: { businessId, on: new Date(`${dayIn(month, 20)}T00:00:00Z`) },
    });
    expect(ledger).toBe(1);

    // Voided after its month was closed, a cost is taken back in the open month; the closed month keeps it.
    const fibre = await t.db.expense.findFirstOrThrow({ where: { what: "Fibre", venueId: lodge } });
    expect(
      (await owner.request("POST", `/api/expenses/${fibre.id}/void`, { reason: "Mistake" })).status,
    ).toBe(204);
    const voided = await financialOf(owner);
    expect(voided.figures).toEqual(before);
    // The closed month still paid it; the open month takes the money back.
    expect((await financialOf(owner, month)).cashFlow?.month).toEqual(beforeFlow);
    const taken = (await owner.request("GET", `/api/expenses?month=${thisMonth()}`))
      .body as ExpenseList;
    expect(taken.lines.find((l) => l.what === "Fibre, reversed (recorded late)")).toMatchObject({
      amountTsh: -fibre.amountTsh,
      bookedOn: today(),
    });
    const kept = (await owner.request("GET", `/api/expenses?month=${month}`)).body as ExpenseList;
    expect(kept.lines.find((l) => l.id === `${fibre.id}~0`)).toMatchObject({
      amountTsh: fibre.amountTsh,
      fixable: false,
    });

    // Reopening a month reopens every later closed month with it.
    const closes = (await financialOf(owner)).closes ?? [];
    expect(closes.find((c) => c.month === earlier)?.reopens).toEqual([earlier, month]);
    expect(closes.find((c) => c.month === month)?.reopens).toEqual([month]);
    // Only the owner reopens.
    expect((await reopen(upendo)).status).toBe(403);
    expect((await reopen(owner, earlier)).status).toBe(204);
    expect((await reopen(owner)).status).toBe(409);
    expect(((await financialOf(owner)).closes ?? []).some((c) => c.closed)).toBe(false);
    // Reopened, the void counts in its own month again: the cost is gone from it.
    expect(
      (await financialOf(owner)).figures.costs.find((c) => c.category === "internet")?.amountTsh ??
        0,
    ).toBe((before.costs.find((c) => c.category === "internet")?.amountTsh ?? 0) - fibre.amountTsh);

    // Closing and reopening are in the business's audit log, never HashiNet's team's.
    const audit = (await owner.request("GET", "/api/audit")).body as AuditList;
    expect(audit.entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(["month.close", "month.reopen"]),
    );
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const admin = browser(api);
    await enrollAuthenticatorFor(api, admin, "admin@example.com");
    const theirs = (await admin.request("GET", "/api/audit")).body as AuditList;
    expect(theirs.entries.some((e) => e.action.startsWith("month."))).toBe(false);
  });
});
