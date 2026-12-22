import { describe, expect, test } from "bun:test";
import type { BusinessDetail, BusinessList, Me } from "@hashinet/types";
import { businessDayOf } from "../../../src/core/time/business-day.js";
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
const detail = async (c: Client, id: string) =>
  (await c.request("GET", `/api/businesses/${id}`)).body as BusinessDetail;

describe("closing a business", () => {
  test("its owner closes it after Confirm it's you, typing its name; its team then reaches only Account", async () => {
    const z = await zuhura();
    // Confirm it's you lapsed: refused until it's done again; a mistyped name is said before that.
    await t.db.session.updateMany({
      where: { user: { email: "neema@example.com" } },
      data: { changesUntil: new Date(Date.now() - 1000) },
    });
    expect(await z.owner.request("POST", "/api/business/close", { name: "Zuhura" })).toMatchObject({
      status: 409,
      body: { code: "NAME_MISMATCH" },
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
    // Everyone on its team hears, the owner included.
    for (const to of ["neema@example.com", "grace@example.com"]) {
      const mail = await api.email.waitFor(to, /^Zuhura Café is closed$/);
      expect(mail.text).toContain("Neema closed Zuhura Café on HashiNet.");
    }
  });

  test("someone with another workspace goes to it from the closed page", async () => {
    const z = await zuhura();
    const bahari = await testBusinessId(t.db, "Bahari Lodge");
    const other = await t.db.membership.create({
      data: { userId: z.grace.id, scope: "business", businessId: bahari, role: "business_manager" },
    });
    expect(
      (await z.owner.request("POST", "/api/business/close", { name: "Zuhura Café" })).status,
    ).toBe(204);
    const me = (await z.manager.request("GET", "/api/me")).body as Me;
    expect(me.active.business?.closed).not.toBeNull();
    expect(
      (await z.manager.request("POST", "/api/me/membership", { membershipId: other.id })).status,
    ).toBeLessThan(300);
    expect((await z.manager.request("GET", "/api/team")).status).toBe(200);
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
    const told = await api.email.waitFor(
      "grace@example.com",
      /^HashiNet's team closed Zuhura Café$/,
    );
    expect(told.text).toContain("> Contract ended");
    expect(await business(z.businessId)).toMatchObject({
      status: "closed",
      closedReason: "Contract ended",
    });
    const me = (await z.manager.request("GET", "/api/me")).body as Me;
    expect(me.active.business?.closed).toMatchObject({ byOwner: null });
    // Its page says who archived it, why and when it goes; only the admin restores it.
    expect(await detail(admin, z.businessId)).toMatchObject({
      closed: { by: "Paul", byOwner: false, reason: "Contract ended" },
      lifecycle: { mayArchive: false, mayRestore: true, restoreRefused: null, mayHandOver: false },
    });
    expect((await detail(staff, z.businessId)).lifecycle).toMatchObject({
      mayArchive: false,
      mayRestore: false,
    });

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
    expect((await detail(admin, z.businessId)).lifecycle.restoreRefused).toContain("no owner left");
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
    expect((await detail(admin, z.businessId)).lifecycle).toMatchObject({
      mayHandOver: false,
      handOverTo: [],
    });
    await t.db.business.update({ where: { id: z.businessId }, data: { access: "suspended" } });
    expect((await detail(admin, z.businessId)).lifecycle).toMatchObject({
      mayHandOver: true,
      handOverTo: [{ membershipId: z.grace.membershipId, name: "Grace", role: "business_manager" }],
    });
    expect(await admin.request("POST", path, { membershipId: z.neema.membershipId })).toMatchObject(
      {
        status: 409,
        body: { code: "NOT_A_MEMBER" },
      },
    );
    // Neema's invitation stays; an older offer waiting for Grace is withdrawn.
    await z.owner.request("POST", "/api/team/invitations", {
      email: "juma@example.com",
      role: "business_manager",
    });
    const offer = await t.db.invitation.create({
      data: {
        email: "grace@example.com",
        scope: "business",
        businessId: z.businessId,
        role: "business_manager",
        expiresAt: new Date(Date.now() + DAY),
      },
    });
    expect((await admin.request("POST", path, { membershipId: z.grace.membershipId })).status).toBe(
      204,
    );
    // Both hear: Grace that she owns it, Neema who does now.
    expect(
      (await api.email.waitFor("grace@example.com", /^You own Zuhura Café on HashiNet now$/)).text,
    ).toContain("Neema stays on its team as a business manager");
    expect(
      (await api.email.waitFor("neema@example.com", /^Zuhura Café has a new owner$/)).text,
    ).toContain("handed Zuhura Café to Grace");
    const revoked = async (where: { id: string } | { email: string }) =>
      (await t.db.invitation.findFirstOrThrow({ where })).revokedAt !== null;
    expect(await revoked({ email: "juma@example.com" })).toBe(false);
    expect(await revoked({ id: offer.id })).toBe(true);
    const role = async (id: string) =>
      (await t.db.membership.findUniqueOrThrow({ where: { id } })).role;
    expect(await role(z.grace.membershipId)).toBe("owner");
    expect(await role(z.neema.membershipId)).toBe("business_manager");
    expect(await business(z.businessId)).toMatchObject({ access: "suspended" });
    expect(await t.db.auditLog.count({ where: { action: "business.hand_over" } })).toBe(1);
  });
});

describe("deleting a closed business on its day", () => {
  /** Closed that many days ago; its closing month's invoices issued unless `invoiced` is false. */
  async function closedOn(businessId: string, daysAgo: number, invoiced = true) {
    const closedAt = new Date(Date.now() - daysAgo * DAY);
    await t.db.business.update({
      where: { id: businessId },
      data: {
        status: "closed",
        closedAt,
        deletesAt: new Date(Date.now() - (daysAgo - 30) * DAY),
      },
    });
    if (invoiced) await invoicedFor(closedAt);
  }
  async function invoicedFor(at: Date) {
    const period = new Date(`${businessDayOf(at).slice(0, 7)}-01T00:00:00Z`);
    await t.db.invoiceRun.upsert({
      where: { period },
      create: { period, completedAt: new Date() },
      update: {},
    });
  }

  test("waits for the invoices of the month it closed in, so that month's fees are billed", async () => {
    const z = await zuhura();
    await closedOn(z.businessId, 31, false);
    const { BusinessDeletion } = await import(
      "../../../src/platform/businesses/business-deletion.js"
    );
    await api.app.get(BusinessDeletion).sweep();
    expect((await business(z.businessId)).deletedAt).toBeNull();
    const { closedAt } = await business(z.businessId);
    if (closedAt === null) throw new Error("closed without a day");
    await invoicedFor(closedAt);
    await api.app.get(BusinessDeletion).sweep();
    expect((await business(z.businessId)).deletedAt).not.toBeNull();
  });

  test("its records go; HashiNet's invoices and the row with its name stay; its members are removed", async () => {
    const z = await zuhura();
    await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    // Grace works in another business too, so she keeps her account.
    await t.db.membership.create({
      data: {
        userId: z.grace.id,
        scope: "business",
        businessId: await testBusinessId(t.db, "Bahari Lodge"),
        role: "business_manager",
      },
    });
    const venue = await t.db.venue.create({
      data: {
        businessId: z.businessId,
        name: "Zuhura Garden",
        region: "Dar es Salaam",
        area: "Sinza",
      },
    });
    await t.db.router.create({
      data: { venueId: venue.id, name: "Lobby", ipAddress: "192.168.88.2" },
    });
    const pkg = await t.db.package.create({
      data: {
        businessId: z.businessId,
        name: "Day",
        durationMinutes: 1440,
        downloadSpeedMbps: 10,
        priceTsh: 2000,
        deviceLimit: 1,
      },
    });
    await t.db.voucher.create({
      data: {
        venueId: venue.id,
        packageId: pkg.id,
        code: "482716936518",
        durationMinutes: 1440,
        priceTsh: 2000,
      },
    });
    const invoice = await t.db.invoice.create({
      data: {
        number: "INV-2026-10-0901",
        businessId: z.businessId,
        kind: "monthly_fees",
        period: new Date("2026-09-01T00:00:00Z"),
        issuedAt: new Date("2026-10-01T06:00:00Z"),
        dueOn: new Date("2026-10-07T00:00:00Z"),
        totalTsh: 5000,
        lines: {
          create: [{ position: 0, label: "Zuhura Garden", venueId: venue.id, amountTsh: 5000 }],
        },
      },
    });
    // The owner closes it (its team's own audit row), then 31 days pass.
    await z.owner.request("POST", "/api/business/close", { name: "Zuhura Café" });
    await t.db.auditLog.create({
      data: {
        action: "business.access",
        category: "change",
        outcome: "success",
        targetType: "business",
        targetId: z.businessId,
        businessId: z.businessId,
      },
    });
    await closedOn(z.businessId, 31);

    const { BusinessDeletion } = await import(
      "../../../src/platform/businesses/business-deletion.js"
    );
    await api.app.get(BusinessDeletion).sweep();
    // Gone from Businesses: its row is a tombstone for HashiNet's invoices only.
    const admin = await confirmed("admin@example.com");
    expect((await admin.request("GET", `/api/businesses/${z.businessId}`)).status).toBe(404);
    const listed = (await admin.request("GET", "/api/businesses")).body as BusinessList;
    expect(listed.businesses.map((b) => b.id)).not.toContain(z.businessId);

    const row = await business(z.businessId);
    expect(row).toMatchObject({ name: "Zuhura Café", status: "closed", logoKey: null });
    expect(row.deletedAt).not.toBeNull();
    expect(await t.db.venue.count({ where: { businessId: z.businessId } })).toBe(0);
    expect(await t.db.router.count()).toBe(0);
    expect(await t.db.voucher.count()).toBe(0);
    expect(await t.db.package.count({ where: { businessId: z.businessId } })).toBe(0);
    const kept = await t.db.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
      include: { lines: true },
    });
    expect(kept).toMatchObject({
      totalTsh: 5000,
      lines: [{ label: "Zuhura Garden", venueId: null }],
    });
    // Its team's own audit rows go; the system's about it stay, with the deletion itself.
    const audit = (await t.db.auditLog.findMany({ where: { businessId: z.businessId } })).map(
      (a) => a.action,
    );
    expect(audit).not.toContain("business.close");
    expect(audit).toEqual(expect.arrayContaining(["business.access", "business.delete"]));

    expect(await t.db.user.findUniqueOrThrow({ where: { id: z.neema.id } })).toMatchObject({
      state: "removed",
      stateFrom: "Zuhura Café",
    });
    expect((await t.db.user.findUniqueOrThrow({ where: { id: z.grace.id } })).state).toBe("active");
    expect(
      await t.db.membership.count({ where: { businessId: z.businessId, status: "active" } }),
    ).toBe(0);
  });

  test("one restored after the sweep read it, or not yet due, is left alone", async () => {
    const z = await zuhura();
    await closedOn(z.businessId, 29);
    const { BusinessDeletion } = await import(
      "../../../src/platform/businesses/business-deletion.js"
    );
    await api.app.get(BusinessDeletion).sweep();
    expect((await business(z.businessId)).deletedAt).toBeNull();
    await closedOn(z.businessId, 31);
    await t.db.business.update({
      where: { id: z.businessId },
      data: { status: "active", closedAt: null, deletesAt: null },
    });
    const deletion = api.app.get(BusinessDeletion) as unknown as {
      deleteOne: (tx: unknown, id: string, now: Date) => Promise<void>;
    };
    await t.db.$transaction((tx) => deletion.deleteOne(tx, z.businessId, new Date()));
    expect(await business(z.businessId)).toMatchObject({ status: "active", deletedAt: null });
  });
});
