import { describe, expect, test } from "bun:test";
import type {
  AuditList,
  CashView,
  IssueList,
  MoneyAccountList,
  MoneyAccountPage,
  MoneyView,
  PaymentWayList,
  StatementCheckRecord,
} from "@hashinet/types";
import { businessDayOf } from "../../../src/core/time/business-day.js";
import { browser, type Client, enrollAuthenticatorFor, signIn, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, sellingVenue, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();
const today = () => businessDayOf(new Date());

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
 * Neema owns the test business: a CRDB account opened at TSh 250,000, the M-Pesa wallet her café's
 * Lipa namba lands in (opened at 0), and a 1,500 package.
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
    openingTsh: 250_000,
    openingOn: "2026-08-01",
  });
  const cafe = await t.db.venue.create({
    data: { businessId, name: "Café", region: "Mwanza", area: "Kirumba" },
  });
  await sellingVenue(t.db, cafe.id);
  const accounts = ((await owner.request("GET", "/api/money-accounts")).body as MoneyAccountList)
    .accounts;
  const bank = accounts.find((a) => a.kind === "bank_account")?.id ?? "";
  const wallet = accounts.find((a) => a.kind === "mobile_money_wallet")?.id ?? "";
  const pkg = await t.db.package.create({
    data: {
      businessId,
      name: "1 day",
      durationMinutes: 1440,
      downloadSpeedMbps: 10,
      priceTsh: 1500,
    },
  });
  const sell = async (c: Client, method: "cash" | "mobile_money") => {
    const sold = await c.request("POST", "/api/sales", {
      venueId: cafe.id,
      packageId: pkg.id,
      method,
      phone: method === "mobile_money" ? "0754123456" : null,
    });
    expect(sold.status).toBe(201);
    const { code } = sold.body as { code: string };
    return t.db.voucher.findUniqueOrThrow({ where: { code } });
  };
  return { owner, bank, wallet, cafe: cafe.id, sell };
}

const moneyOf = async (c: Client) => (await c.request("GET", "/api/money")).body as MoneyView;
const balanceOf = async (c: Client, id: string) =>
  (await moneyOf(c)).accounts.find((a) => a.id === id)?.balanceTsh;
const pageOf = async (c: Client, id: string) =>
  (await c.request("GET", `/api/money/accounts/${id}`)).body as MoneyAccountPage;

describe("Cash and loans", () => {
  test("a cash sale paid back by mobile money names the way it left; one that landed goes back from there", async () => {
    const { owner, wallet, cafe, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    const cash = await sell(daudi, "cash");
    const landed = await sell(daudi, "mobile_money");
    const refund = (id: string, wayId: string | null) =>
      daudi.request("POST", `/api/vouchers/${id}/refund`, {
        method: "mobile_money",
        phone: "0754123456",
        reference: "MP-REF-2",
        wayId,
      });
    const [way] = ((await daudi.request("GET", "/api/payment-ways")).body as PaymentWayList).ways;
    // The café's Lipa namba lands in the wallet.
    expect(await balanceOf(owner, wallet)).toBe(1500);
    expect((await refund(cash.id, null)).status).toBe(400);
    expect((await refund(landed.id, way?.id ?? "")).status).toBe(400);
    expect((await refund(cash.id, way?.id ?? "")).status).toBe(200);
    expect(await balanceOf(owner, wallet)).toBe(0);
    expect((await refund(landed.id, null)).status).toBe(200);
    expect(await balanceOf(owner, wallet)).toBe(-1500);
    // Daudi still holds the cash he took: it went back from the wallet.
    expect(((await daudi.request("GET", "/api/cash")).body as CashView).me?.heldTsh).toBe(1500);
  });

  test("an account's balance is its opening balance and every movement through it", async () => {
    const { owner, bank, wallet, cafe, sell } = await setUp();
    const musa = await person("venue_operator", "musa@example.com", [cafe]);
    // Sold by mobile money into the wallet, one refunded from it; a cash sale stays in its seller's hands.
    const refunded = await sell(musa, "mobile_money");
    await sell(musa, "mobile_money");
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    await sell(daudi, "cash");
    expect(
      (
        await owner.request("POST", `/api/vouchers/${refunded.id}/refund`, {
          method: "mobile_money",
          phone: "0754123456",
          reference: "MP-REF-1",
          reason: "Wrong package",
        })
      ).status,
    ).toBe(200);
    expect(await balanceOf(owner, wallet)).toBe(1500);

    // Paid from the bank at once, and a bill paid in part from it.
    await owner.request("POST", "/api/expenses", {
      venueId: cafe,
      on: today(),
      category: "transport",
      what: "Boda with the spare router",
      amountTsh: 6_000,
      paid: "business",
      accountId: bank,
    });
    await owner.request("POST", "/api/expenses", {
      venueId: cafe,
      on: today(),
      category: "internet",
      what: "Fibre internet",
      amountTsh: 85_000,
      paid: "owed",
      owedTo: "TTCL",
      invoiceNo: "TTCL-1",
    });
    const fibre = await t.db.expense.findFirstOrThrow({ where: { what: "Fibre internet" } });
    await owner.request("POST", `/api/expenses/${fibre.id}/payments`, {
      amountTsh: 40_000,
      on: today(),
      reference: "",
      accountId: bank,
    });
    // Daudi banks his cash: counted as it is paid in.
    expect(
      (await daudi.request("POST", "/api/cash/handovers", { accountId: bank, amountTsh: 1500 }))
        .status,
    ).toBe(204);
    expect(await balanceOf(owner, bank)).toBe(250_000 - 6_000 - 40_000 + 1_500);

    const page = await pageOf(owner, bank);
    expect(page.moves.map((m) => m.what)).toEqual([
      "Cash paid in by Daudi Test",
      "Fibre internet, paid to TTCL",
      "Boda with the spare router",
      "Opening balance",
    ]);
    expect(page.moves[0]?.balanceTsh).toBe(205_500);
    expect(page.moves.at(-1)).toMatchObject({ on: "2026-08-01", balanceTsh: 250_000 });

    // A business manager reads it; a venue manager and HashiNet's team never do.
    const grace = await person("business_manager", "grace@example.com");
    expect((await grace.request("GET", "/api/money")).status).toBe(200);
    expect((await daudi.request("GET", "/api/money")).status).toBe(403);
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const admin = browser(api);
    await enrollAuthenticatorFor(api, admin, "admin@example.com");
    expect((await admin.request("GET", "/api/money")).status).toBe(403);
  });

  test("a transfer moves money without earning or spending it; nothing leaves an account it isn't in", async () => {
    const { owner, bank, wallet } = await setUp();
    const upendo = await person("accountant", "upendo@example.com");
    const grace = await person("business_manager", "grace@example.com");
    const move = (c: Client, amountTsh: number, fromId = bank, toId = wallet) =>
      c.request("POST", "/api/money/transfers", { fromId, toId, amountTsh });
    expect((await move(grace, 1000)).status).toBe(403);
    expect((await move(upendo, 250_001)).status).toBe(400);
    expect((await move(upendo, 1000, bank, bank)).status).toBe(400);
    expect((await move(upendo, 100_000)).status).toBe(204);
    expect(await balanceOf(owner, bank)).toBe(150_000);
    expect(await balanceOf(owner, wallet)).toBe(100_000);
    const view = await moneyOf(owner);
    expect(view.inAccountsTsh).toBe(250_000);
    expect(view.cashFlow).toMatchObject({ salesTsh: 0, costsTsh: 0, addedTsh: 0, changeTsh: 0 });

    // Taking out more than the account holds is refused; drawings are the owner's alone.
    const out = (c: Client, amountTsh: number) =>
      c.request("POST", "/api/money/moves", {
        kind: "drawings",
        counterparty: "Neema Test",
        accountId: wallet,
        amountTsh,
      });
    expect((await out(upendo, 1000)).status).toBe(403);
    expect((await out(owner, 100_001)).status).toBe(400);
    expect((await out(owner, 40_000)).status).toBe(204);
    expect((await moneyOf(owner)).addedNetTsh).toBe(-40_000);
  });

  test("a loan is repaid against itself, never beyond what is owed", async () => {
    const { owner, bank } = await setUp();
    const add = (body: Record<string, unknown>) =>
      owner.request("POST", "/api/money/moves", { accountId: bank, ...body });
    expect(
      (
        await add({
          kind: "loan",
          counterparty: "CRDB Bank",
          amountTsh: 1_500_000,
          note: "For the routers",
        })
      ).status,
    ).toBe(204);
    const [loan] = (await moneyOf(owner)).loans;
    expect(loan).toMatchObject({ lender: "CRDB Bank", amountTsh: 1_500_000, owedTsh: 1_500_000 });
    expect((await add({ kind: "repayment", counterparty: "", amountTsh: 150_000 })).status).toBe(
      400,
    );
    expect(
      (await add({ kind: "repayment", counterparty: "", amountTsh: 1_500_001, loanId: loan?.id }))
        .status,
    ).toBe(400);
    expect(
      (await add({ kind: "repayment", counterparty: "", amountTsh: 150_000, loanId: loan?.id }))
        .status,
    ).toBe(204);
    const view = await moneyOf(owner);
    expect(view.loans[0]).toMatchObject({ repaidTsh: 150_000, owedTsh: 1_350_000 });
    expect(view.loansOwedTsh).toBe(1_350_000);
    expect(view.added.map((a) => [a.what, a.who, a.amountTsh])).toContainEqual([
      "Loan repayment",
      "CRDB Bank",
      -150_000,
    ]);
    // A loan is money added, not income: it moves the cash, never the addedNet of own money.
    expect(view.addedNetTsh).toBe(0);
    expect(view.cashFlow.addedTsh).toBe(1_350_000);
  });

  test("a statement difference stays an issue until its cause is recorded", async () => {
    const { owner, bank, wallet } = await setUp();
    const upendo = await person("accountant", "upendo@example.com");
    const grace = await person("business_manager", "grace@example.com");
    const check = (c: Client, id: string, statementTsh: number, statementOn = today()) =>
      c.request("POST", `/api/money/accounts/${id}/checks`, { statementOn, statementTsh });
    expect((await check(grace, bank, 250_000)).status).toBe(403);
    expect((await check(upendo, bank, 250_000, "2026-07-31")).status).toBe(400);

    // It agrees: checked to that day.
    const agrees = (await check(upendo, bank, 250_000)).body as StatementCheckRecord;
    expect(agrees.differenceTsh).toBe(0);
    expect((await moneyOf(owner)).accounts.find((a) => a.id === bank)?.checkedTo).toBe(today());

    // The bank took 3,500 in charges: an issue, until it is recorded as a cost from the account.
    const short = (await check(upendo, bank, 246_500)).body as StatementCheckRecord;
    expect(short.differenceTsh).toBe(-3500);
    const open = async (c: Client) =>
      ((await c.request("GET", "/api/issues")).body as IssueList).issues.filter(
        (i) => i.status === "open" && i.kind === "statement_difference",
      );
    expect(await open(owner)).toHaveLength(1);
    expect((await open(upendo))[0]?.statement).toMatchObject({
      account: "CRDB current account",
      statementTsh: 246_500,
      booksTsh: 250_000,
    });
    expect(await open(grace)).toHaveLength(0);
    const cause = (c: Client, id: string, body: Record<string, unknown>) =>
      c.request("POST", `/api/money/checks/${id}/cause`, body);
    expect((await cause(upendo, short.id, { cause: "missing" })).status).toBe(400);
    expect((await cause(upendo, short.id, { cause: "charge" })).status).toBe(204);
    expect((await cause(upendo, short.id, { cause: "charge" })).status).toBe(404);
    expect(await open(owner)).toHaveLength(0);
    expect(await balanceOf(owner, bank)).toBe(246_500);
    const page = await pageOf(owner, bank);
    expect(page.moves[0]?.what).toMatch(/^Charges on CRDB current account, to /);
    // The charges stand with the check they explained: Correct and Void refuse them.
    const charges = await t.db.expense.findFirstOrThrow({
      where: { what: { startsWith: "Charges on" } },
    });
    expect(
      (await owner.request("POST", `/api/expenses/${charges.id}/void`, { reason: "Mistake" }))
        .status,
    ).toBe(409);
    expect((await moneyOf(owner)).accounts.find((a) => a.id === bank)?.checkedTo).toBe(today());
    // A cost dated on the statement day afterwards unchecks it: the books no longer say what it said.
    await owner.request("POST", "/api/expenses", {
      venueId: null,
      on: today(),
      category: "general",
      what: "Bank card fee",
      amountTsh: 1000,
      paid: "business",
      accountId: bank,
    });
    expect((await moneyOf(owner)).accounts.find((a) => a.id === bank)?.checkedTo).toBeNull();
    expect(page.checks[0]).toMatchObject({
      cause: "Charges, recorded as a cost",
      differenceTsh: -3500,
    });

    // Money in never recorded is found; a missing record is said in words.
    const more = (await check(owner, wallet, 2000)).body as StatementCheckRecord;
    expect((await cause(owner, more.id, { cause: "charge" })).status).toBe(204);
    expect(await balanceOf(owner, wallet)).toBe(2000);
    expect((await moneyOf(owner)).added[0]).toMatchObject({
      kind: "found",
      what: "Money in found on a statement",
      amountTsh: 2000,
    });
    const odd = (await check(owner, wallet, 2500)).body as StatementCheckRecord;
    expect(
      (await cause(owner, odd.id, { cause: "missing", note: "A transfer to the till" })).status,
    ).toBe(204);
    expect((await pageOf(owner, wallet)).checks[0]?.cause).toBe("A transfer to the till");

    // The audit log keeps the books' own entries from HashiNet's team.
    const audit = (await owner.request("GET", "/api/audit")).body as AuditList;
    expect(audit.entries.map((e) => e.action)).toContain("money_account.explain");
  });

  test("a movement belongs to Dar es Salaam's business day, not the server's", async () => {
    const { owner, wallet, cafe } = await setUp();
    // 21:30 UTC on 30 September is 00:30 on 1 October in Dar es Salaam.
    await t.db.payment.create({
      data: {
        provider: "mobile_money",
        status: "paid",
        paidAt: new Date("2026-09-30T21:30:00Z"),
        amountTsh: 1500,
        venueId: cafe,
        accountId: wallet,
      },
    });
    const page = await pageOf(owner, wallet);
    expect(page.moves[0]).toMatchObject({
      on: "2026-10-01",
      what: "Sales at Café",
      amountTsh: 1500,
    });
    const check = (statementOn: string) =>
      owner.request("POST", `/api/money/accounts/${wallet}/checks`, {
        statementOn,
        statementTsh: 0,
      });
    expect(((await check("2026-09-30")).body as StatementCheckRecord).booksTsh).toBe(0);
    expect(((await check("2026-10-01")).body as StatementCheckRecord).booksTsh).toBe(1500);
  });

  test("one difference at a time, and its cause books the difference as the books stand", async () => {
    const { owner, bank } = await setUp();
    const check = (statementTsh: number) =>
      owner.request("POST", `/api/money/accounts/${bank}/checks`, {
        statementOn: today(),
        statementTsh,
      });
    const first = (await check(246_500)).body as StatementCheckRecord;
    expect(first.differenceTsh).toBe(-3500);
    // A second check would count the same difference again.
    expect((await check(246_500)).status).toBe(409);
    // 1,000 of it is found meanwhile and recorded: the cause books what is left.
    await owner.request("POST", "/api/expenses", {
      venueId: null,
      on: today(),
      category: "general",
      what: "Bank card fee",
      amountTsh: 1000,
      paid: "business",
      accountId: bank,
    });
    // The account's page shows the difference as it stands: what is left to explain.
    const page = (await owner.request("GET", `/api/money/accounts/${bank}`))
      .body as MoneyAccountPage;
    expect(page.checks.find((c) => c.id === first.id)?.differenceTsh).toBe(-2500);
    expect(
      (await owner.request("POST", `/api/money/checks/${first.id}/cause`, { cause: "charge" }))
        .status,
    ).toBe(204);
    expect(await balanceOf(owner, bank)).toBe(246_500);
    expect((await moneyOf(owner)).accounts.find((a) => a.id === bank)?.checkedTo).toBe(today());
    expect((await check(246_500)).status).toBe(201);
  });

  test("HashiNet's invoice counts in the cash flow when it was paid, not for the month it bills", async () => {
    const { owner } = await setUp();
    const businessId = await testBusinessId(t.db);
    const month = today().slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 2, 1));
    const invoice = await t.db.invoice.create({
      data: {
        number: "INV-TEST-0001",
        businessId,
        kind: "monthly_fees",
        period: last,
        issuedAt: last,
        dueOn: last,
        totalTsh: 40_000,
        lines: { create: [{ position: 0, label: "Lodge", amountTsh: 40_000 }] },
      },
    });
    // Paid in part this month.
    await t.db.billPayment.create({
      data: {
        businessId,
        amountTsh: 25_000,
        receivedOn: new Date(`${today()}T00:00:00Z`),
        method: "mobile_money",
        allocations: { create: [{ invoiceId: invoice.id, amountTsh: 25_000 }] },
      },
    });
    const view = await moneyOf(owner);
    expect(view.cashFlow.costsTsh).toBe(25_000);
    expect(view.cashFlowSince.costsTsh).toBe(25_000);
  });

  test("a corrected cost counts once, a void one and one before the opening not at all; the runway", async () => {
    const { owner, bank } = await setUp();
    const businessId = await testBusinessId(t.db);
    const add = (what: string, amountTsh: number, on = today()) =>
      owner.request("POST", "/api/expenses", {
        venueId: null,
        on,
        category: "general",
        what,
        amountTsh,
        paid: "business",
        accountId: bank,
      });
    const idOf = async (what: string) =>
      (await t.db.expense.findFirstOrThrow({ where: { businessId, what } })).id;
    await add("Printer ink", 10_000);
    await owner.request("POST", `/api/expenses/${await idOf("Printer ink")}/correct`, {
      what: "Printer ink",
      category: "general",
      venueId: null,
      amountTsh: 12_000,
      reason: "The receipt says 12,000",
    });
    await add("Entered twice", 5_000);
    await owner.request("POST", `/api/expenses/${await idOf("Entered twice")}/void`, {
      reason: "Entered twice",
    });
    // Before the account's opening day: already in its opening balance.
    await t.db.expense.create({
      data: {
        businessId,
        what: "Before the books",
        category: "general",
        amountTsh: 7_000,
        on: new Date("2026-07-20T00:00:00Z"),
        bookedOn: new Date("2026-07-20T00:00:00Z"),
        paid: "business",
        accountId: bank,
      },
    });
    expect(await balanceOf(owner, bank)).toBe(250_000 - 12_000);

    // The last three whole months each paid 30,000 in costs, with no sales: the cash lasts that long.
    const [y, m] = today().split("-").map(Number);
    for (const back of [1, 2, 3]) {
      const on = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1 - back, 5));
      await t.db.expense.create({
        data: {
          businessId,
          what: `Rent ${back}`,
          category: "rent",
          amountTsh: 30_000,
          on,
          bookedOn: on,
          paid: "business",
          accountId: bank,
        },
      });
    }
    const view = await moneyOf(owner);
    expect(view.burnMonths).toHaveLength(3);
    expect(view.burnTsh).toBe(30_000);
    expect(view.cashTodayTsh).toBe(250_000 - 12_000 - 90_000);
    expect(view.runwayMonths).toBe(Math.floor((250_000 - 12_000 - 90_000) / 30_000));
  });
});
