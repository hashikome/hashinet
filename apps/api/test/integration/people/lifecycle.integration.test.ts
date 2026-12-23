import { describe, expect, test } from "bun:test";
import type { AccountList, AuditList, LeavingState, TeamList } from "@hashinet/types";
import { businessDayOf, longDay } from "../../../src/core/time/business-day.js";
import { browser, type Client, enrollAuthenticatorFor, signIn, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

const DAY = 86_400_000;

/** Someone signed in with an authenticator app, so Confirm it's you is fresh for 10 minutes. */
async function confirmed(email: string): Promise<Client> {
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

/** An open issue held by `holderId`, in the platform's workspace or a business's; returns who holds it now. */
async function heldBy(holderId: string, businessId: string | null = null) {
  const issue = await t.db.issue.create({
    data: {
      scope: businessId === null ? "platform" : "business",
      businessId,
      kind: "venue_package",
      key: `held:${holderId}`,
      holderId,
    },
  });
  return async () => (await t.db.issue.findUniqueOrThrow({ where: { id: issue.id } })).holderId;
}

/** Cash handed to `toId` that isn't counted yet (by Daudi, unless `fromId`); returns how it stands now. */
async function handedTo(toId: string, fromId: string | null = null) {
  const businessId = await testBusinessId(t.db);
  const giver =
    fromId ??
    (
      await businessMember(t.db, {
        email: "daudi@example.com",
        name: "Daudi",
        role: "venue_manager",
      })
    ).membershipId;
  const h = await t.db.cashHandover.create({
    data: {
      businessId,
      fromId: giver,
      toId,
      amountTsh: 5_000,
      on: new Date(`${businessDayOf(new Date())}T00:00:00Z`),
    },
  });
  return async () =>
    t.db.cashHandover.findUniqueOrThrow({
      where: { id: h.id },
      select: { gotTsh: true, settled: true },
    });
}

const userOf = (email: string) => t.db.user.findUniqueOrThrow({ where: { email } });
const within = (at: Date | null, ms: number) =>
  at !== null && Math.abs(at.getTime() - (Date.now() + ms)) < 60_000;

describe("leaving HashiNet", () => {
  test("takes Confirm it's you; signs out; the account stays 30 days, and signing in again only offers to cancel", async () => {
    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    const withPassword = browser(api);
    expect((await signIn(api, withPassword, "musa@example.com")).status).toBe(200);
    expect(await withPassword.request("POST", "/api/me/leave")).toMatchObject({
      status: 410,
      body: { code: "CONFIRM_REQUIRED" },
    });

    const handover = await handedTo(
      (await t.db.membership.findFirstOrThrow({ where: { user: { email: "musa@example.com" } } }))
        .id,
    );
    const musa = await confirmed("musa@example.com");
    expect((await musa.request("POST", "/api/me/leave")).status).toBe(204);
    // What was handed to him stays his to count while he may still cancel.
    expect(await handover()).toEqual({ gotTsh: null, settled: null });
    expect((await musa.request("GET", "/api/me")).status).toBe(401);
    expect((await withPassword.request("GET", "/api/me")).status).toBe(401);
    const left = await userOf("musa@example.com");
    expect(left.state).toBe("leaving");
    expect(within(left.deletesAt, 30 * DAY)).toBe(true);
    // Nothing is deleted yet: the role and the account at auth stay for the 30 days.
    expect(await t.db.membership.count({ where: { userId: left.id, status: "active" } })).toBe(1);
    expect(api.auth.accountOf("musa@example.com")).not.toBeNull();

    const back = browser(api);
    expect(await signIn(api, back, "musa@example.com")).toMatchObject({
      status: 200,
      body: { goTo: "/leaving" },
    });
    expect((await back.request("GET", "/api/me")).status).toBe(401);
    expect((await back.request("GET", "/api/me/leaving")).body as LeavingState).toMatchObject({
      state: "leaving",
      deletesAt: left.deletesAt?.toISOString(),
    });
    expect((await back.request("POST", "/api/me/leaving/cancel")).status).toBe(204);
    expect((await back.request("GET", "/api/me")).body).toMatchObject({
      active: { role: "venue_operator" },
    });
    expect((await userOf("musa@example.com")).deletesAt).toBeNull();
    const actions = (await t.db.auditLog.findMany({ orderBy: { createdAt: "asc" } })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(expect.arrayContaining(["account.leave", "account.leave_cancel"]));
  });

  test("a business's only owner and HashiNet's admin can't leave, and hear why before Confirm it's you", async () => {
    await businessMember(t.db, { email: "neema@example.com", name: "Neema", role: "owner" });
    // Signed in with a password only: the refusal comes first, so nothing is confirmed for nothing.
    const neemaPassword = browser(api);
    expect((await signIn(api, neemaPassword, "neema@example.com")).status).toBe(200);
    expect(await neemaPassword.request("GET", "/api/me/leave")).toMatchObject({
      status: 200,
      body: { refused: expect.stringContaining("only owner") },
    });
    expect(await neemaPassword.request("POST", "/api/me/leave")).toMatchObject({
      status: 409,
      body: { code: "ONLY_OWNER" },
    });
    const neema = await confirmed("neema@example.com");
    expect(await neema.request("POST", "/api/me/leave")).toMatchObject({
      status: 409,
      body: { code: "ONLY_OWNER", message: expect.stringContaining("hand it to another member") },
    });
    await platformMember(t.db, { email: "admin@example.com", name: "Admin" });
    const admin = await confirmed("admin@example.com");
    expect(await admin.request("POST", "/api/me/leave")).toMatchObject({
      status: 409,
      body: { code: "ONLY_OWNER", message: expect.stringContaining("at the server") },
    });
    expect(await t.db.user.count({ where: { state: { not: "active" } } })).toBe(0);
  });

  test("what they held goes back to the team", async () => {
    const asha = await platformMember(t.db, {
      email: "asha@example.com",
      name: "Asha",
      role: "manager",
    });
    const holder = await heldBy(asha.membershipId);
    expect(
      (await (await confirmed("asha@example.com")).request("POST", "/api/me/leave")).status,
    ).toBe(204);
    expect(await holder()).toBeNull();
  });

  test("two co-owners leaving at the same moment leave one owner behind", async () => {
    const businessId = await testBusinessId(t.db, "Zuhura Café");
    for (const [email, name] of [
      ["neema@example.com", "Neema"],
      ["juma@example.com", "Juma"],
    ] as const) {
      await businessMember(t.db, { email, name, role: "owner", businessId });
    }
    const [neema, juma] = [
      await confirmed("neema@example.com"),
      await confirmed("juma@example.com"),
    ];
    const answers = await Promise.all([
      neema.request("POST", "/api/me/leave"),
      juma.request("POST", "/api/me/leave"),
    ]);
    expect(answers.map((a) => a.status).sort()).toEqual([204, 409]);
    expect(await t.db.user.count({ where: { state: "active" } })).toBe(1);
  });
});

describe("the Audit log's mark", () => {
  test("someone removed from this business reads Removed here, though they still work elsewhere", async () => {
    const zuhura = await testBusinessId(t.db, "Zuhura Café");
    const bahari = await testBusinessId(t.db, "Bahari");
    await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId: zuhura,
    });
    const owner = await confirmed("neema@example.com");
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "business_manager",
      businessId: zuhura,
    });
    await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "business_manager",
      businessId: bahari,
    });
    await t.db.auditLog.create({
      data: {
        actorMembershipId: musa.membershipId,
        businessId: zuhura,
        action: "package.update",
        category: "change",
        targetType: "package",
        outcome: "success",
      },
    });
    const mark = async () =>
      ((await owner.request("GET", "/api/audit")).body as AuditList).entries.find(
        (e) => e.action === "package.update",
      )?.actor?.state;
    expect(await mark()).toBe("active");
    expect((await owner.request("DELETE", `/api/team/${musa.membershipId}`)).status).toBe(200);
    expect((await userOf("musa@example.com")).state).toBe("active");
    expect(await mark()).toBe("removed");
  });
});

describe("deactivating an account", () => {
  test("only the admin, with a reason and Confirm it's you; signed out and refused; reactivated as they were", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const admin = await confirmed("admin@example.com");
    await platformMember(t.db, { email: "manager@example.com", name: "Daudi", role: "manager" });
    const manager = await confirmed("manager@example.com");
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
    });
    const musaIn = browser(api);
    expect((await signIn(api, musaIn, "musa@example.com")).status).toBe(200);
    const path = `/api/accounts/${musa.id}`;
    await t.db.invitation.create({
      data: {
        email: "sent@example.com",
        scope: "business",
        businessId: await testBusinessId(t.db),
        role: "business_manager",
        invitedById: musa.membershipId,
        expiresAt: new Date(Date.now() + DAY),
      },
    });

    const holder = await heldBy(musa.membershipId, await testBusinessId(t.db));
    const handover = await handedTo(
      musa.membershipId,
      (
        await t.db.membership.findFirstOrThrow({
          where: { user: { email: "manager@example.com" } },
        })
      ).id,
    );
    expect((await manager.request("POST", `${path}/deactivate`, { reason: "x" })).status).toBe(403);
    expect((await admin.request("POST", `${path}/deactivate`, { reason: " " })).status).toBe(400);
    expect(
      (await admin.request("POST", `${path}/deactivate`, { reason: "Shared his sign-in" })).status,
    ).toBe(204);
    expect((await musaIn.request("GET", "/api/me")).status).toBe(401);
    // What he held goes back to his team, and the cash handed to him to its giver.
    expect(await holder()).toBeNull();
    expect(await handover()).toEqual({ gotTsh: 0, settled: "returned" });
    expect(await signIn(api, browser(api), "musa@example.com")).toMatchObject({
      status: 403,
      body: { problem: "deactivated" },
    });

    const listed = (await admin.request("GET", "/api/accounts")).body as AccountList;
    const row = listed.accounts.find((a) => a.email === "musa@example.com");
    expect(row).toMatchObject({
      state: "deactivated",
      stateBy: "Paul",
      stateReason: "Shared his sign-in",
      mayReactivate: true,
      mayDeactivate: false,
      mayBeSignedOut: false,
    });
    expect(within(row?.deletesAt ? new Date(row.deletesAt) : null, 30 * DAY)).toBe(true);
    // Until then he keeps his role, and his business and the log mark him in one word.
    await t.db.auditLog.create({
      data: {
        actorMembershipId: musa.membershipId,
        businessId: await testBusinessId(t.db),
        action: "package.update",
        category: "change",
        targetType: "package",
        outcome: "success",
      },
    });
    const log = (await admin.request("GET", "/api/audit")).body as AuditList;
    expect(log.entries.find((e) => e.action === "package.update")?.actor?.state).toBe(
      "deactivated",
    );
    await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId: await testBusinessId(t.db),
    });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "neema@example.com");
    const team = (await owner.request("GET", "/api/team")).body as TeamList;
    expect(team.members.map((m) => [m.name, m.state])).toEqual([
      ["Musa", "deactivated"],
      ["Neema", "active"],
    ]);

    expect((await admin.request("POST", `${path}/reactivate`)).status).toBe(204);
    expect((await signIn(api, browser(api), "musa@example.com")).status).toBe(200);
    // What he had sent was withdrawn on Deactivate, and stays withdrawn.
    expect(
      (await t.db.invitation.findFirstOrThrow({ where: { email: "sent@example.com" } })).revokedAt,
    ).not.toBeNull();
    expect((await userOf("musa@example.com")).state).toBe("active");
  });

  test("a business can't undo it: removing and inviting them leaves them deactivated, the invitation unused", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const admin = await confirmed("admin@example.com");
    const businessId = await testBusinessId(t.db, "Zuhura Café");
    await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId,
    });
    const neema = await confirmed("neema@example.com");
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
      businessId,
    });
    await signIn(api, browser(api), "musa@example.com");
    expect(
      (await admin.request("POST", `/api/accounts/${musa.id}/deactivate`, { reason: "Fraud" }))
        .status,
    ).toBe(204);
    expect((await neema.request("DELETE", `/api/team/${musa.membershipId}`)).status).toBe(200);
    expect((await userOf("musa@example.com")).state).toBe("deactivated");
    expect(
      (
        await neema.request("POST", "/api/team/invitations", {
          email: "musa@example.com",
          role: "business_manager",
        })
      ).status,
    ).toBe(201);
    expect(await signIn(api, browser(api), "musa@example.com")).toMatchObject({
      status: 403,
      body: { problem: "deactivated" },
    });
    expect(
      await t.db.invitation.count({ where: { email: "musa@example.com", acceptedAt: null } }),
    ).toBe(1);

    // Reactivated with no role left, they're removed on the same day, so an invitation keeps them.
    const before = await userOf("musa@example.com");
    expect((await admin.request("POST", `/api/accounts/${musa.id}/reactivate`)).status).toBe(204);
    expect(await userOf("musa@example.com")).toMatchObject({
      state: "removed",
      deletesAt: before.deletesAt,
    });
    // The audit says where they really are, and Accounts can say who took their role.
    const record = await t.db.auditLog.findFirstOrThrow({
      where: { action: "account.reactivate" },
    });
    expect(record.change).toMatchObject({ after: { state: "removed" } });
  });

  test("never the admin's own account, nor a business's only owner, and the list says why", async () => {
    const paul = await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const admin = await confirmed("admin@example.com");
    const owner = await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId: await testBusinessId(t.db, "Zuhura Café"),
    });
    expect(
      (await admin.request("POST", `/api/accounts/${paul.id}/deactivate`, { reason: "x" })).status,
    ).toBe(403);
    expect(
      await admin.request("POST", `/api/accounts/${owner.id}/deactivate`, { reason: "x" }),
    ).toMatchObject({ status: 409, body: { code: "ONLY_OWNER" } });
    const listed = (await admin.request("GET", "/api/accounts")).body as AccountList;
    expect(listed.accounts.find((a) => a.email === "neema@example.com")).toMatchObject({
      mayDeactivate: false,
      deactivateRefused: expect.stringContaining("only owner of Zuhura Café"),
    });
  });
});

describe("removing someone's last role", () => {
  test("takes Confirm it's you, schedules their deletion, and an invitation accepted in time keeps the account", async () => {
    const businessId = await testBusinessId(t.db, "Zuhura Café");
    await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId,
    });
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
      businessId,
    });
    const withPassword = browser(api);
    expect((await signIn(api, withPassword, "neema@example.com")).status).toBe(200);
    expect(await withPassword.request("DELETE", `/api/team/${musa.membershipId}`)).toMatchObject({
      status: 410,
      body: { code: "CONFIRM_REQUIRED" },
    });
    // Any removal asks it, not only a last role: Musa in a second business is still asked for.
    await t.db.membership.create({
      data: {
        userId: musa.id,
        scope: "business",
        businessId: await testBusinessId(t.db, "Bahari Lodge"),
        role: "business_manager",
      },
    });
    expect(await withPassword.request("DELETE", `/api/team/${musa.membershipId}`)).toMatchObject({
      status: 410,
      body: { code: "CONFIRM_REQUIRED" },
    });
    await t.db.membership.deleteMany({
      where: { userId: musa.id, businessId: { not: businessId } },
    });

    const neema = await confirmed("neema@example.com");
    const taken = await neema.request("DELETE", `/api/team/${musa.membershipId}`);
    const removed = await userOf("musa@example.com");
    expect(taken).toMatchObject({
      status: 200,
      body: { deletesAt: removed.deletesAt?.toISOString() },
    });
    expect(removed).toMatchObject({ state: "removed", stateFrom: "Zuhura Café" });
    expect(within(removed.deletesAt, 30 * DAY)).toBe(true);
    // He's told by whom, and the day.
    const told = await api.email.waitFor(
      "musa@example.com",
      /^You're no longer on Zuhura Café's team$/,
    );
    expect(told.text).toContain(
      `Neema removed you from Zuhura Café's team on HashiNet. It was your only team, so your account is deleted on ${longDay(businessDayOf(removed.deletesAt ?? new Date(0)))}.`,
    );
    // Their sign-in page names the day.
    expect(await signIn(api, browser(api), "musa@example.com")).toMatchObject({
      status: 403,
      body: { problem: "removed", on: businessDayOf(removed.deletesAt ?? new Date(0)) },
    });

    expect(
      (
        await neema.request("POST", "/api/team/invitations", {
          email: "musa@example.com",
          role: "business_manager",
        })
      ).status,
    ).toBe(201);
    const back = browser(api);
    expect(await signIn(api, back, "musa@example.com")).toMatchObject({
      status: 200,
      body: { goTo: "/invite" },
    });
    const [waiting] = (await back.request("GET", "/api/invitations/mine")).body as { id: string }[];
    expect(
      (
        await back.request("POST", `/api/invitations/${waiting?.id}/accept`, {
          givenName: "Musa",
          familyName: "A",
        })
      ).status,
    ).toBe(200);
    expect(await userOf("musa@example.com")).toMatchObject({ state: "active", deletesAt: null });
  });

  test("someone with another role stays active; the last platform role taken is a removal too", async () => {
    const zuhura = await testBusinessId(t.db, "Zuhura Café");
    const other = await testBusinessId(t.db, "Bahari Lodge");
    await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId: zuhura,
    });
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
      businessId: zuhura,
    });
    await t.db.membership.create({
      data: { userId: musa.id, scope: "business", businessId: other, role: "venue_operator" },
    });
    const neema = await confirmed("neema@example.com");
    expect((await neema.request("DELETE", `/api/team/${musa.membershipId}`)).status).toBe(200);
    expect((await userOf("musa@example.com")).state).toBe("active");

    // Platform team: the last role taken from someone who only had that one.
    await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const admin = await confirmed("admin@example.com");
    const hamisi = await platformMember(t.db, {
      email: "hamisi@example.com",
      name: "Hamisi",
      role: "operator",
    });
    expect((await admin.request("DELETE", `/api/team/${hamisi.membershipId}`)).status).toBe(200);
    expect(await userOf("hamisi@example.com")).toMatchObject({
      state: "removed",
      stateFrom: "HashiNet's team",
    });
  });
});

describe("the migration's backfill", () => {
  test("someone who lost their last role before this shipped is removed from that day", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(
      new URL(
        "../../../prisma/migrations/20261217234323_people_lifecycle/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const backfill = sql.slice(sql.indexOf("WITH last AS"));
    const gone = await platformMember(t.db, { email: "gone@example.com", name: "Gone" });
    const kept = await platformMember(t.db, { email: "kept@example.com", name: "Kept" });
    const at = new Date(Date.now() - 3 * DAY);
    await t.db.membership.update({
      where: { id: gone.membershipId },
      data: { status: "removed", updatedAt: at },
    });
    await t.db.$executeRawUnsafe(backfill);
    const user = await userOf("gone@example.com");
    expect(user).toMatchObject({ state: "removed", stateFrom: "HashiNet's team" });
    expect(user.stateSince?.getTime()).toBe(at.getTime());
    expect(user.deletesAt?.getTime()).toBe(at.getTime() + 30 * DAY);
    expect((await userOf("kept@example.com")).state).toBe("active");
    expect(kept.id).toEqual(expect.any(String));
  });
});

describe("the deletion job", () => {
  const due = (id: string, state: "leaving" | "deactivated" | "removed", daysAgo: number) =>
    t.db.user.update({
      where: { id },
      data: {
        state,
        stateSince: new Date(Date.now() - daysAgo * DAY),
        deletesAt: new Date(Date.now() - (daysAgo - 30) * DAY),
      },
    });

  test("deletes their own data on the day, keeps their name on records, and asks auth until it answers", async () => {
    const { PeopleDeletion } = await import("../../../src/people/lifecycle/deletion.js");
    const deletion = api.app.get(PeopleDeletion);
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa Ally",
      role: "venue_operator",
    });
    await signIn(api, browser(api), "musa@example.com");
    const asha = await businessMember(t.db, {
      email: "asha@example.com",
      name: "Asha",
      role: "venue_operator",
    });
    await t.db.auditLog.create({
      data: {
        action: "voucher.sell",
        category: "change",
        actorUserId: musa.id,
        actorMembershipId: musa.membershipId,
        targetType: "package",
        targetId: "v1",
        outcome: "success",
      },
    });
    // The invitation that brought Musa in keeps his address until he's deleted.
    await t.db.invitation.create({
      data: {
        email: "musa@example.com",
        scope: "business",
        businessId: await testBusinessId(t.db),
        role: "business_manager",
        expiresAt: new Date(Date.now() - DAY),
        acceptedAt: new Date(Date.now() - 40 * DAY),
      },
    });
    await due(musa.id, "leaving", 31);
    await due(asha.id, "removed", 29);
    const { subject } = await userOf("musa@example.com");

    api.auth.failRemovals = 1;
    await deletion.sweep();
    // Auth hasn't deleted the account yet: signing in with it brings nothing back.
    expect(await signIn(api, browser(api), "musa@example.com")).toMatchObject({
      status: 403,
      body: { problem: "removed" },
    });
    const gone = await t.db.user.findUniqueOrThrow({ where: { id: musa.id } });
    expect(gone).toMatchObject({
      name: "Musa Ally",
      phone: null,
      hasPassword: false,
      removedFromAuthAt: null,
    });
    expect(gone.email).not.toContain("musa");
    expect(await t.db.invitation.count({ where: { email: "musa@example.com" } })).toBe(0);
    expect(gone.deletedAt).not.toBeNull();
    expect(await t.db.session.count({ where: { userId: musa.id } })).toBe(0);
    expect(await t.db.membership.count({ where: { userId: musa.id, status: "active" } })).toBe(0);
    const record = await t.db.auditLog.findFirstOrThrow({
      where: { action: "voucher.sell" },
      include: { actorMembership: { select: { user: { select: { name: true } } } } },
    });
    expect(record.actorMembership?.user.name).toBe("Musa Ally");
    expect(api.auth.removed).toEqual([]);

    await deletion.sweep();
    expect(api.auth.removed).toEqual([subject]);
    expect(
      (await t.db.user.findUniqueOrThrow({ where: { id: musa.id } })).removedFromAuthAt,
    ).not.toBeNull();
    await deletion.sweep();
    expect(api.auth.removed).toEqual([subject]);
    // Asha has a day left.
    expect(await userOf("asha@example.com")).toMatchObject({ deletedAt: null });
    expect(await t.db.auditLog.count({ where: { action: "account.delete" } })).toBe(1);
  });

  test("someone who cancelled after the sweep read them is left alone", async () => {
    const { PeopleDeletion } = await import("../../../src/people/lifecycle/deletion.js");
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
    });
    await due(musa.id, "leaving", 31);
    const deletion = api.app.get(PeopleDeletion) as unknown as {
      deleteOne: (id: string, now: Date) => Promise<void>;
    };
    await t.db.user.update({
      where: { id: musa.id },
      data: { state: "active", stateSince: null, deletesAt: null },
    });
    await deletion.deleteOne(musa.id, new Date());
    expect(await userOf("musa@example.com")).toMatchObject({ deletedAt: null, state: "active" });
  });

  test("cash handed to someone who left and never counted it goes back to its giver on their day", async () => {
    const { PeopleDeletion } = await import("../../../src/people/lifecycle/deletion.js");
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
    });
    const handover = await handedTo(musa.membershipId);
    await due(musa.id, "leaving", 31);
    await api.app.get(PeopleDeletion).sweep();
    expect(await handover()).toEqual({ gotTsh: 0, settled: "returned" });
    const log = await t.db.auditLog.findFirstOrThrow({ where: { action: "cash.return" } });
    expect(log.actorUserId).toBeNull();
  });

  test("never deletes HashiNet's admin or a business's only owner", async () => {
    const { PeopleDeletion } = await import("../../../src/people/lifecycle/deletion.js");
    const admin = await platformMember(t.db, { email: "admin@example.com", name: "Paul" });
    const owner = await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
    });
    await due(admin.id, "leaving", 31);
    await due(owner.id, "deactivated", 31);
    await api.app.get(PeopleDeletion).sweep();
    expect(await t.db.user.count({ where: { deletedAt: { not: null } } })).toBe(0);
    expect(await t.db.membership.count({ where: { status: "active" } })).toBe(2);
  });
});
