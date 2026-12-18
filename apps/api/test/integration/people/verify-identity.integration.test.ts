import { describe, expect, test } from "bun:test";
import type { AccountList, VerifyCheck, VerifyState } from "@hashinet/types";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

async function staff(email: string, role: "admin" | "manager" | "operator"): Promise<Client> {
  await platformMember(t.db, { email, name: role, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

/** Neema owns Zuhura Café, with its Garden venue, and paid HashiNet TSh 45,000 last. */
async function neema() {
  const businessId = await testBusinessId(t.db, "Zuhura Café");
  await t.db.venue.create({
    data: { businessId, name: "Zuhura Garden", region: "Dar es Salaam", area: "Sinza" },
  });
  for (const [amountTsh, day] of [
    [30000, "2026-10-05"],
    [45000, "2026-11-04"],
  ] as const) {
    await t.db.billPayment.create({
      data: {
        businessId,
        amountTsh,
        receivedOn: new Date(`${day}T00:00:00Z`),
        method: "mobile_money",
      },
    });
  }
  return businessMember(t.db, {
    email: "neema@example.com",
    name: "Neema Mushi",
    role: "owner",
    businessId,
  });
}

describe("Verify identity", () => {
  test("says only how many matched; two are needed; the fourth check of the day is refused", async () => {
    const manager = await staff("manager@example.com", "manager");
    const { id } = await neema();
    const path = `/api/accounts/${id}/verify`;
    expect((await manager.request("GET", path)).body as VerifyState).toMatchObject({
      open: true,
      left: 3,
      last: null,
      needed: 2,
    });
    expect(await manager.request("POST", path, { name: "Zuhura" })).toMatchObject({ status: 400 });

    const both = await manager.request("POST", path, {
      name: "zuhura garden",
      paid: "TSh 45,000 on 4 Nov",
    });
    expect(both.body as VerifyCheck).toEqual({ matched: 2, needed: 2, left: 2 });
    // Nothing of the records reaches the reader.
    expect(JSON.stringify(both.body)).not.toMatch(/Zuhura|45000|Neema/);
    const one = await manager.request("POST", path, { name: "Bahari", paid: "45000" });
    expect((one.body as VerifyCheck).matched).toBe(1);
    // Guesses don't add up: a part of a name, or several amounts at once, match nothing.
    expect(
      (
        (await manager.request("POST", path, { name: "Zuhura", paid: "30000 or 45000" }))
          .body as VerifyCheck
      ).matched,
    ).toBe(0);

    expect(
      await manager.request("POST", path, { name: "Zuhura Café", paid: "45000" }),
    ).toMatchObject({
      status: 403,
      body: { code: "VERIFY_CLOSED" },
    });
    expect((await manager.request("GET", path)).body as VerifyState).toMatchObject({
      open: false,
      left: 0,
      last: { matched: 0 },
    });
    expect(await t.db.auditLog.count({ where: { action: "account.verify", targetId: id } })).toBe(
      3,
    );
  });

  test("checks sent at once still stop at three", async () => {
    const manager = await staff("manager@example.com", "manager");
    const { id } = await neema();
    const path = `/api/accounts/${id}/verify`;
    const sent = await Promise.all(
      Array.from({ length: 6 }, () =>
        manager.request("POST", path, { name: "Bahari", paid: "1000" }),
      ),
    );
    expect(sent.filter((r) => r.status === 200 || r.status === 201)).toHaveLength(3);
    expect(await t.db.auditLog.count({ where: { action: "account.verify", targetId: id } })).toBe(
      3,
    );
  });

  test("the admin and managers only, never themselves or anyone at or above them", async () => {
    const admin = await staff("admin@example.com", "admin");
    const manager = await staff("manager@example.com", "manager");
    const operator = await staff("operator@example.com", "operator");
    const { id } = await neema();
    expect((await operator.request("GET", `/api/accounts/${id}/verify`)).status).toBe(403);
    // Accounts says whom the reader may verify: the same reach as signing out.
    const rows = ((await manager.request("GET", "/api/accounts")).body as AccountList).accounts;
    const may = Object.fromEntries(rows.map((a) => [a.email, a.mayVerify]));
    expect(may).toMatchObject({
      "neema@example.com": true,
      "operator@example.com": true,
      "admin@example.com": false,
      "manager@example.com": false,
    });
    expect((await admin.request("GET", `/api/accounts/${id}/verify`)).status).toBe(200);
    const ids = new Map(
      (await t.db.user.findMany({ select: { id: true, email: true } })).map((u) => [u.email, u.id]),
    );
    expect(
      (await manager.request("GET", `/api/accounts/${ids.get("manager@example.com")}/verify`))
        .status,
    ).toBe(403);
    expect(
      (await manager.request("GET", `/api/accounts/${ids.get("admin@example.com")}/verify`)).status,
    ).toBe(403);
  });

  test("someone with too little on record is confirmed by a call instead", async () => {
    const admin = await staff("admin@example.com", "admin");
    const hamisi = await platformMember(t.db, {
      email: "hamisi@example.com",
      name: "Hamisi Juma",
      role: "operator",
    });
    expect(
      (await admin.request("GET", `/api/accounts/${hamisi.id}/verify`)).body as VerifyState,
    ).toMatchObject({
      open: false,
      why: expect.stringContaining("only on HashiNet's team"),
    });
    const fresh = await businessMember(t.db, {
      email: "baraka@example.com",
      name: "Baraka",
      role: "owner",
      businessId: await testBusinessId(t.db, "Baraka Lodge"),
    });
    expect(
      (await admin.request("GET", `/api/accounts/${fresh.id}/verify`)).body as VerifyState,
    ).toMatchObject({
      open: false,
      why: expect.stringContaining("Call them back"),
    });
    expect(
      (
        await admin.request("POST", `/api/accounts/${fresh.id}/verify`, {
          name: "Baraka Lodge",
          paid: "1",
        })
      ).status,
    ).toBe(403);
  });
});
