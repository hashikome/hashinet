import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AuditList,
  CashView,
  ExpenseList,
  IssueList,
  MoneyAccountList,
  ReceiptUpload,
  TeamList,
} from "@hashinet/types";
import sharp from "sharp";
import { browser, type Client, enrollAuthenticatorFor, signIn, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, sellingVenue, testBusinessId } from "../people.js";

const t = useTestDatabase();
const FILES = join(tmpdir(), `hashinet-receipts-${Date.now()}`);
const api = useApi({ FILE_STORE_DIR: FILES });

type Role = "owner" | "business_manager" | "accountant" | "venue_manager" | "venue_operator";
async function person(role: Role, email: string, venueIds: string[] = []): Promise<Client> {
  const name = (email.split("@")[0] ?? email).replace(/^./, (c) => c.toUpperCase());
  await businessMember(t.db, { email, name: `${name} Test`, role, venueIds });
  const c = browser(api);
  if (role === "venue_operator") await signIn(api, c, email);
  else await enrollAuthenticatorFor(api, c, email);
  return c;
}

/** Neema owns the test business: a bank account, two selling venues and a 1,500 package. */
async function setUp() {
  const businessId = await testBusinessId(t.db);
  const owner = await person("owner", "neema@example.com");
  await owner.request("POST", "/api/money-accounts", {
    name: "CRDB current account",
    kind: "bank_account",
    provider: "CRDB Bank",
    number: "0150 3381 4420",
    holder: "NEEMA HOSPITALITY LTD",
    openingTsh: 0,
    openingOn: "2026-08-01",
  });
  const bank =
    ((await owner.request("GET", "/api/money-accounts")).body as MoneyAccountList).accounts[0]
      ?.id ?? "";
  const venue = (name: string) =>
    t.db.venue.create({ data: { businessId, name, region: "Mwanza", area: "Kirumba" } });
  const cafe = await venue("Café");
  const lodge = await venue("Lodge");
  await sellingVenue(t.db, cafe.id);
  await sellingVenue(t.db, lodge.id);
  const pkg = await t.db.package.create({
    data: {
      businessId,
      name: "1 day",
      durationMinutes: 1440,
      downloadSpeedMbps: 10,
      priceTsh: 1500,
    },
  });
  const sell = async (c: Client, venueId: string, times = 1) => {
    for (let i = 0; i < times; i++) {
      const sold = await c.request("POST", "/api/sales", {
        venueId,
        packageId: pkg.id,
        method: "cash",
      });
      expect(sold.status).toBe(201);
    }
  };
  return { owner, bank, cafe: cafe.id, lodge: lodge.id, sell };
}

const cashOf = async (c: Client) => (await c.request("GET", "/api/cash")).body as CashView;
const idOf = async (email: string) =>
  (
    await t.db.membership.findFirstOrThrow({
      where: { user: { email } },
      select: { id: true },
    })
  ).id;
const kindsOf = async (c: Client) =>
  ((await c.request("GET", "/api/issues")).body as IssueList).issues
    .filter((i) => i.status === "open")
    .map((i) => i.kind);

// Each photo its own, as two receipts are: a receipt's file is named by what it shows.
let shot = 0;
const photo = async () =>
  new Uint8Array(
    await sharp({
      create: {
        width: 900,
        height: 1400,
        channels: 3,
        background: { r: 255, g: 255, b: (shot++ * 41) % 256 },
      },
    })
      .withExif({ IFD0: { Copyright: "where-it-was-taken" } })
      .jpeg()
      .toBuffer(),
  );
async function receipt(c: Client): Promise<string> {
  const reply = await c.requestWith("POST", "/api/cash/receipts", await photo(), {
    Origin: "http://localhost:3006",
    "Content-Type": "application/octet-stream",
  });
  expect(reply.status).toBe(201);
  return (reply.body as ReceiptUpload).receiptKey;
}

describe("cash in people's hands", () => {
  test("stays with whoever took it until it is handed over and counted; a short count stays the giver's", async () => {
    const { owner, bank, cafe, sell } = await setUp();
    const grace = await person("business_manager", "grace@example.com");
    const musa = await person("venue_operator", "musa@example.com", [cafe]);
    await sell(musa, cafe, 3);
    // A sale from days ago is still in their hands: cash is held across days, not for a day.
    const earlier = await t.db.payment.findFirstOrThrow({ where: { venueId: cafe } });
    await t.db.payment.update({
      where: { id: earlier.id },
      data: { paidAt: new Date(Date.now() - 3 * 86_400_000) },
    });
    expect((await cashOf(musa)).me).toMatchObject({ heldTsh: 4500, freeTsh: 4500 });

    const graceId = await idOf("grace@example.com");
    const hand = (c: Client, body: Record<string, unknown>) =>
      c.request("POST", "/api/cash/handovers", body);
    expect((await hand(musa, { toId: graceId, amountTsh: 5000 })).status).toBe(400);
    expect((await hand(musa, { toId: graceId, amountTsh: 4000 })).status).toBe(204);
    // Handed, not counted: still Musa's, and not his to hand over again.
    expect((await cashOf(musa)).me).toMatchObject({
      heldTsh: 4500,
      handedOutTsh: 4000,
      freeTsh: 500,
      state: "handed_out",
      handedTo: "Grace Test",
    });
    expect((await hand(musa, { toId: graceId, amountTsh: 600 })).status).toBe(400);
    // An operator hands cash to a person, never into an account.
    expect((await hand(musa, { accountId: bank, amountTsh: 100 })).status).toBe(400);

    // Grace alone counts it: the issue is hers, never the owner's.
    expect(await kindsOf(grace)).toContain("cash_to_count");
    expect(await kindsOf(owner)).not.toContain("cash_to_count");
    const [waiting] = (await cashOf(grace)).toCount;
    expect(waiting).toMatchObject({ from: "Musa Test", amountTsh: 4000 });
    const count = (c: Client, got: number) =>
      c.request("POST", `/api/cash/handovers/${waiting?.id}/count`, { gotTsh: got });
    expect((await count(owner, 4000)).status).toBe(404);
    expect((await count(grace, 4500)).status).toBe(400);
    expect((await count(grace, 3500)).status).toBe(204);
    expect((await count(grace, 3500)).status).toBe(404);

    // What arrived moved; the 500 short stays with Musa until the owner settles it.
    expect((await cashOf(grace)).me?.heldTsh).toBe(3500);
    expect((await cashOf(musa)).me).toMatchObject({ heldTsh: 1000, freeTsh: 1000, state: "short" });
    expect(await kindsOf(grace)).not.toContain("cash_to_count");
    expect(await kindsOf(owner)).toContain("cash_short");
    expect(await kindsOf(grace)).not.toContain("cash_short");
    const short = (await cashOf(owner)).people?.find((p) => p.name === "Musa Test")?.short;
    expect(short).toMatchObject({ shortTsh: 500 });

    // Writing it off is a General cost paid from Musa's cash; only the owner settles.
    const settle = (c: Client, how: string) =>
      c.request("POST", `/api/cash/handovers/${short?.handoverId}/settle`, { how });
    expect((await settle(grace, "write_off")).status).toBe(403);
    expect((await settle(owner, "write_off")).status).toBe(204);
    expect((await settle(owner, "recover")).status).toBe(404);
    expect((await cashOf(musa)).me).toMatchObject({ heldTsh: 500, state: "holding" });
    expect(await kindsOf(owner)).not.toContain("cash_short");
    const lines = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines;
    const lost = lines.find((l) => l.what.startsWith("Cash short in Musa Test's handover"));
    expect(lost).toMatchObject({ amountTsh: 500, category: "general", status: "paid" });
    expect(lost?.paidFrom).toMatchObject({ kind: "cash", who: "Musa Test" });
    // It settles the handover, so it is neither corrected nor voided.
    expect(
      (await owner.request("POST", `/api/expenses/${lost?.id}/void`, { reason: "Found it" }))
        .status,
    ).toBe(409);
  });

  test("recovered, the short stays the giver's to bring; paid into an account, it is counted at once", async () => {
    const { owner, bank, cafe, sell } = await setUp();
    const grace = await person("business_manager", "grace@example.com");
    const musa = await person("venue_operator", "musa@example.com", [cafe]);
    await sell(musa, cafe, 2);
    await musa.request("POST", "/api/cash/handovers", {
      toId: await idOf("grace@example.com"),
      amountTsh: 3000,
    });
    const [waiting] = (await cashOf(grace)).toCount;
    await grace.request("POST", `/api/cash/handovers/${waiting?.id}/count`, { gotTsh: 2000 });
    const short = (await cashOf(owner)).people?.find((p) => p.name === "Musa Test")?.short;
    expect(
      (
        await owner.request("POST", `/api/cash/handovers/${short?.handoverId}/settle`, {
          how: "recover",
        })
      ).status,
    ).toBe(204);
    expect((await cashOf(musa)).me).toMatchObject({ heldTsh: 1000, freeTsh: 1000 });

    // Grace banks what she holds: nothing waits to be counted, and it leaves her cash.
    expect(
      (await grace.request("POST", "/api/cash/handovers", { accountId: bank, amountTsh: 2000 }))
        .status,
    ).toBe(204);
    expect((await cashOf(grace)).me).toMatchObject({ heldTsh: 0, handedOutTsh: 0 });
    const moves = (await cashOf(owner)).movements ?? [];
    expect(moves.map((m) => m.what)).toContain("Paid into CRDB current account");
    expect(moves.map((m) => m.what)).toContain("Handed to Grace Test, TSh 1,000 short");
  });

  test("a small cost is paid from cash with its receipt; above the limit it waits for a manager at that venue", async () => {
    const { owner, cafe, lodge, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    const asha = await person("venue_manager", "asha@example.com", [lodge]);
    const musa = await person("venue_operator", "musa@example.com", [cafe]);
    await sell(musa, cafe, 10);
    const pay = async (c: Client, amountTsh: number, key: string | null = null) =>
      c.request("POST", "/api/cash/costs", {
        what: "Receipt printer paper",
        category: "general",
        venueId: cafe,
        amountTsh,
        receiptKey: key ?? (await receipt(c)),
      });

    // A photo over 5 MB is refused before it is read: the phone makes it small first.
    const huge = await musa.requestWith(
      "POST",
      "/api/cash/receipts",
      new Uint8Array(5 * 1024 * 1024 + 1),
      { Origin: "http://localhost:3006", "Content-Type": "application/octet-stream" },
    );
    expect(huge.status).toBe(413);

    // Only what they hold, with a photo they took.
    expect((await pay(musa, 16_000)).status).toBe(400);
    const ownersPhoto = await receipt(owner);
    expect((await pay(musa, 6000, ownersPhoto)).status).toBe(400);
    expect((await pay(musa, 6000, "receipts/not-a-key.webp")).status).toBe(400);
    const musaPhoto = await receipt(musa);
    const paid = await pay(musa, 6000, musaPhoto);
    expect(paid.status).toBe(201);
    expect(paid.body).toEqual({ waiting: false });
    expect((await cashOf(musa)).me).toMatchObject({ heldTsh: 9000, freeTsh: 9000 });
    // One photo, one cost.
    expect((await pay(musa, 1000, musaPhoto)).status).toBe(400);

    // In the books, paid from Musa's cash, its receipt readable by the books and by Musa, not by HashiNet.
    const line = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines.find(
      (l) => l.what === "Receipt printer paper",
    );
    expect(line).toMatchObject({ amountTsh: 6000, status: "paid", venue: { id: cafe } });
    const from = line?.paidFrom;
    expect(from?.kind).toBe("cash");
    const route = from?.kind === "cash" ? (from.receipt ?? "") : "";
    const image = await owner.request("GET", route);
    expect(image.status).toBe(200);
    // Kept as WebP, large enough to read, with the phone's metadata gone.
    const stored = await t.db.expense.findFirstOrThrow({
      where: { what: "Receipt printer paper" },
    });
    const meta = await sharp(join(FILES, stored.receiptKey ?? "")).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 900, height: 1400 });
    expect(meta.exif).toBeUndefined();
    expect((await musa.request("GET", route)).status).toBe(200);
    expect((await asha.request("GET", route)).status).toBe(404);
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const admin = browser(api);
    await enrollAuthenticatorFor(api, admin, "admin@example.com");
    expect((await admin.request("GET", route)).status).toBe(403);

    // Above the owner's limit it waits: kept back from Musa's cash, out of the books until approved.
    expect((await daudi.request("PUT", "/api/cash/limit", { pettyLimitTsh: 5000 })).status).toBe(
      403,
    );
    expect((await owner.request("PUT", "/api/cash/limit", { pettyLimitTsh: 5000 })).status).toBe(
      204,
    );
    const big = await pay(musa, 7000);
    expect(big.body).toEqual({ waiting: true });
    expect((await cashOf(musa)).me).toMatchObject({
      heldTsh: 9000,
      waitingCostsTsh: 7000,
      freeTsh: 2000,
    });
    expect(
      (
        await musa.request("POST", "/api/cash/handovers", {
          toId: await idOf("daudi@example.com"),
          amountTsh: 3000,
        })
      ).status,
    ).toBe(400);
    const lines = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines;
    expect(lines.filter((l) => l.what === "Receipt printer paper")).toHaveLength(1);

    // Daudi approves at the café; Asha, at the lodge, neither sees nor approves it; Musa can't.
    expect(await kindsOf(daudi)).toContain("cost_to_approve");
    expect(await kindsOf(asha)).not.toContain("cost_to_approve");
    const [waiting] = (await cashOf(daudi)).toApprove ?? [];
    expect(waiting).toMatchObject({ from: "Musa Test", amountTsh: 7000 });
    expect((await cashOf(asha)).toApprove).toEqual([]);
    const approve = (c: Client) => c.request("POST", `/api/cash/costs/${waiting?.id}/approve`);
    expect((await approve(musa)).status).toBe(403);
    expect((await approve(asha)).status).toBe(404);
    expect(
      (await owner.request("POST", `/api/expenses/${waiting?.id}/void`, { reason: "No" })).status,
    ).toBe(409);
    expect((await approve(daudi)).status).toBe(204);
    expect((await approve(daudi)).status).toBe(404);
    expect((await cashOf(musa)).me).toMatchObject({
      heldTsh: 2000,
      waitingCostsTsh: 0,
      freeTsh: 2000,
    });
    expect(await kindsOf(daudi)).not.toContain("cost_to_approve");

    // Voided, a cost gives its cash back to whoever paid it.
    const approved = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines.find(
      (l) => l.amountTsh === 7000,
    );
    expect(
      (await owner.request("POST", `/api/expenses/${approved?.id}/void`, { reason: "Twice" }))
        .status,
    ).toBe(204);
    expect((await cashOf(musa)).me?.heldTsh).toBe(9000);
  });

  test("a seller sees their own cash; a venue manager their venues' people; the accountant holds none", async () => {
    const { owner, cafe, lodge, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    const musa = await person("venue_operator", "musa@example.com", [cafe]);
    const juma = await person("venue_operator", "juma@example.com", [lodge]);
    const upendo = await person("accountant", "upendo@example.com");
    await sell(musa, cafe);
    await sell(juma, lodge, 2);

    const musaSees = await cashOf(musa);
    expect(musaSees.people).toBeNull();
    expect(musaSees.movements).toBeNull();
    expect(musaSees.toApprove).toBeNull();
    expect(musaSees.targets.map((x) => x.kind)).toEqual(["person", "person"]);
    expect((await cashOf(daudi)).people?.map((p) => p.name)).toEqual(["Musa Test"]);
    expect((await cashOf(owner)).people?.map((p) => p.name).sort()).toEqual([
      "Juma Test",
      "Musa Test",
    ]);
    const books = await cashOf(upendo);
    expect(books.me).toBeNull();
    expect(books.people).toHaveLength(2);
    expect((await upendo.request("POST", "/api/cash/costs", {})).status).toBe(403);

    // The log keeps what moved, with no person's name in it, and HashiNet's team never sees it.
    await musa.request("POST", "/api/cash/handovers", {
      toId: await idOf("daudi@example.com"),
      amountTsh: 1500,
    });
    const audit = (await owner.request("GET", "/api/audit")).body as AuditList;
    const handed = audit.entries.find((e) => e.action === "cash.hand_over");
    expect(JSON.stringify(handed?.change)).not.toMatch(/Daudi|Musa/);
  });

  test("the owner approves a cost from their own cash, and the books and the audit log say so", async () => {
    const { owner, cafe, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    await sell(owner, cafe, 10);
    expect((await owner.request("PUT", "/api/cash/limit", { pettyLimitTsh: 5000 })).status).toBe(
      204,
    );
    const paid = await owner.request("POST", "/api/cash/costs", {
      what: "Generator diesel",
      category: "general",
      venueId: cafe,
      amountTsh: 7000,
      receiptKey: await receipt(owner),
    });
    expect(paid.body).toEqual({ waiting: true });
    const [waiting] = (await cashOf(owner)).toApprove ?? [];
    expect(waiting).toMatchObject({ from: "Neema Test", amountTsh: 7000 });
    // Approved by someone else, it isn't self-approved.
    expect((await daudi.request("POST", `/api/cash/costs/${waiting?.id}/approve`)).status).toBe(
      204,
    );
    const line = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines.find(
      (l) => l.what === "Generator diesel",
    );
    expect(line?.paidFrom).toMatchObject({ kind: "cash", selfApproved: false });

    const own = await owner.request("POST", "/api/cash/costs", {
      what: "More diesel",
      category: "general",
      venueId: cafe,
      amountTsh: 6000,
      receiptKey: await receipt(owner),
    });
    expect(own.body).toEqual({ waiting: true });
    const mine = ((await cashOf(owner)).toApprove ?? []).find((c) => c.what === "More diesel");
    expect((await owner.request("POST", `/api/cash/costs/${mine?.id}/approve`)).status).toBe(204);
    const self = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines.find(
      (l) => l.what === "More diesel",
    );
    expect(self?.paidFrom).toMatchObject({ kind: "cash", selfApproved: true });
    const logged = await t.db.auditLog.findFirstOrThrow({
      where: { action: "expense.approve", targetId: mine?.id ?? "" },
    });
    expect(logged.change).toMatchObject({ after: { approved: "self-approved by the owner" } });
  });

  test("a cost from cash corrected above the limit is approved by whoever corrects it, never by its payer", async () => {
    const { owner, cafe, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    await sell(daudi, cafe, 20);
    const paid = await daudi.request("POST", "/api/cash/costs", {
      what: "Boda to the market",
      category: "transport",
      venueId: cafe,
      amountTsh: 15_000,
      receiptKey: await receipt(daudi),
    });
    expect(paid.body).toEqual({ waiting: false });
    const [line] = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines;
    const correct = (c: Client, amountTsh: number) =>
      c.request("POST", `/api/expenses/${line?.id}/correct`, {
        what: "Boda to the market",
        category: "transport",
        venueId: cafe,
        amountTsh,
        reason: "The receipt says more",
      });
    expect((await correct(daudi, 25_000)).status).toBe(400);
    // Nor by one who keeps the books but doesn't approve costs.
    const upendo = await person("accountant", "upendo@example.com");
    expect((await correct(upendo, 25_000)).status).toBe(400);
    expect((await correct(owner, 25_000)).status).toBe(204);
    const fixed = await t.db.expense.findFirstOrThrow({ where: { correctsId: line?.id } });
    expect(fixed.approvedById).toBe(await idOf("neema@example.com"));
    expect((await cashOf(daudi)).me?.heldTsh).toBe(30_000 - 25_000);
  });

  test("a venue manager reads their venues' movements; a corrected cost moves once; no one is asked to approve their own cost", async () => {
    const { owner, cafe, lodge, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    const asha = await person("venue_manager", "asha@example.com", [lodge]);
    const musa = await person("venue_operator", "musa@example.com", [cafe, lodge]);
    await sell(musa, cafe, 4);
    await sell(musa, lodge, 2);
    const pay = async (c: Client, venueId: string, what: string, amountTsh: number) =>
      c.request("POST", "/api/cash/costs", {
        what,
        category: "general",
        venueId,
        amountTsh,
        receiptKey: await receipt(c),
      });
    const soap = await pay(musa, lodge, "Soap for the lodge", 1000);
    expect(soap.body).toEqual({ waiting: false });
    expect((await pay(musa, cafe, "Sugar for the café", 2000)).body).toEqual({ waiting: false });

    // Each manager sees what Musa did at their own venue, never at the other.
    const whatOf = async (c: Client) => ((await cashOf(c)).movements ?? []).map((m) => m.what);
    const daudis = await whatOf(daudi);
    expect(daudis.filter((w) => w.startsWith("Sold"))).toHaveLength(4);
    expect(daudis).toContain("Sugar for the café");
    expect(daudis).not.toContain("Soap for the lodge");
    const ashas = await whatOf(asha);
    expect(ashas.filter((w) => w.startsWith("Sold"))).toHaveLength(2);
    expect(ashas).toContain("Soap for the lodge");
    expect(ashas).not.toContain("Sugar for the café");

    // Corrected the same day, a cost moves once, at what it is now.
    const sugar = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines.find(
      (l) => l.what === "Sugar for the café",
    );
    expect(
      (
        await owner.request("POST", `/api/expenses/${sugar?.id}/correct`, {
          what: "Sugar for the café",
          category: "general",
          venueId: cafe,
          amountTsh: 1500,
          reason: "The receipt says less",
        })
      ).status,
    ).toBe(204);
    const sugars = ((await cashOf(owner)).movements ?? []).filter(
      (m) => m.what === "Sugar for the café",
    );
    expect(sugars.map((m) => m.amountTsh)).toEqual([-1500]);
    // Raised within the limit, it keeps the approval it had: an accountant approves nothing.
    const upendo = await person("accountant", "upendo@example.com");
    const sugarNow = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines.find(
      (l) => l.what === "Sugar for the café",
    );
    expect(
      (
        await upendo.request("POST", `/api/expenses/${sugarNow?.id}/correct`, {
          what: "Sugar for the café",
          category: "general",
          venueId: cafe,
          amountTsh: 1800,
          reason: "Two receipts",
        })
      ).status,
    ).toBe(204);
    const raised = await t.db.expense.findFirstOrThrow({
      where: { what: "Sugar for the café", amountTsh: 1800 },
    });
    expect(raised.approvedById).not.toBe(await idOf("upendo@example.com"));

    // Daudi's own cost above the limit asks the owner, never Daudi himself.
    await sell(daudi, cafe, 50);
    expect((await pay(daudi, cafe, "A new kettle", 24_000)).body).toEqual({ waiting: true });
    expect(await kindsOf(daudi)).not.toContain("cost_to_approve");
    expect(await kindsOf(owner)).toContain("cost_to_approve");
    const asked = ((await owner.request("GET", "/api/issues")).body as IssueList).issues.find(
      (i) => i.kind === "cost_to_approve",
    );
    expect(asked?.holder).toBeNull();
  });

  test("a declined cost leaves the books out, frees its payer's cash, and tells them why", async () => {
    const { owner, cafe, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    const musa = await person("venue_operator", "musa@example.com", [cafe]);
    await sell(musa, cafe, 10);
    expect((await owner.request("PUT", "/api/cash/limit", { pettyLimitTsh: 5000 })).status).toBe(
      204,
    );
    await musa.request("POST", "/api/cash/costs", {
      what: "Plastic chairs",
      category: "general",
      venueId: cafe,
      amountTsh: 9000,
      receiptKey: await receipt(musa),
    });
    expect((await cashOf(musa)).me).toMatchObject({ waitingCostsTsh: 9000, freeTsh: 6000 });
    const [waiting] = (await cashOf(daudi)).toApprove ?? [];
    const decline = (c: Client, reason = "We have chairs in the store") =>
      c.request("POST", `/api/cash/costs/${waiting?.id}/decline`, { reason });
    // Not by its payer, and not without why.
    expect((await decline(musa)).status).toBe(403);
    expect((await decline(daudi, " ")).status).toBe(400);
    expect((await decline(daudi)).status).toBe(204);
    expect((await decline(daudi)).status).toBe(404);
    expect((await owner.request("POST", `/api/cash/costs/${waiting?.id}/approve`)).status).toBe(
      404,
    );

    // Musa's cash is free again; the cost is in no month; nobody is asked about it any more.
    const mine = await cashOf(musa);
    expect(mine.me).toMatchObject({ heldTsh: 15_000, waitingCostsTsh: 0, freeTsh: 15_000 });
    const lines = ((await owner.request("GET", "/api/expenses")).body as ExpenseList).lines;
    expect(lines.some((l) => l.what === "Plastic chairs")).toBe(false);
    expect(await kindsOf(daudi)).not.toContain("cost_to_approve");
    expect(mine.notices).toEqual([
      expect.objectContaining({
        kind: "declined",
        what: "Plastic chairs",
        amountTsh: 9000,
        who: "Daudi Test",
        reason: "We have chairs in the store",
      }),
    ]);
    // Only Musa dismisses it, once.
    const dismiss = (c: Client) =>
      c.request("POST", `/api/cash/notices/declined/${waiting?.id}/dismiss`);
    expect((await dismiss(daudi)).status).toBe(404);
    expect((await dismiss(musa)).status).toBe(204);
    expect((await dismiss(musa)).status).toBe(404);
    expect((await cashOf(musa)).notices).toEqual([]);
  });

  test("cash handed to someone who leaves before counting it goes back, unless a manager counts it first", async () => {
    const { owner, cafe, lodge, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    const asha = await person("venue_manager", "asha@example.com", [lodge]);
    const joseph = await person("venue_manager", "joseph@example.com", [cafe]);
    await sell(daudi, cafe, 10);
    const toJoseph = (amountTsh: number) =>
      daudi.request("POST", "/api/cash/handovers", {
        toId: josephId,
        amountTsh,
      });
    const josephId = await idOf("joseph@example.com");
    expect((await toJoseph(7000)).status).toBe(204);
    expect((await toJoseph(5000)).status).toBe(204);
    const [first, second] = (await cashOf(joseph)).toCount;

    // A manager counts the first in Joseph's place, and holds it since; not Daudi, who gave it, nor
    // Asha, whose venue Joseph doesn't work at.
    const daudiRow = ((await cashOf(owner)).people ?? []).find((p) => p.name === "Daudi Test");
    expect(daudiRow?.countFor).toEqual({ handoverId: first?.id ?? "", amountTsh: 7000 });
    expect(
      ((await cashOf(daudi)).people ?? []).find((p) => p.name === "Daudi Test")?.countFor,
    ).toBeNull();
    const countFor = (c: Client, id: string, gotTsh: number) =>
      c.request("POST", `/api/cash/handovers/${id}/count-for`, { gotTsh });
    expect((await countFor(daudi, first?.id ?? "", 7000)).status).toBe(404);
    expect((await countFor(asha, first?.id ?? "", 7000)).status).toBe(404);
    // Nor another venue manager at the café: only someone who outranks Joseph, as removing him asks.
    const baraka = await person("venue_manager", "baraka@example.com", [cafe]);
    expect((await countFor(baraka, first?.id ?? "", 7000)).status).toBe(404);
    expect(
      ((await cashOf(baraka)).people ?? []).find((p) => p.name === "Daudi Test")?.countFor,
    ).toBeNull();
    expect((await countFor(owner, first?.id ?? "", 7000)).status).toBe(204);
    expect((await cashOf(owner)).me).toMatchObject({ heldTsh: 7000 });

    // Removing Joseph says what goes back first; then the second, still uncounted, goes back to Daudi.
    const team = (await owner.request("GET", "/api/team")).body as TeamList;
    expect(team.members.find((m) => m.membershipId === josephId)?.uncounted).toEqual([
      { handoverId: second?.id, from: "Daudi Test", amountTsh: 5000 },
    ]);
    expect((await owner.request("DELETE", `/api/team/${josephId}`)).status).toBe(200);
    const back = await cashOf(daudi);
    expect(back.me).toMatchObject({ heldTsh: 8000, handedOutTsh: 0, freeTsh: 8000 });
    expect(back.notices).toEqual([
      expect.objectContaining({ kind: "returned", amountTsh: 5000, who: "Joseph Test" }),
    ]);
    const held = await t.db.cashHandover.findUniqueOrThrow({ where: { id: second?.id ?? "" } });
    expect(held).toMatchObject({ gotTsh: 0, settled: "returned" });
    expect(await kindsOf(owner)).not.toContain("cash_to_count");
    const moves = (await cashOf(owner)).movements ?? [];
    expect(moves.map((m) => m.what)).toEqual(
      expect.arrayContaining([
        "Handed to Joseph Test, counted by Neema Test for them",
        "Back from Joseph Test, who left before counting it",
      ]),
    );
    expect(
      (await daudi.request("POST", `/api/cash/notices/returned/${second?.id}/dismiss`)).status,
    ).toBe(204);
  });

  test("nobody hands cash to someone who has left or been deactivated", async () => {
    const { cafe, sell } = await setUp();
    const daudi = await person("venue_manager", "daudi@example.com", [cafe]);
    await person("venue_manager", "joseph@example.com", [cafe]);
    await sell(daudi, cafe, 10);
    const josephId = await idOf("joseph@example.com");
    await t.db.user.update({
      where: { email: "joseph@example.com" },
      data: {
        state: "leaving",
        stateSince: new Date(),
        deletesAt: new Date(Date.now() + 30 * 86_400_000),
      },
    });
    const targets = (await cashOf(daudi)).targets;
    expect(targets.map((x) => x.name)).not.toContain("Joseph Test");
    expect(
      (await daudi.request("POST", "/api/cash/handovers", { toId: josephId, amountTsh: 1000 }))
        .status,
    ).toBe(400);
  });
});
