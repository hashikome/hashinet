import { describe, expect, test } from "bun:test";
import { adminStatus, describeAdmin } from "../../../src/platform/bootstrap/admin-status.js";
import { transferAdmin } from "../../../src/platform/bootstrap/transfer-admin.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember } from "../people.js";

const t = useTestDatabase();

async function session(userId: string, membershipId: string) {
  await t.db.session.create({
    data: {
      tokenDigest: Bun.randomUUIDv7().replaceAll("-", "").padEnd(64, "0"),
      expiresAt: new Date(Date.now() + 3_600_000),
      userId,
      activeMembershipId: membershipId,
      signedInWith: "password",
      serviceSession: "s",
      refreshToken: "r",
    },
  });
}

describe("platform:transfer-admin", () => {
  test("moves the role to a manager; the old admin becomes a manager, signed out, and both are audited", async () => {
    const admin = await platformMember(t.db, { email: "admin@example.com", name: "Admin" });
    const next = await platformMember(t.db, {
      email: "next@example.com",
      name: "Next",
      role: "manager",
    });
    await session(admin.id, admin.membershipId);
    await session(next.id, next.membershipId);

    expect(await transferAdmin(t.db, { email: " Next@Example.com " })).toEqual({
      moved: true,
      from: "admin@example.com",
      to: "next@example.com",
      withdrawn: [],
    });
    const role = async (id: string) =>
      (await t.db.membership.findUniqueOrThrow({ where: { id } })).role;
    expect(await role(admin.membershipId)).toBe("manager");
    expect(await role(next.membershipId)).toBe("admin");
    expect(await t.db.session.count({ where: { activeMembershipId: admin.membershipId } })).toBe(0);
    expect(await t.db.session.count({ where: { activeMembershipId: next.membershipId } })).toBe(1);
    const rows = await t.db.auditLog.findMany({ where: { action: "membership.admin_transfer" } });
    expect(rows.map((r) => [r.targetId, r.actorUserId, r.change])).toEqual(
      expect.arrayContaining([
        [admin.membershipId, null, { before: { role: "admin" }, after: { role: "manager" } }],
        [next.membershipId, null, { before: { role: "manager" }, after: { role: "admin" } }],
      ]),
    );
  });

  test("keeps the manager invitations the old admin sent, and their acceptance stays open", async () => {
    const admin = await platformMember(t.db, { email: "admin@example.com", name: "Admin" });
    await platformMember(t.db, { email: "next@example.com", name: "Next", role: "manager" });
    const invited = await t.db.invitation.create({
      data: {
        email: "asha@example.com",
        scope: "platform",
        role: "manager",
        invitedById: admin.membershipId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    // An older offer waiting for the old admin can't give back the role.
    const offer = await t.db.invitation.create({
      data: {
        email: "admin@example.com",
        scope: "platform",
        role: "manager",
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    expect((await transferAdmin(t.db, { email: "next@example.com" })).moved).toBe(true);
    expect(
      (await t.db.invitation.findUniqueOrThrow({ where: { id: invited.id } })).revokedAt,
    ).toBeNull();
    expect(
      (await t.db.invitation.findUniqueOrThrow({ where: { id: offer.id } })).revokedAt,
    ).not.toBeNull();
  });

  test("refuses anyone not on HashiNet's team, and changes nothing", async () => {
    const admin = await platformMember(t.db, { email: "admin@example.com", name: "Admin" });
    await businessMember(t.db, { email: "owner@example.com", name: "Owner", role: "owner" });
    for (const email of ["owner@example.com", "nobody@example.com"]) {
      expect(await transferAdmin(t.db, { email })).toEqual({ moved: false, why: "not_on_team" });
    }
    expect(
      (await t.db.membership.findUniqueOrThrow({ where: { id: admin.membershipId } })).role,
    ).toBe("admin");
    expect(await t.db.auditLog.count({ where: { action: "membership.admin_transfer" } })).toBe(0);
  });

  test("refuses someone on the team who is leaving or deactivated", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin" });
    for (const state of ["leaving", "deactivated"] as const) {
      const email = `${state}@example.com`;
      const m = await platformMember(t.db, { email, name: state, role: "manager" });
      await t.db.user.update({
        where: { id: m.id },
        data: { state, stateSince: new Date(), deletesAt: new Date(Date.now() + 86_400_000) },
      });
      expect(await transferAdmin(t.db, { email })).toEqual({ moved: false, why: "not_active" });
    }
  });

  test("says so for the admin themselves, and with no admin points to bootstrap", async () => {
    expect(await transferAdmin(t.db, { email: "x@example.com" })).toEqual({
      moved: false,
      why: "no_admin",
    });
    await platformMember(t.db, { email: "admin@example.com", name: "Admin" });
    expect(await transferAdmin(t.db, { email: "admin@example.com" })).toEqual({
      moved: false,
      why: "already",
    });
  });
});

describe("platform:status", () => {
  test("says there is no admin and how to make one, then who it is", async () => {
    expect(describeAdmin(await adminStatus(t.db))).toBe("no admin: run bootstrap-admin EMAIL.");
    await platformMember(t.db, { email: "admin@example.com", name: "Admin" });
    expect(describeAdmin(await adminStatus(t.db))).toBe("HashiNet's admin: admin@example.com.");
  });
});
