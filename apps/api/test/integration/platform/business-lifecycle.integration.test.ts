import { describe, expect, test } from "bun:test";
import type { Me } from "@hashinet/types";
import { browser, type Client, enrollAuthenticatorFor, signIn, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

const DAY = 86_400_000;

async function confirmed(email: string): Promise<Client> {
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

/** A business with its owner and a business manager, both signed in with an authenticator app. */
async function zuhura() {
  const businessId = await testBusinessId(t.db, "Zuhura Café");
  const neema = await businessMember(t.db, {
    email: "neema@example.com",
    name: "Neema",
    role: "owner",
    businessId,
  });
  const grace = await businessMember(t.db, {
    email: "grace@example.com",
    name: "Grace",
    role: "business_manager",
    businessId,
  });
  return {
    businessId,
    neema,
    grace,
    owner: await confirmed("neema@example.com"),
    manager: await confirmed("grace@example.com"),
  };
}

const business = (id: string) => t.db.business.findUniqueOrThrow({ where: { id } });

describe("closing a business", () => {
  test("its owner closes it after Confirm it's you, typing its name; its team then reaches only Account", async () => {
    const z = await zuhura();
    // Confirm it's you lapsed: refused until it's done again.
    await t.db.session.updateMany({
      where: { user: { email: "neema@example.com" } },
      data: { changesUntil: new Date(Date.now() - 1000) },
    });
    expect(
      await z.owner.request("POST", "/api/business/close", { name: "Zuhura Café" }),
    ).toMatchObject({
      status: 410,
      body: { code: "CONFIRM_REQUIRED" },
    });
    z.owner = await confirmed("neema@example.com");
    expect(
      (await z.manager.request("POST", "/api/business/close", { name: "Zuhura Café" })).status,
    ).toBe(403);
    expect(await z.owner.request("POST", "/api/business/close", { name: "Zuhura" })).toMatchObject({
      status: 409,
      body: { code: "NAME_MISMATCH" },
    });

    expect(
      (await z.owner.request("POST", "/api/business/close", { name: " zuhura café " })).status,
    ).toBe(204);
    const closed = await business(z.businessId);
    expect(closed.status).toBe("closed");
    expect(Math.abs((closed.deletesAt?.getTime() ?? 0) - (Date.now() + 30 * DAY))).toBeLessThan(
      60_000,
    );

    for (const c of [z.owner, z.manager]) {
      expect(await c.request("GET", "/api/team")).toMatchObject({
        status: 403,
        body: { code: "BUSINESS_CLOSED" },
      });
      const me = (await c.request("GET", "/api/me")).body as Me;
      expect(me.active.business?.closed).toMatchObject({ byOwner: "Neema" });
    }
    expect(await t.db.auditLog.count({ where: { action: "business.close" } })).toBe(1);
  });

  test("an invitation to a closed business can't be accepted", async () => {
    const z = await zuhura();
    await t.db.invitation.create({
      data: {
        email: "new@example.com",
        scope: "business",
        businessId: z.businessId,
        role: "business_manager",
        expiresAt: new Date(Date.now() + DAY),
      },
    });
    await z.owner.request("POST", "/api/business/close", { name: "Zuhura Café" });
    await businessMember(t.db, {
      email: "new@example.com",
      name: "New",
      role: "venue_operator",
      businessId: await testBusinessId(t.db, "Bahari Lodge"),
    });
    const invitee = browser(api);
    await signIn(api, invitee, "new@example.com");
    expect((await invitee.request("GET", "/api/invitations/mine")).body).toEqual([]);
  });
});

describe("archiving and restoring", () => {
  test("the admin archives with a reason, and restores it as it was", async () => {
    const z = await zuhura();
    await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const admin = await confirmed("admin@example.com");
    await platformMember(t.db, { email: "manager@example.com", name: "Daudi", role: "manager" });
    const staff = await confirmed("manager@example.com");
    const path = `/api/businesses/${z.businessId}`;

    expect(
      (await staff.request("POST", `${path}/archive`, { name: "Zuhura Café", reason: "x" })).status,
    ).toBe(403);
    expect(
      (await admin.request("POST", `${path}/archive`, { name: "Zuhura Café", reason: " " })).status,
    ).toBe(400);
    expect(
      (
        await admin.request("POST", `${path}/archive`, {
          name: "Zuhura Café",
          reason: "Contract ended",
        })
      ).status,
    ).toBe(204);
    expect(await business(z.businessId)).toMatchObject({
      status: "closed",
      closedReason: "Contract ended",
    });
    const me = (await z.manager.request("GET", "/api/me")).body as Me;
    expect(me.active.business?.closed).toMatchObject({ byOwner: null });

    expect((await admin.request("POST", `${path}/restore`)).status).toBe(204);
    expect(await business(z.businessId)).toMatchObject({ status: "active", deletesAt: null });
    expect((await z.manager.request("GET", "/api/team")).status).toBe(200);
    const actions = (await t.db.auditLog.findMany()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["business.archive", "business.restore"]));
  });

  test("a business whose owner has left since it closed can't be restored", async () => {
    const z = await zuhura();
    await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const admin = await confirmed("admin@example.com");
    await z.owner.request("POST", "/api/business/close", { name: "Zuhura Café" });
    // Closed, it no longer holds its owner: Neema may leave.
    expect((await z.owner.request("POST", "/api/me/leave")).status).toBe(204);
    expect(await admin.request("POST", `/api/businesses/${z.businessId}/restore`)).toMatchObject({
      status: 409,
      body: { code: "NO_OWNER" },
    });
  });
});

describe("handing a business over", () => {
  test("only while suspended; the member becomes its owner and its owner a business manager", async () => {
    const z = await zuhura();
    await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const admin = await confirmed("admin@example.com");
    const path = `/api/businesses/${z.businessId}/hand-over`;
    expect(await admin.request("POST", path, { membershipId: z.grace.membershipId })).toMatchObject(
      {
        status: 409,
        body: { code: "NOT_SUSPENDED" },
      },
    );
    await t.db.business.update({ where: { id: z.businessId }, data: { access: "suspended" } });
    expect(await admin.request("POST", path, { membershipId: z.neema.membershipId })).toMatchObject(
      {
        status: 409,
        body: { code: "NOT_A_MEMBER" },
      },
    );
    expect((await admin.request("POST", path, { membershipId: z.grace.membershipId })).status).toBe(
      204,
    );
    const role = async (id: string) =>
      (await t.db.membership.findUniqueOrThrow({ where: { id } })).role;
    expect(await role(z.grace.membershipId)).toBe("owner");
    expect(await role(z.neema.membershipId)).toBe("business_manager");
    expect(await business(z.businessId)).toMatchObject({ access: "suspended" });
    expect(await t.db.auditLog.count({ where: { action: "business.hand_over" } })).toBe(1);
  });
});
