import { describe, expect, test } from "bun:test";
import type { AuditList } from "@hashinet/types";
import { browser, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

describe("the audit log", () => {
  test("?about= narrows HashiNet's log to one account and its memberships; a business's ignores it", async () => {
    const businessId = await testBusinessId(t.db);
    const neema = await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema Mushi",
      role: "owner",
    });
    const daudi = await businessMember(t.db, {
      email: "daudi@example.com",
      name: "Daudi Kweka",
      role: "venue_manager",
    });
    const row = (targetType: string, targetId: string) =>
      t.db.auditLog.create({
        data: {
          actorMembershipId: neema.membershipId,
          businessId,
          action: "membership.role.change",
          category: "change",
          targetType,
          targetId,
          outcome: "success",
        },
      });
    const onAccount = await row("user", daudi.id);
    const onMembership = await row("membership", daudi.membershipId);
    await row("membership", neema.membershipId);

    await platformMember(t.db, { email: "admin@example.com", name: "Paul", role: "admin" });
    const admin = browser(api);
    await enrollAuthenticatorFor(api, admin, "admin@example.com");
    const ids = async (c: typeof admin, q: string) =>
      ((await c.request("GET", `/api/audit?${q}`)).body as AuditList).entries.map((e) => e.id);
    expect((await ids(admin, `about=${daudi.id}`)).sort()).toEqual(
      [onAccount.id, onMembership.id].sort(),
    );

    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "neema@example.com");
    expect(await ids(owner, `about=${daudi.id}`)).toEqual(await ids(owner, ""));
    expect(await ids(owner, "")).toHaveLength(3);
  });

  test("filters by venue, business day and who acted, and names what it can", async () => {
    const businessId = await testBusinessId(t.db);
    const [kijiwe, pwani] = await Promise.all(
      ["Kijiwe Cafe", "Pwani Lounge"].map((name) =>
        t.db.venue.create({ data: { businessId, name, region: "Mwanza", area: "Kirumba" } }),
      ),
    );
    if (!kijiwe || !pwani) throw new Error("venues not created");
    const neema = await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema Mushi",
      role: "owner",
    });
    const daudi = await businessMember(t.db, {
      email: "daudi@example.com",
      name: "Daudi Kweka",
      role: "venue_manager",
      venueIds: [kijiwe.id],
    });
    const row = (venueId: string, actor: string, at: string) =>
      t.db.auditLog.create({
        data: {
          actorMembershipId: actor,
          businessId,
          venueId,
          action: "venue.update",
          category: "change",
          targetType: "venue",
          targetId: venueId,
          outcome: "success",
          createdAt: new Date(at),
        },
      });
    // 20:59 UTC on the 17th is still the 17th in Dar es Salaam; 21:00 is the 18th.
    await row(kijiwe.id, neema.membershipId, "2026-11-17T20:59:00Z");
    await row(kijiwe.id, daudi.membershipId, "2026-11-17T21:00:00Z");
    await row(pwani.id, neema.membershipId, "2026-11-18T10:00:00Z");

    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "neema@example.com");
    const list = async (q: string) =>
      ((await owner.request("GET", `/api/audit?${q}`)).body as AuditList).entries;

    const all = await list("action=venue.update");
    expect(all).toHaveLength(3);
    expect(all[0]).toMatchObject({
      target: { type: "venue", label: "Pwani Lounge" },
      venue: { id: pwani.id, name: "Pwani Lounge" },
      business: { id: businessId },
      actor: { name: "Neema Mushi", role: "owner" },
    });
    expect(await list(`venueId=${pwani.id}`)).toHaveLength(1);
    expect((await list("from=2026-11-18&to=2026-11-18")).map((e) => e.actor?.name)).toEqual([
      "Neema Mushi",
      "Daudi Kweka",
    ]);
    expect(await list("to=2026-11-17")).toHaveLength(1);
    expect((await list("search=daudi")).map((e) => e.actor?.name)).toEqual(["Daudi Kweka"]);

    // A row never names what belongs to another business.
    const elsewhere = await t.db.business.create({
      data: { name: "Elsewhere", region: "Arusha", area: "Njiro" },
    });
    const far = await t.db.venue.create({
      data: { businessId: elsewhere.id, name: "Far Away Bar", region: "Arusha", area: "Njiro" },
    });
    await t.db.auditLog.create({
      data: {
        businessId,
        venueId: kijiwe.id,
        action: "venue.delete",
        category: "change",
        targetType: "venue",
        targetId: far.id,
        outcome: "success",
      },
    });
    expect((await list("search=venue.delete"))[0]?.target.label).toBeNull();

    // A venue manager's log stays their venues', whatever venue they ask for.
    const manager = browser(api);
    await enrollAuthenticatorFor(api, manager, "daudi@example.com");
    const theirs = (await manager.request("GET", `/api/audit?venueId=${pwani.id}`))
      .body as AuditList;
    expect(theirs.entries).toEqual([]);

    // What people at their venues did for the whole business is theirs too; the owner's is not.
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa Lyimo",
      role: "venue_operator",
      venueIds: [kijiwe.id],
    });
    const business = (actor: string) =>
      t.db.auditLog.create({
        data: {
          actorMembershipId: actor,
          businessId,
          venueId: null,
          action: "device.block",
          category: "change",
          targetType: "device",
          targetId: null,
          outcome: "success",
        },
      });
    await business(musa.membershipId);
    await business(neema.membershipId);
    const blocks = (await manager.request("GET", "/api/audit?search=device.block"))
      .body as AuditList;
    expect(blocks.entries.map((e) => e.actor?.name)).toEqual(["Musa Lyimo"]);
  });
});

describe("every refusal, and who acted from where (ADR-0012)", () => {
  test("a refusal at the access check is recorded as the action denied, with its reason", async () => {
    const businessId = await testBusinessId(t.db);
    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    const musa = browser(api);
    await enrollAuthenticatorFor(api, musa, "musa@example.com");
    // An operator has no audit log: refused, and the refusal recorded.
    expect((await musa.request("GET", "/api/audit")).status).toBe(403);
    const row = await t.db.auditLog.findFirstOrThrow({ where: { action: "audit.read.denied" } });
    expect(row).toMatchObject({
      outcome: "denied",
      category: "auth",
      businessId,
      reason: "You do not have access to this.",
      signedInWith: "authenticator",
    });
    expect(row.sessionId).not.toBeNull();
  });

  test("a service's own refusal is recorded too, and what is done records its session", async () => {
    const businessId = await testBusinessId(t.db);
    const venue = await t.db.venue.create({
      data: { businessId, name: "Kijiwe Cafe", region: "Mwanza", area: "Kirumba" },
    });
    await businessMember(t.db, {
      email: "grace@example.com",
      name: "Grace",
      role: "business_manager",
    });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "grace@example.com");
    // Nobody gives a role at or above their own: the team service refuses after the guard.
    const refused = await owner.request("POST", "/api/team/invitations", {
      email: "second@example.com",
      role: "business_manager",
      venueIds: [],
    });
    expect(refused.status).toBe(403);
    expect(await t.db.auditLog.count({ where: { action: "team.manage.denied" } })).toBe(1);
    // A change records the session it came from and how that session signed in.
    const invited = await owner.request("POST", "/api/team/invitations", {
      email: "musa@example.com",
      role: "venue_operator",
      venueIds: [venue.id],
    });
    expect(invited.status).toBe(201);
    const issued = await t.db.auditLog.findFirstOrThrow({ where: { action: "invitation.issue" } });
    expect(issued.signedInWith).toBe("authenticator");
    expect(issued.sessionId).not.toBeNull();
  });

  test("a business sees HashiNet's staff as the team: no name, no session, not found by name", async () => {
    const businessId = await testBusinessId(t.db);
    const asha = await platformMember(t.db, {
      email: "asha@example.com",
      name: "Asha Komba",
      role: "manager",
    });
    await t.db.auditLog.create({
      data: {
        actorMembershipId: asha.membershipId,
        actorUserId: asha.id,
        sessionId: Bun.randomUUIDv7(),
        signedInWith: "passkey",
        businessId,
        venueId: null,
        action: "business.access",
        category: "change",
        targetType: "business",
        targetId: businessId,
        outcome: "success",
      },
    });
    await businessMember(t.db, { email: "neema@example.com", name: "Neema", role: "owner" });
    const neema = browser(api);
    await enrollAuthenticatorFor(api, neema, "neema@example.com");
    const seen = (await neema.request("GET", "/api/audit")).body as AuditList;
    expect(seen.entries.find((e) => e.action === "business.access")?.actor).toEqual({
      name: null,
      role: "manager",
      masked: true,
      signedInWith: null,
      session: null,
      state: null,
    });
    const byName = (await neema.request("GET", "/api/audit?search=Asha")).body as AuditList;
    expect(byName.entries).toEqual([]);

    // HashiNet's own team sees who it was.
    const admin = browser(api);
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    await enrollAuthenticatorFor(api, admin, "admin@example.com");
    const theirs = (await admin.request("GET", "/api/audit?search=Asha")).body as AuditList;
    expect(theirs.entries[0]?.actor).toMatchObject({
      name: "Asha Komba",
      masked: false,
      signedInWith: "passkey",
    });
  });
});
