import { describe, expect, test } from "bun:test";
import { SignInUnavailable } from "../../../src/core/auth/sign-in-service.js";
import {
  acceptInvitation,
  browser,
  type Client,
  enrollAuthenticatorFor,
  finishSignIn,
  invitationTokenFor,
  signIn,
  TEST_PASSWORD,
  useApi,
} from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

async function staff(role: "admin" | "manager" | "operator", email = `${role}@example.com`) {
  const member = await platformMember(t.db, { email, name: role, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return { c, membershipId: member.membershipId };
}

type Team = {
  members: {
    membershipId: string;
    email: string;
    role: string;
    manageable: boolean;
    roleSince: string;
    invitedBy: string | null;
    invitedOn: string | null;
  }[];
  invitations: { id: string; email: string; role: string }[];
  assignable: string[];
};

async function team(c: Client): Promise<Team> {
  return (await c.request("GET", "/api/team")).body as Team;
}

describe("HashiNet's team", () => {
  test("a manager invited by the old admin still accepts after the admin role moves", async () => {
    const { c } = await staff("admin");
    await platformMember(t.db, { email: "next@example.com", name: "Next", role: "manager" });
    await c.request("POST", "/api/team/invitations", {
      email: "asha@example.com",
      role: "manager",
    });
    const { transferAdmin } = await import("../../../src/platform/bootstrap/transfer-admin.js");
    expect((await transferAdmin(t.db, { email: "next@example.com" })).moved).toBe(true);
    const accepted = await acceptInvitation(
      browser(api),
      invitationTokenFor(api, "asha@example.com"),
      {
        givenName: "Asha",
        familyName: "Komba",
      },
    );
    expect(accepted).toMatchObject({ status: 200, body: { goTo: "/" } });
    expect(
      await t.db.membership.findFirst({ where: { user: { email: "asha@example.com" } } }),
    ).toMatchObject({
      role: "manager",
      status: "active",
    });
  });

  test("removing someone withdraws what they sent and what waits for them here", async () => {
    const { c } = await staff("admin");
    await platformMember(t.db, { email: "daudi@example.com", name: "Daudi", role: "manager" });
    const daudi = browser(api);
    await enrollAuthenticatorFor(api, daudi, "daudi@example.com");
    await daudi.request("POST", "/api/team/invitations", {
      email: "juma@example.com",
      role: "operator",
    });
    const juma = invitationTokenFor(api, "juma@example.com");
    // An older offer to Daudi would give back the role just taken away; a business's is its own.
    const offer = (businessId: string | null) =>
      t.db.invitation.create({
        data: {
          email: "daudi@example.com",
          scope: businessId === null ? "platform" : "business",
          businessId,
          role: businessId === null ? "manager" : "business_manager",
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    const old = await offer(null);
    const elsewhere = await offer(await testBusinessId(t.db, "Zuhura Café"));
    const id = (await team(c)).members.find((m) => m.email === "daudi@example.com")?.membershipId;
    expect((await c.request("DELETE", `/api/team/${id}`)).status).toBe(200);
    const revoked = async (where: { id: string } | { email: string }) =>
      (await t.db.invitation.findFirstOrThrow({ where })).revokedAt !== null;
    expect(await revoked({ email: "juma@example.com" })).toBe(true);
    expect(await revoked({ id: old.id })).toBe(true);
    expect(await revoked({ id: elsewhere.id })).toBe(false);
    // Auth's link for what Daudi sent ends too, as Team's own Withdraw ends one.
    const late = await browser(api).request("POST", "/api/auth/invitation/accept", {
      token: juma,
      givenName: "Juma",
      familyName: "Y",
    });
    expect(late).toMatchObject({ status: 410, body: { code: "EXPIRED" } });
  });

  test("a role change keeps what the person sent, and withdraws what waits for them", async () => {
    const { c } = await staff("admin");
    await platformMember(t.db, { email: "daudi@example.com", name: "Daudi", role: "manager" });
    const daudi = browser(api);
    await enrollAuthenticatorFor(api, daudi, "daudi@example.com");
    await daudi.request("POST", "/api/team/invitations", {
      email: "juma@example.com",
      role: "operator",
    });
    // An older offer to Daudi, and one from a business, which this change doesn't touch.
    const offer = (businessId: string | null) =>
      t.db.invitation.create({
        data: {
          email: "daudi@example.com",
          scope: businessId === null ? "platform" : "business",
          businessId,
          role: businessId === null ? "manager" : "business_manager",
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    const old = await offer(null);
    const elsewhere = await offer(await testBusinessId(t.db, "Zuhura Café"));
    const id = (await team(c)).members.find((m) => m.email === "daudi@example.com")?.membershipId;
    expect((await c.request("PUT", `/api/team/${id}`, { role: "operator" })).status).toBe(204);
    const revoked = async (where: { id: string } | { email: string }) =>
      (await t.db.invitation.findFirstOrThrow({ where })).revokedAt !== null;
    expect(await revoked({ email: "juma@example.com" })).toBe(false);
    expect(await revoked({ id: old.id })).toBe(true);
    expect(await revoked({ id: elsewhere.id })).toBe(false);
  });

  test("the admin invites a manager, who accepts with a name and signs in to the platform", async () => {
    const { c } = await staff("admin");
    expect((await team(c)).assignable).toEqual(["manager", "operator"]);
    const issued = await c.request("POST", "/api/team/invitations", {
      email: " Asha@Example.com ",
      role: "manager",
    });
    expect(issued.status).toBe(201);
    expect((await team(c)).invitations).toMatchObject([
      { email: "asha@example.com", role: "manager" },
    ]);

    const token = invitationTokenFor(api, "asha@example.com");
    const guest = browser(api);
    expect(
      (await guest.request("POST", "/api/auth/invitation/open", { token })).body,
    ).toMatchObject({
      kind: "platform_member",
      role: "manager",
      email: "asha@example.com",
      inviter: "admin",
    });
    const accepted = await acceptInvitation(guest, token, {
      givenName: "Asha",
      familyName: "Komba",
    });
    expect(accepted).toMatchObject({ status: 200, body: { goTo: "/" } });
    // It works once.
    expect(
      (await acceptInvitation(browser(api), token, { givenName: "X", familyName: "Y" })).status,
    ).toBe(409);

    const asha = browser(api);
    await signIn(api, asha, "asha@example.com");
    expect((await asha.request("GET", "/api/me")).body).toMatchObject({
      name: "Asha Komba",
      active: { scope: "platform", role: "manager" },
    });
    const listed = await team(c);
    expect(listed.invitations).toEqual([]);
    expect(listed.members.map((m) => [m.email, m.role, m.manageable])).toEqual([
      ["admin@example.com", "admin", false],
      ["asha@example.com", "manager", true],
    ]);
    // Who invited her, and when it was sent; nobody invited the admin.
    const [admin, joined] = listed.members;
    expect(admin).toMatchObject({ invitedBy: null, invitedOn: null });
    expect(joined).toMatchObject({ invitedBy: "admin" });
    expect(joined?.invitedOn).not.toBeNull();
  });

  test("nobody gives, changes or removes a role at or above their own", async () => {
    const { c: manager, membershipId: managerId } = await staff("manager");
    const { membershipId: adminId } = await platformMember(t.db, {
      email: "admin@example.com",
      name: "Admin",
      role: "admin",
    });
    const { membershipId: otherManager } = await platformMember(t.db, {
      email: "m2@example.com",
      name: "M2",
      role: "manager",
    });
    const { membershipId: operatorId } = await platformMember(t.db, {
      email: "op@example.com",
      name: "Op",
      role: "operator",
    });
    expect((await team(manager)).assignable).toEqual(["operator"]);
    const refused = await manager.request("POST", "/api/team/invitations", {
      email: "x@example.com",
      role: "manager",
    });
    expect(refused.status).toBe(403);
    for (const id of [adminId, otherManager]) {
      expect((await manager.request("DELETE", `/api/team/${id}`)).status).toBe(403);
      expect((await manager.request("PUT", `/api/team/${id}`, { role: "operator" })).status).toBe(
        403,
      );
    }
    expect((await manager.request("DELETE", `/api/team/${managerId}`)).status).toBe(400);
    // A manager may not lift an operator to manager either.
    expect(
      (await manager.request("PUT", `/api/team/${operatorId}`, { role: "manager" })).status,
    ).toBe(403);

    const { c: operator } = await staff("operator", "op2@example.com");
    expect((await operator.request("GET", "/api/team")).status).toBe(403);
  });

  test("the admin changes and removes; a removed person is signed out, and can be invited back", async () => {
    const { c } = await staff("admin");
    await platformMember(t.db, { email: "hamisi@example.com", name: "Hamisi", role: "operator" });
    const hamisi = browser(api);
    await enrollAuthenticatorFor(api, hamisi, "hamisi@example.com");
    const before = (await team(c)).members.find((m) => m.email === "hamisi@example.com");
    const id = before?.membershipId;
    // It acts on their access: a stale Confirm it's you is asked again, and nothing changes.
    const session = await t.db.session.findFirstOrThrow({
      where: { user: { email: "admin@example.com" } },
      orderBy: { createdAt: "desc" },
    });
    await t.db.session.update({ where: { id: session.id }, data: { changesUntil: new Date(0) } });
    expect((await c.request("PUT", `/api/team/${id}`, { role: "manager" })).status).toBe(410);
    await t.db.session.update({
      where: { id: session.id },
      data: { changesUntil: new Date(Date.now() + 600_000) },
    });
    expect((await c.request("PUT", `/api/team/${id}`, { role: "manager" })).status).toBe(204);
    // The role dates from the change.
    const after = (await team(c)).members.find((m) => m.email === "hamisi@example.com");
    expect(Date.parse(after?.roleSince ?? "")).toBeGreaterThan(Date.parse(before?.roleSince ?? ""));
    expect((await hamisi.request("GET", "/api/me")).body).toMatchObject({
      active: { role: "manager" },
    });

    expect((await c.request("DELETE", `/api/team/${id}`)).status).toBe(200);
    expect((await hamisi.request("GET", "/api/me")).status).toBe(401);
    expect((await team(c)).members.map((m) => m.email)).toEqual(["admin@example.com"]);

    await c.request("POST", "/api/team/invitations", {
      email: "hamisi@example.com",
      role: "operator",
    });
    // Hamisi has an account: he signs in, then accepts it.
    const back = browser(api);
    await back.request("POST", "/api/auth/start", { invite: "from-the-link" });
    await back.request("POST", "/api/auth/identify", { email: "hamisi@example.com" });
    const { totpCode } = await import("../../../src/core/auth/stand-in.js");
    await back.request("POST", "/api/auth/password", { password: TEST_PASSWORD });
    const secret = api.auth.accountOf("hamisi@example.com")?.totpSecret ?? "";
    const signedIn = await finishSignIn(
      back,
      await back.request("POST", "/api/auth/totp", { code: totpCode(secret) }),
    );
    expect(signedIn).toMatchObject({ status: 200, body: { goTo: "/invite" } });
    const [waiting] = (await back.request("GET", "/api/invitations/mine")).body as { id: string }[];
    expect(
      (
        await back.request("POST", `/api/invitations/${waiting?.id}/accept`, {
          givenName: "Hamisi",
          familyName: "Y",
        })
      ).status,
    ).toBe(200);
    expect((await team(c)).members.find((m) => m.email === "hamisi@example.com")).toMatchObject({
      role: "operator",
    });
    const actions = (await t.db.auditLog.findMany()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["membership.role", "membership.remove"]));
  });

  test("someone already on the team is not invited again, and a manager can't touch a manager's invitation", async () => {
    const { c: admin } = await staff("admin");
    expect(
      (
        await admin.request("POST", "/api/team/invitations", {
          email: "admin@example.com",
          role: "operator",
        })
      ).status,
    ).toBe(409);
    const invited = (
      (
        await admin.request("POST", "/api/team/invitations", {
          email: "new@example.com",
          role: "manager",
        })
      ).body as { invitation: { id: string } }
    ).invitation;
    invitationTokenFor(api, "new@example.com");
    const { c: manager } = await staff("manager");
    expect((await manager.request("DELETE", `/api/team/invitations/${invited.id}`)).status).toBe(
      403,
    );
    // Nor through the business invitations' routes.
    expect((await manager.request("DELETE", `/api/invitations/${invited.id}`)).status).toBe(404);
    expect((await manager.request("POST", `/api/invitations/${invited.id}/resend`)).status).toBe(
      404,
    );
  });

  test("sending an ended invitation again is inviting again: its checks, its sender, never a replaced one", async () => {
    const { c: admin } = await staff("admin");
    const invite = async (email: string) =>
      (
        (await admin.request("POST", "/api/team/invitations", { email, role: "operator" }))
          .body as { invitation: { id: string } }
      ).invitation.id;
    const resend = (c: Client, id: string) =>
      c.request("POST", `/api/team/invitations/${id}/resend`);

    // Revoked, then the person joined another way: sending it again is refused.
    const first = await invite("joined@example.com");
    expect((await admin.request("DELETE", `/api/team/invitations/${first}`)).status).toBe(204);
    await platformMember(t.db, { email: "joined@example.com", name: "Joined", role: "operator" });
    expect((await resend(admin, first)).status).toBe(409);

    // Revoked and invited again: the old one is replaced, and can't be sent again.
    const old = await invite("again@example.com");
    await admin.request("DELETE", `/api/team/invitations/${old}`);
    const fresh = await invite("again@example.com");
    expect((await resend(admin, old)).status).toBe(404);

    // Whoever sends it again becomes its sender.
    const { c: manager } = await staff("manager");
    expect((await resend(manager, fresh)).status).toBe(200);
    expect(await t.db.invitation.findUniqueOrThrow({ where: { id: fresh } })).toMatchObject({
      invitedById: (
        await t.db.membership.findFirstOrThrow({
          where: { user: { email: "manager@example.com" } },
        })
      ).id,
    });
  });
});

async function venueOf(name: string, businessId?: string) {
  const id = businessId ?? (await testBusinessId(t.db));
  return t.db.venue.create({
    data: { businessId: id, name, region: "Mwanza", area: "Kirumba" },
  });
}

async function member(
  role: "owner" | "business_manager" | "venue_manager" | "venue_operator",
  email: string,
  venueIds: string[] = [],
) {
  const m = await businessMember(t.db, { email, name: email, role, venueIds });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return { c, membershipId: m.membershipId };
}

describe("a business's team", () => {
  test("the owner invites an operator to a venue, who accepts and works only there", async () => {
    const kijiwe = await venueOf("Kijiwe Cafe");
    await venueOf("Mama Neema Lodge");
    const { c } = await member("owner", "neema@example.com");
    expect((await team(c)).assignable).toEqual([
      "business_manager",
      "accountant",
      "venue_manager",
      "venue_operator",
    ]);
    const issued = await c.request("POST", "/api/team/invitations", {
      email: "musa@example.com",
      role: "venue_operator",
      venueIds: [kijiwe.id],
    });
    expect(issued.status).toBe(201);
    expect(issued.body).toMatchObject({ invitation: { venueIds: [kijiwe.id] } });

    const token = invitationTokenFor(api, "musa@example.com");
    const guest = browser(api);
    expect(
      (await guest.request("POST", "/api/auth/invitation/open", { token })).body,
    ).toMatchObject({
      kind: "business_member",
      role: "venue_operator",
      // One of the business's two venues, so it is named.
      venues: ["Kijiwe Cafe"],
    });
    const accepted = await acceptInvitation(guest, token, {
      givenName: "Musa",
      familyName: "Lyimo",
    });
    expect(accepted.status).toBe(200);

    const musa = browser(api);
    await signIn(api, musa, "musa@example.com");
    expect((await musa.request("GET", "/api/me")).body).toMatchObject({
      active: { scope: "business", role: "venue_operator", venueIds: [kijiwe.id] },
    });
    // The business's team is its own: HashiNet's people are not on it.
    await platformMember(t.db, { email: "asha@example.com", name: "Asha", role: "manager" });
    const listed = await team(c);
    expect(listed.members.map((m) => m.email).sort()).toEqual([
      "musa@example.com",
      "neema@example.com",
    ]);
  });

  test("a venue role needs venues, of this business, and only a venue role has them", async () => {
    const own = await venueOf("Kijiwe Cafe");
    const other = await t.db.business.create({
      data: { name: "Kona", region: "Mwanza", area: "Kirumba" },
    });
    const elsewhere = await venueOf("Kona Masaki", other.id);
    const { c } = await member("owner", "neema@example.com");
    const invite = (role: string, venueIds: string[]) =>
      c.request("POST", "/api/team/invitations", { email: "x@example.com", role, venueIds });
    expect((await invite("venue_operator", [])).status).toBe(400);
    expect((await invite("venue_operator", [elsewhere.id])).status).toBe(400);
    expect((await invite("business_manager", [own.id])).status).toBe(400);
    expect((await invite("manager", [])).status).toBe(403);
    expect((await invite("business_manager", [])).status).toBe(201);
  });

  test("a venue manager gives only operators, only their own venues, and reaches only those people", async () => {
    const kijiwe = await venueOf("Kijiwe Cafe");
    const lodge = await venueOf("Mama Neema Lodge");
    const { c } = await member("venue_manager", "daudi@example.com", [kijiwe.id]);
    expect((await team(c)).assignable).toEqual(["venue_operator"]);
    const invite = (role: string, venueIds: string[]) =>
      c.request("POST", "/api/team/invitations", { email: "x@example.com", role, venueIds });
    expect((await invite("venue_manager", [kijiwe.id])).status).toBe(403);
    expect((await invite("venue_operator", [lodge.id])).status).toBe(403);
    expect((await invite("venue_operator", [kijiwe.id])).status).toBe(201);

    const atLodge = await businessMember(t.db, {
      email: "halima@example.com",
      name: "Halima",
      role: "venue_operator",
      venueIds: [lodge.id],
    });
    const atKijiwe = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
      venueIds: [kijiwe.id],
    });
    const owner = await member("owner", "neema@example.com");
    const listed = await team(c);
    // They see themselves and the people at their venues: not the Lodge's, nor the owner.
    expect(listed.members.map((m) => m.email).sort()).toEqual([
      "daudi@example.com",
      "musa@example.com",
    ]);
    expect(listed.members.find((m) => m.membershipId === atKijiwe.membershipId)?.manageable).toBe(
      true,
    );
    expect((await c.request("DELETE", `/api/team/${atLodge.membershipId}`)).status).toBe(403);
    // An owner's pending invitation is not theirs to replace by inviting the same person.
    const pick = (email: string) =>
      t.db.invitation.findFirstOrThrow({ where: { email, revokedAt: null, acceptedAt: null } });
    expect(
      (
        await owner.c.request("POST", "/api/team/invitations", {
          email: "rehema@example.com",
          role: "business_manager",
          venueIds: [],
        })
      ).status,
    ).toBe(201);
    const replaced = await c.request("POST", "/api/team/invitations", {
      email: "rehema@example.com",
      role: "venue_operator",
      venueIds: [kijiwe.id],
    });
    expect(replaced.status).toBe(409);
    expect((await pick("rehema@example.com")).role).toBe("business_manager");

    // Moving an operator to a venue the manager doesn't run is refused.
    expect(
      (
        await c.request("PUT", `/api/team/${atKijiwe.membershipId}`, {
          role: "venue_operator",
          venueIds: [lodge.id],
        })
      ).status,
    ).toBe(403);
  });

  test("the owner moves an operator to other venues, then makes them a business manager", async () => {
    const kijiwe = await venueOf("Kijiwe Cafe");
    const lodge = await venueOf("Mama Neema Lodge");
    const { c } = await member("owner", "neema@example.com");
    const musa = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
      venueIds: [kijiwe.id],
    });
    const put = (body: object) => c.request("PUT", `/api/team/${musa.membershipId}`, body);
    expect((await put({ role: "venue_operator", venueIds: [kijiwe.id, lodge.id] })).status).toBe(
      204,
    );
    const venues = async () =>
      (await t.db.membershipVenue.findMany({ where: { membershipId: musa.membershipId } }))
        .map((v) => v.venueId)
        .sort();
    expect(await venues()).toEqual([kijiwe.id, lodge.id].sort());
    expect((await put({ role: "business_manager", venueIds: [] })).status).toBe(204);
    expect(await venues()).toEqual([]);
  });

  test("while auth's sign-in service is down, an invitation is refused and nothing is written", async () => {
    const { c } = await staff("admin");
    const invite = api.auth.invite;
    api.auth.invite = async () => {
      throw new SignInUnavailable("down");
    };
    const refused = await c
      .request("POST", "/api/team/invitations", { email: "asha@example.com", role: "manager" })
      .finally(() => {
        api.auth.invite = invite;
      });
    expect(refused).toMatchObject({ status: 503, body: { code: "SIGN_IN_UNAVAILABLE" } });
    expect(await t.db.invitation.count()).toBe(0);
  });
});

describe("withdrawing an invitation", () => {
  test("names the inviter to auth, and ends auth's link unless another invitation waits on it", async () => {
    const { c } = await staff("admin");
    const issued = await c.request("POST", "/api/team/invitations", {
      email: "asha@example.com",
      role: "manager",
    });
    expect(api.auth.invited.get("asha@example.com")).toEqual({
      team: null,
      as: "a manager",
      inviter: "admin",
    });
    const token = invitationTokenFor(api, "asha@example.com");
    const { id } = (issued.body as { invitation: { id: string } }).invitation;
    expect((await c.request("DELETE", `/api/team/invitations/${id}`)).status).toBe(204);
    // HashiNet's invitation is gone, and so is auth's link.
    const late = await browser(api).request("POST", "/api/auth/invitation/accept", {
      token,
      givenName: "Asha",
      familyName: "Y",
    });
    expect(late).toMatchObject({ status: 410, body: { code: "EXPIRED" } });
  });
});
