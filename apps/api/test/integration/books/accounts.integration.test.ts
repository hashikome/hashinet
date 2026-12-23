import { describe, expect, test } from "bun:test";
import type { AuditList, MoneyAccountList, PaymentWayList } from "@hashinet/types";
import { browser, type Client, enrollAuthenticatorFor, signIn, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, sellingVenue } from "../people.js";

const t = useTestDatabase();
const api = useApi();

type Role = "owner" | "business_manager" | "accountant" | "venue_manager" | "venue_operator";
async function person(role: Role, email: string, venueIds: string[] = []): Promise<Client> {
  await businessMember(t.db, { email, name: email.split("@")[0] ?? email, role, venueIds });
  const c = browser(api);
  if (role === "venue_operator") await signIn(api, c, email);
  else await enrollAuthenticatorFor(api, c, email);
  return c;
}

const WALLET = {
  name: "M-Pesa business wallet",
  kind: "mobile_money_wallet",
  provider: "M-Pesa",
  number: "0754 100 200",
  holder: "NEEMA HOSPITALITY",
  openingTsh: 150_000,
  openingOn: "2026-08-01",
};
const accountsOf = (body: unknown) => (body as MoneyAccountList).accounts;

describe("a business's accounts (Finance › Accounts)", () => {
  test("the owner adds them; whoever keeps the whole business's books reads them; recorded in the Audit log", async () => {
    const owner = await person("owner", "neema@example.com");
    const added = await owner.request("POST", "/api/money-accounts", WALLET);
    expect(added.status).toBe(201);
    expect(accountsOf(added.body)).toMatchObject([
      {
        name: WALLET.name,
        kind: "mobile_money_wallet",
        openingTsh: 150_000,
        openingOn: "2026-08-01",
        waysLanding: [],
      },
    ]);
    const [wallet] = accountsOf(added.body);
    await owner.request("POST", "/api/payment-ways", {
      kind: "lipa_namba",
      provider: "M-Pesa",
      number: "5123 4567",
      name: "NEEMA HOSPITALITY",
      label: "Lodge reception",
      accountId: wallet?.id,
    });

    const grace = await person("business_manager", "grace@example.com");
    const upendo = await person("accountant", "upendo@example.com");
    for (const reader of [grace, upendo]) {
      const listed = await reader.request("GET", "/api/money-accounts");
      expect(accountsOf(listed.body)).toMatchObject([
        { name: WALLET.name, waysLanding: ["Lodge reception"] },
      ]);
      // Accounts also lists the ways to be paid, and where each lands.
      const ways = await reader.request("GET", "/api/payment-ways");
      expect(ways.status).toBe(200);
      expect((ways.body as { ways: unknown[] }).ways).toMatchObject([
        { label: "Lodge reception", account: { id: wallet?.id, name: WALLET.name } },
      ]);
      // The owner keeps the big ones: only they add accounts and ways to be paid.
      expect(
        (await reader.request("POST", "/api/money-accounts", { ...WALLET, name: "Another" }))
          .status,
      ).toBe(403);
    }
    const audit = await t.db.auditLog.findMany({ where: { action: "money_account.create" } });
    expect(audit).toHaveLength(1);
  });

  test("a venue manager, an operator and HashiNet's team never see them, nor their Audit log rows", async () => {
    const owner = await person("owner", "neema@example.com");
    const [wallet] = accountsOf((await owner.request("POST", "/api/money-accounts", WALLET)).body);
    // A way landing in it names the account in its own Audit log row.
    await owner.request("POST", "/api/payment-ways", {
      kind: "mobile_number",
      label: "Lodge reception",
      accountId: wallet?.id,
    });
    const venue = await t.db.venue.create({
      data: {
        businessId: (await t.db.business.findFirstOrThrow()).id,
        name: "Kijiwe Café",
        region: "Mwanza",
        area: "Kirumba",
      },
    });
    const daudi = await person("venue_manager", "daudi@example.com", [venue.id]);
    const musa = await person("venue_operator", "musa@example.com", [venue.id]);
    for (const c of [daudi, musa]) {
      expect((await c.request("GET", "/api/money-accounts")).status).toBe(403);
    }
    // The venue manager reads the ways to choose one, but not where their money lands.
    const ways = (await daudi.request("GET", "/api/payment-ways")).body as PaymentWayList;
    expect(ways.ways.length).toBe(1);
    expect(ways.ways.every((w) => w.account === null)).toBe(true);
    const owners = (await owner.request("GET", "/api/payment-ways")).body as PaymentWayList;
    expect(owners.ways[0]?.account?.name).toBe(WALLET.name);
    // Even rows a venue manager can see, such as those of someone who later works at their venue,
    // never show them the books: keyed on reading the accounts, not on the scope.
    const ownerMembership = await t.db.membership.findFirstOrThrow({ where: { role: "owner" } });
    await t.db.membershipVenue.create({
      data: { membershipId: ownerMembership.id, venueId: venue.id },
    });
    const daudis = (await daudi.request("GET", "/api/audit")).body as AuditList;
    const daudisWay = daudis.entries.find((e) => e.action === "payment_way.create");
    expect(daudisWay?.change?.after).toBeDefined();
    expect(daudisWay?.change?.after).not.toHaveProperty("account");
    expect(daudis.entries.some((e) => e.action.startsWith("money_account."))).toBe(false);
    await platformMember(t.db, { email: "paul@example.com", name: "Paul", role: "admin" });
    const paul = browser(api);
    await enrollAuthenticatorFor(api, paul, "paul@example.com");
    expect((await paul.request("GET", "/api/money-accounts")).status).toBe(403);
    // The platform's Audit log leaves out a business's books (workspace business-money.md, 9).
    const theirs = (await paul.request("GET", "/api/audit")).body as AuditList;
    const ours = async () => (await owner.request("GET", "/api/audit")).body as AuditList;
    expect(theirs.entries.some((e) => e.action.startsWith("money_account."))).toBe(false);
    // A way's row shows them what is read out, never the account it lands in.
    const wayRow = theirs.entries.find((e) => e.action === "payment_way.create");
    expect(wayRow?.change?.after).toBeDefined();
    expect(wayRow?.change?.after).not.toHaveProperty("account");
    const ownWayRow = ours().then((l) => l.entries.find((e) => e.action === "payment_way.create"));
    expect((await ownWayRow)?.change?.after).toHaveProperty("account", WALLET.name);
    expect((await ours()).entries.some((e) => e.action === "money_account.create")).toBe(true);
  });

  test("each account says what it needs", async () => {
    const owner = await person("owner", "neema@example.com");
    const post = (a: unknown) => owner.request("POST", "/api/money-accounts", a);
    // Guests pay to a wallet or a bank account: its provider, number and name are needed.
    for (const key of ["provider", "number", "holder"]) {
      const res = await post({ ...WALLET, [key]: "" });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ details: { [key]: "is required" } });
    }
    expect((await post({ ...WALLET, openingTsh: -1 })).status).toBe(400);
    expect((await post({ ...WALLET, openingTsh: 10.5 })).status).toBe(400);
    expect((await post({ ...WALLET, openingOn: "2999-01-01" })).body).toMatchObject({
      details: { openingOn: "can't be in the future" },
    });
    // A cash box needs no number; names are one per business.
    expect(
      (
        await post({
          name: "Lodge cash box",
          kind: "cash_box",
          openingTsh: 0,
          openingOn: "2026-08-01",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await post({
          name: "Lodge cash box",
          kind: "cash_box",
          openingTsh: 0,
          openingOn: "2026-08-01",
        })
      ).status,
    ).toBe(409);
  });
});

describe("the accountant", () => {
  test("reads the sales and the reports, never sells or refunds, and protects their sign-in", async () => {
    const owner = await person("owner", "neema@example.com");
    const venue = await t.db.venue.create({
      data: {
        businessId: (await t.db.business.findFirstOrThrow()).id,
        name: "Kijiwe Café",
        region: "Mwanza",
        area: "Kirumba",
      },
    });
    await sellingVenue(t.db, venue.id);
    const upendo = await person("accountant", "upendo@example.com");
    expect((await upendo.request("GET", "/api/payments")).status).toBe(200);
    expect((await upendo.request("GET", "/api/audit")).status).toBe(200);
    const pkg = await t.db.package.create({
      data: {
        businessId: venue.businessId,
        name: "Day",
        durationMinutes: 1440,
        downloadSpeedMbps: 5,
        priceTsh: "1000",
      },
    });
    const sale = { venueId: venue.id, packageId: pkg.id, method: "cash", phone: null };
    expect((await upendo.request("POST", "/api/sales", sale)).status).toBe(403);
    expect((await owner.request("POST", "/api/sales", sale)).status).toBe(201);
    const me = (await upendo.request("GET", "/api/me")).body as {
      active: { capabilities: string[] };
    };
    expect(me.active.capabilities).toEqual(
      expect.arrayContaining([
        "payment.read",
        "books.read",
        "money_account.read",
        "billing.read",
        "analytics.read",
      ]),
    );
    expect(me.active.capabilities).not.toEqual(expect.arrayContaining(["sale.record"]));
    expect(me.active.capabilities.includes("voucher.refund")).toBe(false);
    expect(me.active.capabilities.includes("team.read")).toBe(false);
  });

  test("only the owner invites one", async () => {
    const owner = await person("owner", "neema@example.com");
    const grace = await person("business_manager", "grace@example.com");
    const invite = { email: "upendo@example.com", role: "accountant" };
    expect((await grace.request("POST", "/api/team/invitations", invite)).status).toBe(403);
    expect((await owner.request("POST", "/api/team/invitations", invite)).status).toBe(201);
  });
});
