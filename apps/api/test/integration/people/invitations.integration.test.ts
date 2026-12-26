import { describe, expect, test } from "bun:test";
import { DEFAULT_PACKAGES } from "../../../src/platform/bootstrap/bootstrap.js";
import { onSalePackages } from "../../../src/venues/packages/on-sale.js";
import {
  acceptInvitation,
  browser,
  type Client,
  enrollAuthenticatorFor,
  FRONTEND_ORIGIN,
  finishSignIn,
  givePassword,
  invitationTokenFor,
  TEST_PASSWORD,
  useApi,
} from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember } from "../people.js";

const t = useTestDatabase();
const api = useApi();

async function staff(role: "admin" | "manager" | "operator" = "admin"): Promise<Client> {
  const email = `${role}@example.com`;
  await platformMember(t.db, { email, name: role, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

const ACCEPT = {
  givenName: "Baraka",
  familyName: "Mollel",
  phone: "0754 300 118",
  business: { name: "Bahari Beach Bar", region: "Dar es Salaam", area: "Mjimwema, Kigamboni" },
  venue: { name: "Bahari Beach Bar", region: "Dar es Salaam", area: "Mjimwema, Kigamboni" },
};

async function defaults(): Promise<void> {
  await t.db.platformDefaultPackage.createMany({
    data: DEFAULT_PACKAGES.map((p, position) => ({ ...p, position })),
  });
}

const open = (token: string) =>
  browser(api).request("POST", "/api/auth/invitation/open", { token });

describe("inviting a business", () => {
  test("auth invites the address; HashiNet keeps the invitation and nothing else", async () => {
    const c = await staff();
    const issued = await c.request("POST", "/api/invitations/businesses", {
      email: " Baraka@Example.com ",
    });
    expect(issued.status).toBe(201);
    expect(issued.body).toMatchObject({
      invitation: {
        email: "baraka@example.com",
        scope: "business",
        role: "owner",
        invitedBy: "admin",
      },
    });
    // Auth sent the link and gave the invitation an ID, which HashiNet keeps; no account is made.
    const token = invitationTokenFor(api, "baraka@example.com");
    const row = await t.db.invitation.findFirstOrThrow();
    expect(token).toContain(`:${row.authInvitationId}.`);
    expect(api.auth.accountOf("baraka@example.com")).toBeNull();
    // No email of HashiNet's own: invitations don't count against its share (ADR-0019).
    expect(api.email.sent.filter((m) => m.to === "baraka@example.com")).toEqual([]);
    expect(await t.db.business.count()).toBe(0);
    expect(await t.db.user.count({ where: { email: "baraka@example.com" } })).toBe(0);
    expect((await t.db.auditLog.findMany()).map((a) => a.action)).toContain("invitation.issue");
    const list = await c.request("GET", "/api/invitations/businesses");
    expect((list.body as { invitations: unknown[] }).invitations).toHaveLength(1);
  });

  test("a business's people and HashiNet's operators cannot invite a business", async () => {
    await businessMember(t.db, { email: "owner@example.com", name: "Owner", role: "owner" });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "owner@example.com");
    const body = { email: "x@example.com" };
    expect((await owner.request("POST", "/api/invitations/businesses", body)).status).toBe(403);
    expect((await owner.request("GET", "/api/businesses")).status).toBe(403);
    const operator = await staff("operator");
    expect((await operator.request("GET", "/api/invitations/businesses")).status).toBe(200);
    expect((await operator.request("GET", "/api/businesses")).status).toBe(200);
    expect((await operator.request("POST", "/api/invitations/businesses", body)).status).toBe(403);
  });
});

describe("expired invitations", () => {
  test("stay listed 30 days to be sent again, then drop out; only a waiting one is accepted", async () => {
    const c = await staff();
    await c.request("POST", "/api/invitations/businesses", { email: "late@example.com" });
    const token = invitationTokenFor(api, "late@example.com");
    const expire = (daysAgo: number) =>
      t.db.invitation.updateMany({
        where: { email: "late@example.com" },
        data: { expiresAt: new Date(Date.now() - daysAgo * 86_400_000) },
      });
    const listed = async () =>
      (
        (await c.request("GET", "/api/invitations/businesses")).body as {
          invitations: { id: string; email: string; state: string }[];
        }
      ).invitations.filter((i) => i.email === "late@example.com");

    await expire(2);
    expect(await listed()).toMatchObject([{ state: "expired" }]);
    // An expired invitation is never accepted, and nothing is spent trying.
    expect((await open(token)).status).toBe(404);
    const late = await browser(api).request("POST", "/api/auth/invitation/accept", {
      token,
      ...ACCEPT,
    });
    expect(late.status).toBe(404);

    // Sent again: a new link, waiting for 7 days.
    const [expired] = await listed();
    const again = await c.request("POST", `/api/invitations/${expired?.id}/resend`);
    expect(again.status).toBe(200);
    expect(await listed()).toMatchObject([{ state: "waiting" }]);

    // Expired more than 30 days ago: no longer listed, and not deleted.
    await expire(31);
    expect(await listed()).toEqual([]);
    expect(await t.db.invitation.count({ where: { email: "late@example.com" } })).toBe(1);
  });
});

describe("revoked invitations", () => {
  test("stay listed 30 days with their date, to be sent again; only a waiting one is revoked", async () => {
    const c = await staff();
    const listed = async () =>
      (
        (await c.request("GET", "/api/invitations/businesses")).body as {
          invitations: { id: string; email: string; state: string; revokedAt: string | null }[];
        }
      ).invitations.filter((i) => i.email === "gone@example.com");
    await c.request("POST", "/api/invitations/businesses", { email: "gone@example.com" });
    const [sent] = await listed();
    expect((await c.request("DELETE", `/api/invitations/${sent?.id}`)).status).toBe(204);
    const [revoked] = await listed();
    expect(revoked).toMatchObject({ state: "revoked" });
    expect(revoked?.revokedAt).not.toBeNull();
    // Revoked already: it can't be revoked again, only sent again.
    expect((await c.request("DELETE", `/api/invitations/${sent?.id}`)).status).toBe(404);
    expect((await c.request("POST", `/api/invitations/${sent?.id}/resend`)).status).toBe(200);
    expect(await listed()).toMatchObject([{ state: "waiting", revokedAt: null }]);

    // Invited again after a revoke: the new one is listed, never a revoked twin beside it.
    await c.request("DELETE", `/api/invitations/${sent?.id}`);
    await c.request("POST", "/api/invitations/businesses", { email: "gone@example.com" });
    expect(await listed()).toMatchObject([{ state: "waiting" }]);

    // Revoked more than 30 days ago: no longer listed, and not deleted.
    const [again] = await listed();
    await c.request("DELETE", `/api/invitations/${again?.id}`);
    await t.db.invitation.updateMany({
      where: { email: "gone@example.com" },
      data: { revokedAt: new Date(Date.now() - 31 * 86_400_000) },
    });
    expect(await listed()).toEqual([]);
    expect(await t.db.invitation.count({ where: { email: "gone@example.com" } })).toBe(2);
  });
});

describe("accepting an invitation to start a business", () => {
  test("a password set up, then the person, business, venue, packages and owner, signed in", async () => {
    await defaults();
    const c = await staff();
    await c.request("POST", "/api/invitations/businesses", { email: "baraka@example.com" });
    const token = invitationTokenFor(api, "baraka@example.com");
    const owner = browser(api);
    // Auth confirms the link is one it sent, so the page may say who was invited, and by whom.
    expect((await open(token)).body).toMatchObject({
      email: "baraka@example.com",
      inviter: "admin",
      kind: "business_owner",
    });

    // The answers are kept until the person has a way in; nothing exists before then.
    const accepted = await owner.request("POST", "/api/auth/invitation/accept", {
      token,
      ...ACCEPT,
    });
    expect(accepted.body).toMatchObject({ step: "set-up", email: "baraka@example.com" });
    expect(await t.db.business.count()).toBe(0);
    expect(api.auth.accountOf("baraka@example.com")).toBeNull();
    const signedIn = await finishSignIn(
      owner,
      await owner.request("POST", "/api/auth/setup/password", {
        password: "bahari beach password",
      }),
    );
    expect(signedIn).toMatchObject({ status: 200, body: { goTo: "/" } });

    const user = await t.db.user.findUniqueOrThrow({ where: { email: "baraka@example.com" } });
    expect(user).toMatchObject({
      name: "Baraka Mollel",
      phone: "+255754300118",
      hasPassword: true,
    });
    const business = await t.db.business.findFirstOrThrow({ include: { venues: true } });
    expect(business).toMatchObject({ name: "Bahari Beach Bar", region: "Dar es Salaam" });
    expect(business.venues).toHaveLength(1);
    // Its venue starts at its package, an issue for HashiNet's team (ADR-0013, 2).
    const venueId = business.venues[0]?.id ?? "";
    expect(await t.db.venueOnboarding.findUnique({ where: { venueId } })).toMatchObject({
      preferredAt: null,
      confirmedAt: null,
    });
    expect(
      await t.db.issue.findFirst({ where: { key: `venue-package:${venueId}`, status: "open" } }),
    ).toMatchObject({ scope: "platform", kind: "venue_package", venueId });
    // The platform's packages, on sale at every venue, and its portal, copied down to the venue.
    const sold = (await onSalePackages(t.db, venueId)) ?? [];
    expect(sold.map((p) => p.name).sort()).toEqual(["1 day", "1 hour", "1 week"]);
    expect(await t.db.businessPortal.count({ where: { businessId: business.id } })).toBe(1);
    expect(await t.db.venuePortal.count({ where: { venueId } })).toBe(1);
    expect(await t.db.membership.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({
      scope: "business",
      role: "owner",
      businessId: business.id,
    });
    const actions = (await t.db.auditLog.findMany()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["invitation.accept", "business.create"]));

    // HashiNet's team sees it, with its owner and venue.
    expect((await c.request("GET", "/api/businesses")).body).toMatchObject({
      businesses: [
        {
          name: "Bahari Beach Bar",
          owner: { name: "Baraka Mollel", email: "baraka@example.com" },
          venues: [{ name: "Bahari Beach Bar", routers: 0 }],
          condition: "setting-up",
        },
      ],
    });

    // The link is used up: the person has an account, and signs in with it.
    expect(await open(token)).toMatchObject({ status: 409, body: { code: "USED" } });
    const again = await browser(api).request("POST", "/api/auth/invitation/accept", {
      token,
      ...ACCEPT,
    });
    expect(again).toMatchObject({ status: 409, body: { code: "USED" } });
    expect(await t.db.business.count()).toBe(1);

    // A password alone: the owner gets set up, with nothing sellable yet (ADR-0011, 9).
    const me = await owner.request("GET", "/api/me");
    expect(me.body).toMatchObject({
      active: { role: "owner", business: { name: "Bahari Beach Bar" }, access: "setup" },
      protection: { required: true, passkeys: 0, setupEndsAt: expect.any(String) },
    });
    const { capabilities } = (me.body as { active: { capabilities: string[] } }).active;
    expect(capabilities).toContain("package.manage");
    expect(capabilities).not.toContain("voucher.print");
  });

  test("a passkey as the first way in signs in with it, and HashiNet records it", async () => {
    await defaults();
    const c = await staff();
    await c.request("POST", "/api/invitations/businesses", { email: "rehema@example.com" });
    const owner = browser(api);
    const token = invitationTokenFor(api, "rehema@example.com");
    await owner.request("POST", "/api/auth/invitation/accept", { token, ...ACCEPT });
    const begun = await owner.request("POST", "/api/auth/setup/passkey/begin");
    expect(begun.body).toMatchObject({
      step: "set-up",
      passkey: { challenge: expect.any(String) },
    });
    const finished = await owner.requestWith(
      "POST",
      "/api/auth/setup/passkey/finish",
      JSON.stringify({ credential: { id: "rehema-phone", type: "public-key" } }),
      {
        Origin: FRONTEND_ORIGIN,
        "Content-Type": "application/json",
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      },
    );
    expect((await finishSignIn(owner, finished)).status).toBe(200);
    const user = await t.db.user.findUniqueOrThrow({ where: { email: "rehema@example.com" } });
    expect(user).toMatchObject({ passkeyCount: 1, hasPassword: false });
    expect(api.auth.accountOf("rehema@example.com")?.passkeys).toMatchObject([
      { name: "Safari on iOS", credentialId: "rehema-phone" },
    ]);
    expect(await t.db.session.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({
      signedInWith: "passkey",
    });
    expect((await owner.request("GET", "/api/me")).body).toMatchObject({
      active: { access: "full" },
    });
  });

  test("a replaced, revoked, lapsed or unknown link is refused, and says nothing of the invitation", async () => {
    const c = await staff();
    await c.request("POST", "/api/invitations/businesses", { email: "a@example.com" });
    const first = invitationTokenFor(api, "a@example.com");
    const second = (
      (await c.request("POST", "/api/invitations/businesses", { email: "a@example.com" })).body as {
        invitation: { id: string };
      }
    ).invitation;
    const replacement = invitationTokenFor(api, "a@example.com");
    expect((await open(replacement)).status).toBe(200);
    // Opening it uses nothing up, so it opens again on another device.
    expect((await open(replacement)).status).toBe(200);
    const stale = await browser(api).request("POST", "/api/auth/invitation/accept", {
      token: first,
      ...ACCEPT,
    });
    expect(stale).toMatchObject({ status: 410, body: { code: "EXPIRED" } });

    expect((await c.request("DELETE", `/api/invitations/${second.id}`)).status).toBe(204);
    expect((await open(replacement)).status).toBe(410);

    await c.request("POST", "/api/invitations/businesses", { email: "late@example.com" });
    const late = invitationTokenFor(api, "late@example.com");
    await t.db.invitation.updateMany({
      where: { email: "late@example.com" },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await open(late)).status).toBe(404);
    const forged = `${replacement.slice(0, replacement.indexOf("."))}.forged`;
    const unknown = await open(forged);
    expect(unknown).toMatchObject({ status: 400, body: { code: "WRONG_CODE" } });
    expect(JSON.stringify(unknown.body)).not.toContain("a@example.com");
    expect((await open("not a token")).status).toBe(400);
  });

  test("two devices open the link: the second to finish is told there is an account", async () => {
    await defaults();
    const c = await staff();
    await c.request("POST", "/api/invitations/businesses", { email: "two@example.com" });
    const token = invitationTokenFor(api, "two@example.com");
    const phone = browser(api);
    const laptop = browser(api);
    for (const device of [phone, laptop]) {
      await device.request("POST", "/api/auth/invitation/accept", { token, ...ACCEPT });
    }
    const set = (device: Client) =>
      device.request("POST", "/api/auth/setup/password", { password: TEST_PASSWORD });
    expect((await finishSignIn(phone, await set(phone))).status).toBe(200);
    expect(await set(laptop)).toMatchObject({ status: 409, body: { code: "USED" } });
    expect(await t.db.business.count()).toBe(1);
  });

  test("the owner's mobile number and the places are checked before anything is spent", async () => {
    const c = await staff();
    await c.request("POST", "/api/invitations/businesses", { email: "b@example.com" });
    const token = invitationTokenFor(api, "b@example.com");
    const refused = await browser(api).request("POST", "/api/auth/invitation/accept", {
      token,
      ...ACCEPT,
      familyName: " ",
      phone: "12345",
      venue: { ...ACCEPT.venue, region: "Narnia" },
    });
    expect(refused.status).toBe(400);
    expect(Object.keys((refused.body as { details: Record<string, string> }).details)).toEqual(
      expect.arrayContaining(["familyName", "phone", "venue.region"]),
    );
    // The link still works.
    expect((await acceptInvitation(browser(api), token, ACCEPT)).status).toBe(200);
  });

  test("an invitation revoked while the person sets up their way in signs them in to nothing", async () => {
    const c = await staff();
    const issued = await c.request("POST", "/api/invitations/businesses", {
      email: "r@example.com",
    });
    const { id } = (issued.body as { invitation: { id: string } }).invitation;
    const person = browser(api);
    const token = invitationTokenFor(api, "r@example.com");
    await person.request("POST", "/api/auth/invitation/accept", { token, ...ACCEPT });
    expect((await c.request("DELETE", `/api/invitations/${id}`)).status).toBe(204);
    const done = await person.request("POST", "/api/auth/setup/password", {
      password: TEST_PASSWORD,
    });
    // Withdrawn at auth too, so the set-up is refused and no account is made.
    expect(done).toMatchObject({ status: 410, body: { code: "EXPIRED" } });
    expect(api.auth.accountOf("r@example.com")).toBeNull();
    expect((await person.request("GET", "/api/me")).status).toBe(401);
    expect(await t.db.business.count()).toBe(0);
  });
});

describe("someone who already has an account", () => {
  test("signs in by the invitation's link and accepts it there, gaining a workspace", async () => {
    await defaults();
    const c = await staff();
    await c.request("POST", "/api/invitations/businesses", { email: "admin@example.com" });
    // Auth sent a sign-in link with `?invite=`, not a set-up link.
    expect([...api.auth.sent].reverse().find((m) => m.to === "admin@example.com")?.kind).toBe(
      "invite-existing",
    );
    const admin = browser(api);
    await admin.request("POST", "/api/auth/start", { invite: "from-the-link" });
    await admin.request("POST", "/api/auth/identify", { email: "admin@example.com" });
    const otp = api.auth.accountOf("admin@example.com")?.totpSecret ?? "";
    await admin.request("POST", "/api/auth/password", { password: TEST_PASSWORD });
    const { totpCode } = await import("../../../src/core/auth/stand-in.js");
    const signedIn = await finishSignIn(
      admin,
      await admin.request("POST", "/api/auth/totp", { code: totpCode(otp) }),
    );
    expect(signedIn).toMatchObject({ status: 200, body: { goTo: "/invite" } });

    const mine = await admin.request("GET", "/api/invitations/mine");
    expect(mine.body).toMatchObject([{ kind: "business_owner" }]);
    const [invitation] = mine.body as { id: string }[];
    const accepted = await admin.request("POST", `/api/invitations/${invitation?.id}/accept`, {
      ...ACCEPT,
      business: { ...ACCEPT.business, name: "Paul's home" },
    });
    expect(accepted.status).toBe(200);
    expect(await t.db.user.count({ where: { email: "admin@example.com" } })).toBe(1);
    const memberships = await t.db.membership.findMany({
      where: { user: { email: "admin@example.com" } },
    });
    expect(memberships.map((m) => m.role).sort()).toEqual(["admin", "owner"]);
    expect(((await admin.request("GET", "/api/invitations/mine")).body as unknown[]).length).toBe(
      0,
    );
  });

  test("someone with only an invitation waiting signs in to accept it, and nothing more", async () => {
    await businessMember(t.db, { email: "owner@example.com", name: "Owner", role: "owner" });
    const ownerC = browser(api);
    await enrollAuthenticatorFor(api, ownerC, "owner@example.com");
    // Asha had an account and left every team; she is invited back.
    await platformMember(t.db, { email: "asha@example.com", name: "Asha", role: "operator" });
    await givePassword(api, "asha@example.com");
    await t.db.membership.updateMany({
      where: { user: { email: "asha@example.com" } },
      data: { status: "removed" },
    });
    const invited = await ownerC.request("POST", "/api/team/invitations", {
      email: "asha@example.com",
      role: "business_manager",
      venueIds: [],
    });
    expect(invited.status).toBe(201);
    const asha = browser(api);
    await asha.request("POST", "/api/auth/start", {});
    await asha.request("POST", "/api/auth/identify", { email: "asha@example.com" });
    const signedIn = await finishSignIn(
      asha,
      await asha.request("POST", "/api/auth/password", { password: TEST_PASSWORD }),
    );
    expect(signedIn).toMatchObject({ status: 200, body: { goTo: "/invite" } });
    expect((await asha.request("GET", "/api/me")).status).toBe(401);
    const [invitation] = (await asha.request("GET", "/api/invitations/mine")).body as {
      id: string;
    }[];
    expect(
      (await asha.request("POST", `/api/invitations/${invitation?.id}/accept`, {})).status,
    ).toBe(200);
    expect((await asha.request("GET", "/api/me")).body).toMatchObject({
      active: { role: "business_manager" },
    });
  });

  test("an address HashiNet knows under another live account of auth's is someone new", async () => {
    // Asha changed her address at auth, from a@ to b@; HashiNet still has a@ for her. Someone
    // else is then invited at a@: they get an account of their own, never Asha's teams.
    const asha = await platformMember(t.db, {
      email: "a@example.com",
      name: "Asha",
      role: "admin",
    });
    const subject = (await t.db.user.findUniqueOrThrow({ where: { id: asha.id } })).subject;
    api.auth.addAccount("b@example.com", {
      sub: subject,
      password: TEST_PASSWORD,
      totpSecret: null,
      passkey: false,
    });
    await businessMember(t.db, { email: "owner@example.com", name: "Owner", role: "owner" });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "owner@example.com");
    await owner.request("POST", "/api/team/invitations", {
      email: "a@example.com",
      role: "business_manager",
      venueIds: [],
    });
    const newcomer = browser(api);
    const signedIn = await acceptInvitation(newcomer, invitationTokenFor(api, "a@example.com"), {
      givenName: "New",
      familyName: "Comer",
    });
    expect(signedIn.status).toBe(200);
    expect((await newcomer.request("GET", "/api/me")).body).toMatchObject({
      name: "New Comer",
      active: { role: "business_manager" },
      memberships: [{ role: "business_manager" }],
    });
    expect(await t.db.user.findUniqueOrThrow({ where: { id: asha.id } })).toMatchObject({
      email: "b@example.com",
      subject,
    });
  });

  test("when auth can't say whether the old account lives, the sign-in is refused as unavailable", async () => {
    const asha = await platformMember(t.db, {
      email: "a@example.com",
      name: "Asha",
      role: "admin",
    });
    const subject = (await t.db.user.findUniqueOrThrow({ where: { id: asha.id } })).subject;
    api.auth.unreachable.add(subject);
    await businessMember(t.db, { email: "owner@example.com", name: "Owner", role: "owner" });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "owner@example.com");
    await owner.request("POST", "/api/team/invitations", {
      email: "a@example.com",
      role: "business_manager",
      venueIds: [],
    });
    const newcomer = browser(api);
    const signedIn = await acceptInvitation(newcomer, invitationTokenFor(api, "a@example.com"), {
      givenName: "New",
      familyName: "Comer",
    });
    expect(signedIn).toMatchObject({ status: 403, body: { problem: "unavailable" } });
    expect(await t.db.user.findUniqueOrThrow({ where: { id: asha.id } })).toMatchObject({
      email: "a@example.com",
    });
  });

  test("an account of auth's with no name is refused, never named after its address", async () => {
    const c = await staff();
    await givePassword(api, "nameless@example.com");
    await c.request("POST", "/api/team/invitations", {
      email: "nameless@example.com",
      role: "manager",
    });
    const nameless = browser(api);
    await nameless.request("POST", "/api/auth/start", {});
    await nameless.request("POST", "/api/auth/identify", { email: "nameless@example.com" });
    const signedIn = await finishSignIn(
      nameless,
      await nameless.request("POST", "/api/auth/password", { password: TEST_PASSWORD }),
    );
    expect(signedIn).toMatchObject({ status: 403, body: { problem: "unavailable" } });
    expect(await t.db.user.count({ where: { email: "nameless@example.com" } })).toBe(0);
  });

  test("someone with no team and no invitation gets no session, and auth's is ended", async () => {
    await platformMember(t.db, { email: "gone@example.com", name: "Gone", role: "operator" });
    await givePassword(api, "gone@example.com");
    await t.db.membership.updateMany({
      where: { user: { email: "gone@example.com" } },
      data: { status: "removed" },
    });
    const c = browser(api);
    await c.request("POST", "/api/auth/start", {});
    await c.request("POST", "/api/auth/identify", { email: "gone@example.com" });
    const done = await c.request("POST", "/api/auth/password", { password: TEST_PASSWORD });
    const session = (done.body as { goTo: string }).goTo;
    expect(session).toContain("/api/auth/callback");
    expect(await finishSignIn(c, done)).toMatchObject({
      status: 403,
      body: { problem: "no-access" },
    });
    expect((await c.request("GET", "/api/me")).status).toBe(401);
    expect(await t.db.session.count()).toBe(0);
  });
});
