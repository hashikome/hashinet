import { describe, expect, test } from "bun:test";
import type {
  AuditList,
  BillingAccount,
  ExpenseList,
  IssueDetail,
  IssueList,
  MoneyAccountList,
  MoneyView,
} from "@hashinet/types";
import { SupplierBillIssues } from "../../../src/books/expenses/bill-issues.js";
import { addDays, businessDayOf } from "../../../src/core/time/business-day.js";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

type Role = "owner" | "business_manager" | "accountant" | "venue_manager";
async function person(role: Role, email: string, venueIds: string[] = []): Promise<Client> {
  await businessMember(t.db, { email, name: email.split("@")[0] ?? email, role, venueIds });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}
async function staff(role: "admin" | "manager" | "operator"): Promise<Client> {
  await platformMember(t.db, { email: `${role}@example.com`, name: role, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, `${role}@example.com`);
  return c;
}
async function venue(name: string) {
  return t.db.venue.create({
    data: { businessId: await testBusinessId(t.db), name, region: "Mwanza", area: "Kirumba" },
  });
}

const today = () => businessDayOf(new Date());
const listOf = async (c: Client, query = "") =>
  (await c.request("GET", `/api/expenses${query}`)).body as ExpenseList;

/** Neema owns the test business: two accounts, and two venues. */
async function setUp() {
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
  await owner.request("POST", "/api/money-accounts", {
    name: "Reception cash box",
    kind: "cash_box",
    openingTsh: 0,
    openingOn: "2026-08-01",
  });
  const accounts = ((await owner.request("GET", "/api/money-accounts")).body as MoneyAccountList)
    .accounts;
  const lodge = await venue("Lodge");
  const cafe = await venue("Café");
  return {
    owner,
    bank: accounts[0]?.id ?? "",
    box: accounts[1]?.id ?? "",
    lodge: lodge.id,
    cafe: cafe.id,
  };
}

const FIBRE = {
  what: "Fibre internet, 20 Mbps",
  category: "internet",
  amountTsh: 85_000,
  paid: "owed",
  owedTo: "TTCL",
  invoiceNo: "TTCL-88401",
};

describe("expenses", () => {
  test("recorded with how they were paid; the owner's own money is theirs, anyone else's is owed back", async () => {
    const { owner, bank, lodge } = await setUp();
    const add = (c: Client, body: Record<string, unknown>) =>
      c.request("POST", "/api/expenses", {
        venueId: lodge,
        on: today(),
        category: "general",
        what: "Receipt printer paper",
        amountTsh: 24_000,
        ...body,
      });
    expect((await add(owner, { paid: "business", accountId: bank })).status).toBe(204);
    expect((await add(owner, { paid: "own_money" })).status).toBe(204);
    const grace = await person("business_manager", "grace@example.com");
    expect((await add(grace, { paid: "own_money", what: "Boda to the café" })).status).toBe(204);
    // From the business needs an account; owed needs who.
    expect((await add(owner, { paid: "business" })).status).toBe(400);
    expect((await add(owner, { paid: "owed" })).status).toBe(400);
    expect(
      (await add(owner, { paid: "business", accountId: bank, on: addDays(today(), 1) })).status,
    ).toBe(400);

    const { lines, figures } = await listOf(owner, `?month=${today().slice(0, 7)}`);
    expect(lines.map((l) => [l.what, l.status, l.paidFrom, l.owedTo])).toEqual([
      ["Boda to the café", "due", null, "grace"],
      ["Receipt printer paper", "paid", { kind: "own_money", who: "neema" }, null],
      ["Receipt printer paper", "paid", { kind: "account", name: "CRDB current account" }, null],
    ]);
    expect(figures).toMatchObject({ costsTsh: 72_000, owedTsh: 24_000, owedBills: 1 });
    expect(await t.db.auditLog.count({ where: { action: "expense.create" } })).toBe(3);

    // Paid back: the log says what and how much, never the name of whoever was paid back.
    const boda = lines.find((l) => l.what === "Boda to the café");
    expect(
      (
        await owner.request("POST", `/api/expenses/${boda?.id}/payments`, {
          amountTsh: 24_000,
          on: today(),
          reference: "",
          accountId: bank,
        })
      ).status,
    ).toBe(204);
    const changes = await t.db.auditLog.findMany({
      where: { action: { startsWith: "expense." } },
      select: { change: true },
    });
    expect(changes).toHaveLength(4);
    expect(JSON.stringify(changes)).not.toContain("grace");
  });

  test("a venue manager keeps their venues' alone", async () => {
    const { owner, bank, lodge, cafe } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    const add = (c: Client, venueId: string | null) =>
      c.request("POST", "/api/expenses", {
        venueId,
        on: today(),
        category: "transport",
        what: "Boda with the spare router",
        amountTsh: 6_000,
        paid: "business",
        accountId: bank,
      });
    expect((await add(owner, lodge)).status).toBe(204);
    expect((await add(owner, null)).status).toBe(204);
    expect((await add(daudi, cafe)).status).toBe(204);
    expect((await add(daudi, lodge)).status).toBe(400);
    expect((await add(daudi, null)).status).toBe(400);
    expect((await listOf(daudi)).lines.map((l) => l.venue?.name)).toEqual(["Café"]);
    expect((await listOf(owner)).lines).toHaveLength(3);
    // They choose the account by name, and never read the accounts themselves.
    expect((await daudi.request("GET", "/api/money-accounts/choices")).status).toBe(200);
    expect((await daudi.request("GET", "/api/money-accounts")).status).toBe(403);
    // Someone else's expense is out of reach.
    const lodgeLine = (await listOf(owner, `?venue=${lodge}`)).lines[0]?.id ?? "";
    expect(
      (await daudi.request("POST", `/api/expenses/${lodgeLine}/void`, { reason: "No" })).status,
    ).toBe(404);
  });

  test("a bill is paid in parts; the rest stays owed; more than is left is refused", async () => {
    const { owner, bank, box, lodge } = await setUp();
    await owner.request("POST", "/api/expenses", {
      ...FIBRE,
      venueId: lodge,
      on: today(),
      dueOn: addDays(today(), 10),
    });
    const [bill] = (await listOf(owner, "?owed=true")).lines;
    const pay = (amountTsh: number, accountId = bank) =>
      owner.request("POST", `/api/expenses/${bill?.id}/payments`, {
        amountTsh,
        on: today(),
        reference: "FT-1",
        accountId,
      });
    expect((await pay(50_000)).status).toBe(204);
    expect((await listOf(owner, "?owed=true")).lines[0]).toMatchObject({
      leftTsh: 35_000,
      status: "due",
    });
    expect((await pay(35_001)).status).toBe(400);
    // Another business's account is refused.
    const theirs = await t.db.moneyAccount.create({
      data: {
        businessId: await testBusinessId(t.db, "Other Business"),
        name: "Their box",
        kind: "cash_box",
        openingOn: new Date("2026-08-01"),
      },
    });
    expect((await pay(1_000, theirs.id)).status).toBe(400);
    expect((await pay(35_000, box)).status).toBe(204);
    const line = (await listOf(owner)).lines[0];
    expect(line).toMatchObject({
      status: "paid",
      leftTsh: 0,
      paidFrom: { kind: "account", name: "Reception cash box" },
    });
    expect(line?.payments.map((p) => p.amountTsh)).toEqual([50_000, 35_000]);
    expect((await pay(1)).status).toBe(409);
  });

  test("a correction keeps both rows and what was paid; a void leaves the figures", async () => {
    const { owner, bank, lodge, cafe } = await setUp();
    await owner.request("POST", "/api/expenses", { ...FIBRE, venueId: lodge, on: today() });
    const first = (await listOf(owner)).lines[0]?.id ?? "";
    await owner.request("POST", `/api/expenses/${first}/payments`, {
      amountTsh: 30_000,
      on: today(),
      reference: "",
      accountId: bank,
    });
    const fix = (id: string, amountTsh: number) =>
      owner.request("POST", `/api/expenses/${id}/correct`, {
        what: "Fibre internet, 30 Mbps",
        category: "internet",
        venueId: cafe,
        amountTsh,
        reason: "The receipt says 95,000",
      });
    expect((await fix(first, 20_000)).status).toBe(400);
    expect((await fix(first, 95_000)).status).toBe(204);
    // The old row stays, corrected; it can't be corrected again.
    expect((await fix(first, 96_000)).status).toBe(409);
    expect(await t.db.expense.count()).toBe(2);
    const [now] = (await listOf(owner)).lines;
    expect(now).toMatchObject({
      what: "Fibre internet, 30 Mbps",
      venue: { name: "Café" },
      amountTsh: 95_000,
      leftTsh: 65_000,
      corrected: "The receipt says 95,000",
    });
    // Paid on, it is corrected, never voided.
    expect(
      (await owner.request("POST", `/api/expenses/${now?.id}/void`, { reason: "Twice" })).status,
    ).toBe(409);

    await owner.request("POST", "/api/expenses", {
      what: "Entered twice",
      category: "general",
      venueId: lodge,
      amountTsh: 10_000,
      on: today(),
      paid: "business",
      accountId: bank,
    });
    const twice = (await listOf(owner)).lines.find((l) => l.what === "Entered twice");
    const thisMonth = `?month=${today().slice(0, 7)}`;
    const before = (await listOf(owner, thisMonth)).figures.costsTsh;
    expect(
      (await owner.request("POST", `/api/expenses/${twice?.id}/void`, { reason: "Entered twice" }))
        .status,
    ).toBe(204);
    expect((await listOf(owner, thisMonth)).figures.costsTsh).toBe(before - 10_000);
    expect(await t.db.expense.count({ where: { voidedAt: { not: null } } })).toBe(1);
  });

  test("HashiNet's invoices enter by themselves: fees a cost, a setup an investment, credits off", async () => {
    const { owner } = await setUp();
    const businessId = await testBusinessId(t.db);
    const invoice = (number: string, kind: "monthly_fees" | "onboarding", total: number) =>
      t.db.invoice.create({
        data: {
          number,
          businessId,
          kind,
          period: kind === "monthly_fees" ? new Date("2026-10-01T00:00:00Z") : null,
          issuedAt: new Date("2026-11-01T06:00:00Z"),
          dueOn: new Date("2026-11-07T00:00:00Z"),
          totalTsh: total,
          lines: { create: [{ position: 0, label: "Lodge", amountTsh: total }] },
        },
      });
    const fees = await invoice("INV-2026-11-0901", "monthly_fees", 20_000);
    await invoice("INV-2026-11-0902", "onboarding", 150_000);
    await t.db.creditNote.create({
      data: {
        number: "CN-2026-11-0001",
        businessId,
        invoiceId: fees.id,
        amountTsh: 5_000,
        reason: "A day without service",
        issuedAt: new Date("2026-11-02T06:00:00Z"),
      },
    });
    const october = await listOf(owner, "?month=2026-10");
    expect(october.figures).toMatchObject({
      costsTsh: 15_000,
      hashinetFeesTsh: 15_000,
      investedTsh: 150_000,
    });
    expect(october.lines).toEqual([
      expect.objectContaining({
        what: "October 2026 fees · INV-2026-11-0901",
        hashinet: true,
        amountTsh: 15_000,
        status: "overdue",
      }),
    ]);
    // They are paid from Bills to pay, never here.
    expect(
      (await owner.request("POST", `/api/expenses/${fees.id}/void`, { reason: "x" })).status,
    ).toBe(404);
  });
});

describe("I've paid", () => {
  async function owed() {
    const set = await setUp();
    const businessId = await testBusinessId(t.db);
    const invoice = await t.db.invoice.create({
      data: {
        number: "INV-2026-11-0901",
        businessId,
        kind: "monthly_fees",
        period: new Date("2026-10-01T00:00:00Z"),
        issuedAt: new Date("2026-11-01T06:00:00Z"),
        dueOn: new Date("2026-11-07T00:00:00Z"),
        totalTsh: 40_000,
        lines: { create: [{ position: 0, label: "Lodge", amountTsh: 40_000 }] },
      },
    });
    return { ...set, invoice };
  }
  const claim = (c: Client, invoiceId: string, body: Record<string, unknown>) =>
    c.request("POST", `/api/billing/invoices/${invoiceId}/claims`, {
      amountTsh: 40_000,
      reference: "FT26330XK12",
      paidOn: today(),
      ...body,
    });

  test("a claim dated after today is refused", async () => {
    const { owner, bank, invoice } = await owed();
    const tomorrow = addDays(today(), 1);
    expect((await claim(owner, invoice.id, { accountId: bank, paidOn: tomorrow })).status).toBe(
      400,
    );
  });

  test("the books' people tell HashiNet; once each, never more than is owed", async () => {
    const { owner, bank, invoice, cafe } = await owed();
    expect((await claim(owner, invoice.id, { accountId: bank, amountTsh: 40_001 })).status).toBe(
      400,
    );
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    expect((await claim(daudi, invoice.id, { accountId: bank })).status).toBe(403);
    const upendo = await person("accountant", "upendo@example.com");
    expect((await claim(upendo, invoice.id, { accountId: bank })).status).toBe(204);
    expect((await claim(owner, invoice.id, { accountId: bank })).status).toBe(409);
    const account = (await owner.request("GET", "/api/billing/account")).body as BillingAccount;
    expect(account.claims).toEqual([
      expect.objectContaining({
        invoiceNumber: "INV-2026-11-0901",
        from: "CRDB current account",
        amountTsh: 40_000,
      }),
    ]);
  });

  test("HashiNet's admin or a manager confirms it, once: the payment is recorded and Verify identity reads its digits", async () => {
    const { owner, bank, invoice } = await owed();
    await claim(owner, invoice.id, { accountId: bank });
    const [waiting] = await t.db.billClaim.findMany();
    const operator = await staff("operator");
    expect(
      (await operator.request("POST", `/api/billing/claims/${waiting?.id}/confirm`)).status,
    ).toBe(403);
    const manager = await staff("manager");
    // The platform's bill page lists it with the account's name.
    const seen = (
      await manager.request("GET", `/api/billing/account?businessId=${invoice.businessId}`)
    ).body as BillingAccount;
    expect(seen.claims.map((c) => c.from)).toEqual(["CRDB current account"]);
    const both = await Promise.all([
      manager.request("POST", `/api/billing/claims/${waiting?.id}/confirm`),
      manager.request("POST", `/api/billing/claims/${waiting?.id}/confirm`),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(await t.db.billPayment.count()).toBe(1);
    expect(await t.db.billPayment.findFirst()).toMatchObject({
      amountTsh: 40_000,
      method: "bank_transfer",
      reference: "FT26330XK12",
    });
    expect(await t.db.billClaim.findFirst()).toMatchObject({ state: "confirmed" });

    // The number it paid from ends 420: Verify identity's third fact.
    const neema = await t.db.user.findFirstOrThrow({ where: { email: "neema@example.com" } });
    const check = await manager.request("POST", `/api/accounts/${neema.id}/verify`, {
      name: "Nobody",
      paid: "TSh 40,000",
      digits: "420",
    });
    expect(check.body).toMatchObject({ matched: 2 });
  });
});

describe("a bill falling due", () => {
  test("is an issue for the whole business's books' people until it is paid", async () => {
    const { owner, bank, lodge, cafe } = await setUp();
    await owner.request("POST", "/api/expenses", {
      ...FIBRE,
      venueId: lodge,
      on: today(),
      dueOn: addDays(today(), 2),
    });
    await owner.request("POST", "/api/expenses", {
      ...FIBRE,
      what: "Next month's fibre",
      venueId: lodge,
      on: today(),
      dueOn: addDays(today(), 20),
    });
    const bills = api.app.get(SupplierBillIssues);
    await bills.sync();
    await bills.sync();
    const upendo = await person("accountant", "upendo@example.com");
    const issues = ((await upendo.request("GET", "/api/issues")).body as IssueList).issues;
    expect(issues).toEqual([
      expect.objectContaining({
        kind: "supplier_bill_due",
        overdue: false,
        bill: expect.objectContaining({ owedTo: "TTCL", leftTsh: 85_000 }),
      }),
    ]);
    const daudi = await person("venue_manager", "daudi@example.com", [lodge, cafe]);
    expect(((await daudi.request("GET", "/api/issues")).body as IssueList).issues).toEqual([]);

    const soon = (await listOf(owner, "?owed=true")).lines[0];
    await owner.request("POST", `/api/expenses/${soon?.id}/payments`, {
      amountTsh: 85_000,
      on: today(),
      reference: "",
      accountId: bank,
    });
    expect(((await upendo.request("GET", "/api/issues")).body as IssueList).issues).toEqual([]);
  });
});

describe("a bill's issue", () => {
  const all = async (c: Client) =>
    ((await c.request("GET", "/api/issues?status=all")).body as IssueList).issues.filter(
      (i) => i.kind === "supplier_bill_due",
    );
  const reasonOf = async (c: Client, id: string) =>
    ((await c.request("GET", `/api/issues/${id}`)).body as IssueDetail).events.find(
      (e) => e.action === "resolved",
    )?.data?.reason;

  test("turns overdue, follows its venue, and closes when voided, saying so", async () => {
    const { owner, lodge, cafe } = await setUp();
    await owner.request("POST", "/api/expenses", {
      ...FIBRE,
      venueId: lodge,
      on: today(),
      dueOn: addDays(today(), 1),
    });
    const bills = api.app.get(SupplierBillIssues);
    await bills.sync();
    const [due] = await all(owner);
    expect(due).toMatchObject({ status: "open", overdue: false, venue: { name: "Lodge" } });

    // Three days on, it is overdue.
    await bills.sync(new Date(Date.now() + 3 * 86_400_000));
    expect((await all(owner))[0]).toMatchObject({ overdue: true });

    const [line] = (await listOf(owner, "?owed=true")).lines;
    await owner.request("POST", `/api/expenses/${line?.id}/correct`, {
      what: FIBRE.what,
      category: "internet",
      venueId: cafe,
      amountTsh: 85_000,
      reason: "The café's line",
    });
    await bills.sync();
    expect(await all(owner)).toEqual([
      expect.objectContaining({
        status: "open",
        overdue: false,
        venue: expect.objectContaining({ name: "Café" }),
      }),
    ]);

    const [moved] = (await listOf(owner, "?owed=true")).lines;
    await owner.request("POST", `/api/expenses/${moved?.id}/void`, { reason: "Entered twice" });
    const [closed] = await all(owner);
    expect(closed).toMatchObject({ status: "resolved", bill: { voided: true } });
    expect(await reasonOf(owner, closed?.id ?? "")).toBe("void");
  });

  test("closes when corrected down to what was paid, and on the hour when its bill went away", async () => {
    const { owner, bank, lodge } = await setUp();
    for (const what of ["Fibre", "Water"]) {
      await owner.request("POST", "/api/expenses", {
        ...FIBRE,
        what,
        venueId: lodge,
        on: today(),
        dueOn: addDays(today(), 1),
      });
    }
    const bills = api.app.get(SupplierBillIssues);
    await bills.sync();
    expect(await all(owner)).toHaveLength(2);

    const lines = (await listOf(owner, "?owed=true")).lines;
    const fibre = lines.find((l) => l.what === "Fibre");
    await owner.request("POST", `/api/expenses/${fibre?.id}/payments`, {
      amountTsh: 30_000,
      on: today(),
      reference: "",
      accountId: bank,
    });
    expect(
      (
        await owner.request("POST", `/api/expenses/${fibre?.id}/correct`, {
          what: "Fibre",
          category: "internet",
          venueId: lodge,
          amountTsh: 30_000,
          reason: "A discount",
        })
      ).status,
    ).toBe(204);
    const fibreIssue = (await all(owner)).find((i) => i.bill?.what === "Fibre");
    expect(fibreIssue).toMatchObject({ status: "resolved", bill: { voided: false } });
    expect(await reasonOf(owner, fibreIssue?.id ?? "")).toBe("paid");

    // Voided behind the books' back: the hourly run still closes it, as voided.
    const water = lines.find((l) => l.what === "Water");
    await t.db.expense.update({
      where: { id: water?.id ?? "" },
      data: { voidedAt: new Date(), voidReason: "Entered twice" },
    });
    await bills.sync();
    const waterIssue = (await all(owner)).find((i) => i.bill?.what === "Water");
    expect(waterIssue).toMatchObject({ status: "resolved" });
    expect(await reasonOf(owner, waterIssue?.id ?? "")).toBe("void");
  });

  test("an expense, a payment or a claim dated after today is refused", async () => {
    const { owner, bank, lodge } = await setUp();
    const tomorrow = addDays(today(), 1);
    const add = (on: string) =>
      owner.request("POST", "/api/expenses", { ...FIBRE, venueId: lodge, on });
    expect((await add(tomorrow)).status).toBe(400);
    expect((await add(today())).status).toBe(204);
    const [line] = (await listOf(owner, "?owed=true")).lines;
    const pay = (on: string) =>
      owner.request("POST", `/api/expenses/${line?.id}/payments`, {
        amountTsh: 1_000,
        on,
        reference: "",
        accountId: bank,
      });
    expect((await pay(tomorrow)).status).toBe(400);
    expect((await pay(today())).status).toBe(204);
    expect(
      (
        await owner.request("POST", "/api/expenses", {
          ...FIBRE,
          venueId: lodge,
          on: today(),
          amountTsh: 2_147_483_648,
        })
      ).status,
    ).toBe(400);
  });
});

describe("the Audit log", () => {
  test("HashiNet's team never sees a business's expenses; a venue manager sees their venues'", async () => {
    const { owner, bank, cafe } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    await daudi.request("POST", "/api/expenses", {
      what: "Boda",
      category: "transport",
      venueId: cafe,
      amountTsh: 6_000,
      on: today(),
      paid: "business",
      accountId: bank,
    });
    const actions = async (c: Client) =>
      ((await c.request("GET", "/api/audit")).body as AuditList).entries.map((e) => e.action);
    expect(await actions(daudi)).toContain("expense.create");
    expect(await actions(owner)).toContain("expense.create");
    const manager = await staff("manager");
    expect(await actions(manager)).not.toContain("expense.create");
  });
});

describe("out of reach", () => {
  test("another business's expense, account and invoice are refused; a venue manager corrects only into their venues", async () => {
    const { owner, bank, lodge, cafe } = await setUp();
    const other = await testBusinessId(t.db, "Other Business");
    const theirAccount = await t.db.moneyAccount.create({
      data: {
        businessId: other,
        name: "Their box",
        kind: "cash_box",
        openingOn: new Date("2026-08-01"),
      },
    });
    const theirs = await t.db.expense.create({
      data: {
        businessId: other,
        on: new Date(`${today()}T00:00:00Z`),
        bookedOn: new Date(`${today()}T00:00:00Z`),
        category: "general",
        what: "Theirs",
        amountTsh: 1_000,
        paid: "owed",
        owedTo: "TTCL",
      },
    });
    for (const [path, body] of [
      [`/api/expenses/${theirs.id}/void`, { reason: "No" }],
      [
        `/api/expenses/${theirs.id}/payments`,
        { amountTsh: 1_000, on: today(), reference: "", accountId: bank },
      ],
      [
        `/api/expenses/${theirs.id}/correct`,
        { what: "Mine", category: "general", venueId: null, amountTsh: 2_000, reason: "Mine now" },
      ],
    ] as const) {
      expect((await owner.request("POST", path, body)).status).toBe(404);
    }
    const theirInvoice = await t.db.invoice.create({
      data: {
        number: "INV-2026-11-0999",
        businessId: other,
        kind: "monthly_fees",
        period: new Date("2026-10-01T00:00:00Z"),
        issuedAt: new Date("2026-11-01T06:00:00Z"),
        dueOn: new Date("2026-11-07T00:00:00Z"),
        totalTsh: 40_000,
        lines: { create: [{ position: 0, label: "Theirs", amountTsh: 40_000 }] },
      },
    });
    const claim = (invoiceId: string, accountId: string) =>
      owner.request("POST", `/api/billing/invoices/${invoiceId}/claims`, {
        amountTsh: 1_000,
        accountId,
        reference: "FT1",
        paidOn: today(),
      });
    expect((await claim(theirInvoice.id, bank)).status).toBe(404);

    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    await daudi.request("POST", "/api/expenses", {
      what: "Boda",
      category: "transport",
      venueId: cafe,
      amountTsh: 6_000,
      on: today(),
      paid: "business",
      accountId: bank,
    });
    const [mine] = (await listOf(daudi)).lines;
    for (const venueId of [lodge, null]) {
      const moved = await daudi.request("POST", `/api/expenses/${mine?.id}/correct`, {
        what: "Boda",
        category: "transport",
        venueId,
        amountTsh: 6_000,
        reason: "Wrong venue",
      });
      expect(moved.status).toBe(400);
    }
    const ours = (
      await t.db.invoice.findMany({ where: { businessId: await testBusinessId(t.db) } })
    )[0];
    if (ours) expect((await claim(ours.id, theirAccount.id)).status).toBe(400);
  });
});

describe("issues by who keeps what", () => {
  test("the accountant sees a bill falling due, never a router's; the managers still see a router's", async () => {
    await setUp();
    const businessId = await testBusinessId(t.db);
    await t.db.issue.create({
      data: {
        scope: "business",
        businessId,
        kind: "router_offline",
        key: "router:1",
        cause: "offline",
      },
    });
    const upendo = await person("accountant", "upendo@example.com");
    const grace = await person("business_manager", "grace@example.com");
    const kinds = async (c: Client) =>
      ((await c.request("GET", "/api/issues")).body as IssueList).issues.map((i) => i.kind);
    expect(await kinds(upendo)).toEqual([]);
    expect(await kinds(grace)).toEqual(["router_offline"]);
  });
});

describe("a payment HashiNet recorded with no claim", () => {
  test("the business names the account it left, once; until then an issue asks", async () => {
    const { owner, bank } = await setUp();
    const businessId = await testBusinessId(t.db);
    const invoice = await t.db.invoice.create({
      data: {
        number: "INV-2026-11-0902",
        businessId,
        kind: "monthly_fees",
        period: new Date("2026-10-01T00:00:00Z"),
        issuedAt: new Date("2026-11-01T06:00:00Z"),
        dueOn: new Date("2026-11-07T00:00:00Z"),
        totalTsh: 40_000,
        lines: { create: [{ position: 0, label: "Lodge", amountTsh: 40_000 }] },
      },
    });
    const money = async () => (await owner.request("GET", "/api/money")).body as MoneyView;
    const bankHas = async () => (await money()).accounts.find((a) => a.id === bank)?.balanceTsh;
    const before = await money();
    const bankBefore = await bankHas();
    const manager = await staff("manager");
    expect(
      (
        await manager.request("POST", "/api/billing/payments", {
          businessId,
          invoiceId: invoice.id,
          amountTsh: 40_000,
          receivedOn: today(),
          method: "mobile_money",
          reference: "",
        })
      ).status,
    ).toBe(204);
    const issues = async () =>
      ((await owner.request("GET", "/api/issues")).body as IssueList).issues.filter(
        (i) => i.kind === "payment_account",
      );
    const [asks] = await issues();
    expect(asks?.payment).toMatchObject({ invoices: ["INV-2026-11-0902"], amountTsh: 40_000 });
    // Bills to pay offers to name it; HashiNet's team never learns whether it was named.
    const paymentsOf = async (c: typeof owner, query: string) =>
      (
        (await c.request("GET", `/api/billing/account${query}`)).body as BillingAccount
      ).payments.map((p) => p.unnamed);
    expect(await paymentsOf(owner, "")).toEqual([true]);
    expect(await paymentsOf(manager, `?businessId=${businessId}`)).toEqual([null]);
    // It left one of the accounts, but no account's balance says so until it is named.
    const waiting = await money();
    expect(waiting.inAccountsTsh).toBe(before.inAccountsTsh - 40_000);
    expect(waiting.unnamed).toEqual(asks?.payment ? [asks.payment] : []);
    expect(waiting.unnamed).toHaveLength(1);
    expect(waiting.canName).toBe(true);
    expect(await bankHas()).toBe(bankBefore);

    const name = (accountId: string) =>
      owner.request("POST", `/api/billing/payments/${asks?.payment?.paymentId}/account`, {
        accountId,
      });
    expect((await name("01900000-0000-7000-8000-000000000000")).status).toBe(400);
    expect((await name(bank)).status).toBe(204);
    expect((await name(bank)).status).toBe(404);
    const named = await money();
    expect(named.inAccountsTsh).toBe(before.inAccountsTsh - 40_000);
    expect(named.unnamed).toEqual([]);
    expect(await bankHas()).toBe((bankBefore ?? 0) - 40_000);
    expect(await issues()).toEqual([]);
    // Which account is the business's books: HashiNet's team never sees it named.
    const seen = JSON.stringify((await manager.request("GET", "/api/audit")).body);
    expect(seen).not.toContain("bill_payment.account");
    expect(seen).not.toContain("CRDB");
  });
});

describe("a stale claim", () => {
  test("on an invoice paid or voided since, Confirm refuses and records nothing", async () => {
    const { owner, bank } = await setUp();
    const businessId = await testBusinessId(t.db);
    const invoice = await t.db.invoice.create({
      data: {
        number: "INV-2026-11-0901",
        businessId,
        kind: "monthly_fees",
        period: new Date("2026-10-01T00:00:00Z"),
        issuedAt: new Date("2026-11-01T06:00:00Z"),
        dueOn: new Date("2026-11-07T00:00:00Z"),
        totalTsh: 40_000,
        lines: { create: [{ position: 0, label: "Lodge", amountTsh: 40_000 }] },
      },
    });
    await owner.request("POST", `/api/billing/invoices/${invoice.id}/claims`, {
      amountTsh: 40_000,
      accountId: bank,
      reference: "FT1",
      paidOn: today(),
    });
    const manager = await staff("manager");
    await manager.request("POST", "/api/billing/payments", {
      businessId,
      invoiceId: invoice.id,
      amountTsh: 10_000,
      receivedOn: today(),
      method: "cash",
      reference: "",
    });
    const [waiting] = await t.db.billClaim.findMany();
    expect(
      (await manager.request("POST", `/api/billing/claims/${waiting?.id}/confirm`)).status,
    ).toBe(400);
    await t.db.invoice.update({
      where: { id: invoice.id },
      data: { voidedAt: new Date(), voidReason: "x" },
    });
    expect(
      (await manager.request("POST", `/api/billing/claims/${waiting?.id}/confirm`)).status,
    ).toBe(404);
    expect(await t.db.billPayment.count()).toBe(1);
    expect(await t.db.billClaim.findFirst()).toMatchObject({ state: "waiting" });
    // Nothing is owed on a void invoice: nobody can say they paid it.
    expect(
      (
        await owner.request("POST", `/api/billing/invoices/${invoice.id}/claims`, {
          amountTsh: 1_000,
          accountId: bank,
          reference: "FT2",
          paidOn: today(),
        })
      ).status,
    ).toBe(409);
  });
});

describe("Verify identity's digits", () => {
  test("never from an account a way to be paid lands in, whose number guests may see", async () => {
    const { owner, bank } = await setUp();
    await owner.request("POST", "/api/payment-ways", {
      kind: "bank_account",
      label: "Bank transfer",
      accountId: bank,
    });
    const businessId = await testBusinessId(t.db);
    const invoice = await t.db.invoice.create({
      data: {
        number: "INV-2026-11-0901",
        businessId,
        kind: "monthly_fees",
        period: new Date("2026-10-01T00:00:00Z"),
        issuedAt: new Date("2026-11-01T06:00:00Z"),
        dueOn: new Date("2026-11-07T00:00:00Z"),
        totalTsh: 40_000,
        lines: { create: [{ position: 0, label: "Lodge", amountTsh: 40_000 }] },
      },
    });
    await owner.request("POST", `/api/billing/invoices/${invoice.id}/claims`, {
      amountTsh: 40_000,
      accountId: bank,
      reference: "FT1",
      paidOn: today(),
    });
    expect(await t.db.paymentWay.count({ where: { accountId: bank } })).toBe(1);
    const manager = await staff("manager");
    const [waiting] = await t.db.billClaim.findMany();
    await manager.request("POST", `/api/billing/claims/${waiting?.id}/confirm`);
    const neema = await t.db.user.findFirstOrThrow({ where: { email: "neema@example.com" } });
    const check = await manager.request("POST", `/api/accounts/${neema.id}/verify`, {
      name: "Nobody",
      paid: "TSh 40,000",
      digits: "420",
    });
    expect(check.body).toMatchObject({ matched: 1 });
  });
});

describe("deleting the business", () => {
  test("takes its expenses, corrections, part payments and claims; keeps HashiNet's invoices and payments", async () => {
    const { owner, bank, lodge } = await setUp();
    const businessId = await testBusinessId(t.db);
    await owner.request("POST", "/api/expenses", { ...FIBRE, venueId: lodge, on: today() });
    const [bill] = (await listOf(owner)).lines;
    await owner.request("POST", `/api/expenses/${bill?.id}/payments`, {
      amountTsh: 5_000,
      on: today(),
      reference: "",
      accountId: bank,
    });
    await owner.request("POST", `/api/expenses/${bill?.id}/correct`, {
      what: "Fibre",
      category: "internet",
      venueId: lodge,
      amountTsh: 90_000,
      reason: "Receipt",
    });
    const invoice = await t.db.invoice.create({
      data: {
        number: "INV-2026-11-0901",
        businessId,
        kind: "monthly_fees",
        period: new Date("2026-10-01T00:00:00Z"),
        issuedAt: new Date("2026-11-01T06:00:00Z"),
        dueOn: new Date("2026-11-07T00:00:00Z"),
        totalTsh: 40_000,
        lines: { create: [{ position: 0, label: "Lodge", amountTsh: 40_000 }] },
      },
    });
    await owner.request("POST", `/api/billing/invoices/${invoice.id}/claims`, {
      amountTsh: 40_000,
      accountId: bank,
      reference: "FT1",
      paidOn: today(),
    });
    const manager = await staff("manager");
    const [waiting] = await t.db.billClaim.findMany();
    await manager.request("POST", `/api/billing/claims/${waiting?.id}/confirm`);

    const DAY = 24 * 60 * 60 * 1000;
    const closedAt = new Date(Date.now() - 31 * DAY);
    await t.db.business.update({
      where: { id: businessId },
      data: { status: "closed", closedAt, deletesAt: new Date(Date.now() - DAY) },
    });
    const period = new Date(`${businessDayOf(closedAt).slice(0, 7)}-01T00:00:00Z`);
    await t.db.invoiceRun.upsert({
      where: { period },
      create: { period, completedAt: new Date() },
      update: {},
    });
    const { BusinessDeletion } = await import(
      "../../../src/platform/businesses/business-deletion.js"
    );
    await api.app.get(BusinessDeletion).sweep();
    expect(await t.db.business.findUniqueOrThrow({ where: { id: businessId } })).toMatchObject({
      deletedAt: expect.any(Date),
    });
    expect(await t.db.expense.count()).toBe(0);
    expect(await t.db.expensePayment.count()).toBe(0);
    expect(await t.db.billClaim.count()).toBe(0);
    expect(await t.db.moneyAccount.count({ where: { businessId } })).toBe(0);
    expect(await t.db.invoice.count({ where: { businessId } })).toBe(1);
    expect(await t.db.billPayment.count({ where: { businessId } })).toBe(1);
  });
});

describe("the figures", () => {
  test("unasked, are the last whole month's, for the venue in view", async () => {
    const { owner, bank, lodge, cafe } = await setUp();
    const lastMonth = new Date(`${today().slice(0, 7)}-01T12:00:00Z`);
    lastMonth.setUTCDate(0);
    const on = lastMonth.toISOString().slice(0, 10);
    for (const venueId of [lodge, cafe]) {
      await owner.request("POST", "/api/expenses", {
        what: "Fibre",
        category: "internet",
        venueId,
        amountTsh: 85_000,
        on,
        paid: "business",
        accountId: bank,
      });
    }
    const all = await listOf(owner);
    expect(all.month).toBe(on.slice(0, 7));
    expect(all.figures.costsTsh).toBe(170_000);
    expect((await listOf(owner, `?venue=${cafe}`)).figures.costsTsh).toBe(85_000);
  });
});
