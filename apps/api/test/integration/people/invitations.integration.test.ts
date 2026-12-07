import { describe, expect, test } from "bun:test";
import { withdrawPasswordLinks } from "../../../src/core/auth/passwords.js";
import { DEFAULT_PACKAGES } from "../../../src/platform/bootstrap/bootstrap.js";
import { onSalePackages } from "../../../src/venues/packages/on-sale.js";
import {
  browser,
  type Client,
  enrollAuthenticatorFor,
  signInWithPassword,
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

/** The token from the newest invitation sent to `to`, waiting briefly: it is sent in the background. */
async function tokenFor(to: string, after = 0): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const found = api.email.sent
      .slice(after)
      .reverse()
      .find((m) => m.to === to && /#token=/.test(m.text));
    const token = found?.text.match(/#token=([A-Za-z0-9_-]+)/)?.[1];
    if (token) return token;
    await Bun.sleep(20);
  }
  throw new Error(`no invitation reached ${to}`);
}

const ACCEPT = {
  person: { name: "Baraka Mollel", phone: "0754 300 118" },
  business: { name: "Bahari Beach Bar", region: "Dar es Salaam", area: "Mjimwema, Kigamboni" },
  venue: { name: "Bahari Beach Bar", region: "Dar es Salaam", area: "Mjimwema, Kigamboni" },
};

async function defaults(): Promise<void> {
  await t.db.platformDefaultPackage.createMany({
    data: DEFAULT_PACKAGES.map((p, position) => ({ ...p, position })),
  });
}

describe("inviting a business", () => {
  test("HashiNet's admin invites by email; nothing is created but the invitation", async () => {
    const c = await staff();
    const before = api.email.sent.length;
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
    const token = await tokenFor("baraka@example.com", before);
    const row = await t.db.invitation.findFirstOrThrow();
    expect(row.tokenDigest).not.toBe(token);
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

describe("lapsed invitations", () => {
  test("stay listed 30 days to be sent again, then drop out; only a waiting one is accepted", async () => {
    const c = await staff();
    const before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email: "late@example.com" });
    const token = await tokenFor("late@example.com", before);
    const lapse = (daysAgo: number) =>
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

    await lapse(2);
    expect(await listed()).toMatchObject([{ state: "lapsed" }]);
    // A lapsed link is never accepted.
    const late = await browser(api).request("POST", "/api/invitations/accept/business", {
      token,
      ...ACCEPT,
    });
    expect(late.status).toBe(404);

    // Sent again: a new link, waiting for 72 hours.
    const [lapsed] = await listed();
    const again = await c.request("POST", `/api/invitations/${lapsed?.id}/resend`);
    expect(again.status).toBe(200);
    expect(await listed()).toMatchObject([{ state: "waiting" }]);

    // Lapsed for more than 30 days: no longer listed, and not deleted.
    await lapse(31);
    expect(await listed()).toEqual([]);
    expect(await t.db.invitation.count({ where: { email: "late@example.com" } })).toBe(1);
  });
});

describe("accepting an invitation to start a business", () => {
  test("creates the person, business, venue, packages and owner, then the owner signs in", async () => {
    await defaults();
    const c = await staff();
    const before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email: "baraka@example.com" });
    const token = await tokenFor("baraka@example.com", before);
    const guest = browser(api);

    const preview = await guest.request("POST", "/api/invitations/accept/preview", { token });
    expect(preview.body).toMatchObject({ email: "baraka@example.com", kind: "business_owner" });

    const accepted = await guest.request("POST", "/api/invitations/accept/business", {
      token,
      ...ACCEPT,
    });
    expect(accepted.status).toBe(201);
    const { email, signInToken } = accepted.body as { email: string; signInToken: unknown };
    expect(email).toBe("baraka@example.com");
    if (typeof signInToken !== "string") throw new Error("no sign-in token");
    // Accepting signs nobody in.
    expect((await guest.request("GET", "/api/me")).status).toBe(401);

    const user = await t.db.user.findUniqueOrThrow({ where: { email: "baraka@example.com" } });
    expect(user).toMatchObject({ name: "Baraka Mollel", phone: "+255754300118" });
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

    // The same link works once.
    const again = await guest.request("POST", "/api/invitations/accept/business", {
      token,
      ...ACCEPT,
    });
    expect(again.status).toBe(404);
    expect(await t.db.business.count()).toBe(1);

    // The link proved the address, so the owner chooses a password with the token the browser was
    // handed, once, and signs in with it into their own business, getting set up (ADR-0018, 5).
    const owner = browser(api);
    const chosen = { token: signInToken, newPassword: "bahari beach password" };
    expect((await owner.request("POST", "/api/auth/reset-password", chosen)).status).toBe(200);
    expect((await owner.request("POST", "/api/auth/reset-password", chosen)).status).toBe(400);
    // The token worked once, either way: a password chosen with it ends its passkey sign-in.
    const late = await browser(api).request("POST", "/api/auth/invitation/sign-in", {
      token: signInToken,
    });
    expect(late.status).toBe(400);
    expect(
      (await signInWithPassword(owner, "baraka@example.com", "bahari beach password")).status,
    ).toBe(200);
    // A first password is no change to warn about: no "changed" email.
    await Bun.sleep(100);
    const toBaraka = api.email.sent.filter((m) => m.to === "baraka@example.com");
    expect(toBaraka.some((m) => /password was changed/.test(m.subject))).toBe(false);
    expect((await owner.request("GET", "/api/me")).body).toMatchObject({
      active: { role: "owner", business: { name: "Bahari Beach Bar" }, access: "setup" },
      protection: { required: true, passkeys: 0, setupEndsAt: expect.any(String) },
    });
    // Getting set up, nothing sellable is offered yet.
    const capabilities = (
      (await owner.request("GET", "/api/me")).body as {
        active: { capabilities: string[] };
      }
    ).active.capabilities;
    expect(capabilities).toContain("package.manage");
    expect(capabilities).not.toContain("voucher.print");
  });

  test("a replaced, revoked, expired or unknown link is not found", async () => {
    const c = await staff();
    let before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email: "a@example.com" });
    const first = await tokenFor("a@example.com", before);
    before = api.email.sent.length;
    const second = (
      (await c.request("POST", "/api/invitations/businesses", { email: "a@example.com" })).body as {
        invitation: { id: string };
      }
    ).invitation;
    const replacement = await tokenFor("a@example.com", before);
    const guest = browser(api);
    const preview = (token: string) =>
      guest.request("POST", "/api/invitations/accept/preview", { token });
    expect((await preview(first)).status).toBe(404);
    expect((await preview(replacement)).status).toBe(200);

    before = api.email.sent.length;
    expect((await c.request("POST", `/api/invitations/${second.id}/resend`)).status).toBe(200);
    const resent = await tokenFor("a@example.com", before);
    expect((await preview(replacement)).status).toBe(404);
    expect((await preview(resent)).status).toBe(200);

    expect((await c.request("DELETE", `/api/invitations/${second.id}`)).status).toBe(204);
    expect((await preview(resent)).status).toBe(404);

    before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email: "late@example.com" });
    const late = await tokenFor("late@example.com", before);
    await t.db.invitation.updateMany({
      where: { email: "late@example.com" },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await preview(late)).status).toBe(404);
    expect((await preview("x".repeat(43))).status).toBe(404);
  });

  test("the owner's mobile number and the places are checked", async () => {
    const c = await staff();
    const before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email: "b@example.com" });
    const token = await tokenFor("b@example.com", before);
    const refused = await browser(api).request("POST", "/api/invitations/accept/business", {
      token,
      ...ACCEPT,
      person: { name: "B", phone: "12345" },
      venue: { ...ACCEPT.venue, region: "Narnia" },
    });
    expect(refused.status).toBe(400);
    expect(Object.keys((refused.body as { details: Record<string, string> }).details)).toEqual(
      expect.arrayContaining(["person.phone", "venue.region"]),
    );
    expect(await t.db.business.count()).toBe(0);
  });

  test("someone already on HashiNet keeps one identity and gains a workspace", async () => {
    const c = await staff();
    const before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email: "admin@example.com" });
    const token = await tokenFor("admin@example.com", before);
    const accepted = await browser(api).request("POST", "/api/invitations/accept/business", {
      token,
      ...ACCEPT,
      business: { ...ACCEPT.business, name: "Paul's home" },
    });
    expect(accepted.status).toBe(201);
    // They already have a password, so they sign in with it: no token to choose another.
    expect(accepted.body).toMatchObject({ signInToken: null });
    expect(await t.db.user.count({ where: { email: "admin@example.com" } })).toBe(1);
    const memberships = await t.db.membership.findMany({
      where: { user: { email: "admin@example.com" } },
    });
    expect(memberships.map((m) => m.role).sort()).toEqual(["admin", "owner"]);
  });
});

describe("an invitation's first sign-in, to create a passkey", () => {
  test("its token signs the browser in once, at the lowest level; a reset link's never does", async () => {
    await defaults();
    const c = await staff();
    const before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email: "baraka@example.com" });
    const token = await tokenFor("baraka@example.com", before);
    const accepted = await browser(api).request("POST", "/api/invitations/accept/business", {
      token,
      ...ACCEPT,
    });
    const { signInToken } = accepted.body as { signInToken: unknown };
    if (typeof signInToken !== "string") throw new Error("no sign-in token");

    // A reset link emailed to the same person is not an invitation: it signs nobody in.
    const asked = api.email.sent.length;
    await browser(api).request("POST", "/api/auth/request-password-reset", {
      email: "baraka@example.com",
    });
    const reset = await api.email.resetTokenFor("baraka@example.com", asked);
    const refused = browser(api);
    expect(
      (await refused.request("POST", "/api/auth/invitation/sign-in", { token: reset })).status,
    ).toBe(400);
    expect((await refused.request("GET", "/api/me")).status).toBe(401);

    // The invitation's token signs in, once, as weakly as a password does, until a passkey proves it.
    const owner = browser(api);
    const signedIn = await owner.request("POST", "/api/auth/invitation/sign-in", {
      token: signInToken,
    });
    expect(signedIn.status).toBe(200);
    expect((await owner.request("GET", "/api/me")).status).toBe(200);
    const user = await t.db.user.findUniqueOrThrow({ where: { email: "baraka@example.com" } });
    expect(await t.db.session.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({
      signedInWith: "password",
      provedAt: null,
    });
    const again = await browser(api).request("POST", "/api/auth/invitation/sign-in", {
      token: signInToken,
    });
    expect(again.status).toBe(400);

    // A passkey prompt cancelled there leaves the password: the same token still chooses one, which
    // signs that session out, as every password reset does.
    const chosen = { token: signInToken, newPassword: "bahari beach password" };
    expect((await owner.request("POST", "/api/auth/reset-password", chosen)).status).toBe(200);
    expect((await owner.request("GET", "/api/me")).status).toBe(401);
  });
  /** Invites `email` to start a business and accepts it, as a new person would. */
  async function accepted(c: Client, email: string, business = "Bahari Beach Bar") {
    const before = api.email.sent.length;
    await c.request("POST", "/api/invitations/businesses", { email });
    const token = await tokenFor(email, before);
    const reply = await browser(api).request("POST", "/api/invitations/accept/business", {
      token,
      ...ACCEPT,
      business: { ...ACCEPT.business, name: business },
    });
    expect(reply.status).toBe(201);
    return (reply.body as { signInToken: string | null }).signInToken;
  }

  test("a passkey withdraws the person's waiting password link, and no one else's", async () => {
    await defaults();
    const c = await staff();
    const baraka = await accepted(c, "baraka@example.com");
    const rehema = await accepted(c, "rehema@example.com", "Kona Coffee");
    if (baraka === null || rehema === null) throw new Error("no sign-in token");
    const user = await t.db.user.findUniqueOrThrow({ where: { email: "baraka@example.com" } });

    // As the passkey's registration does, for someone with no password.
    await withdrawPasswordLinks(t.db, user.id);
    const late = { token: baraka, newPassword: "bahari beach password" };
    expect((await browser(api).request("POST", "/api/auth/reset-password", late)).status).toBe(400);
    const other = { token: rehema, newPassword: "kona coffee password" };
    expect((await browser(api).request("POST", "/api/auth/reset-password", other)).status).toBe(
      200,
    );

    // Someone with a password keeps their reset link, and everything else waiting for them.
    const asked = api.email.sent.length;
    await browser(api).request("POST", "/api/auth/request-password-reset", {
      email: "rehema@example.com",
    });
    const reset = await api.email.resetTokenFor("rehema@example.com", asked);
    const rehemaId = (await t.db.user.findUniqueOrThrow({ where: { email: "rehema@example.com" } }))
      .id;
    await withdrawPasswordLinks(t.db, rehemaId);
    const kept = { token: reset, newPassword: "kona coffee password two" };
    expect((await browser(api).request("POST", "/api/auth/reset-password", kept)).status).toBe(200);
  });

  test("never past an authenticator app: no token for it, and no sign-in with one", async () => {
    await defaults();
    const c = await staff();
    const token = await accepted(c, "baraka@example.com");
    if (token === null) throw new Error("no sign-in token");
    // Someone with only the app, no password or passkey (it follows only a password sign-in).
    await t.db.user.update({
      where: { email: "baraka@example.com" },
      data: { twoFactorEnabled: true },
    });
    const refused = browser(api);
    expect((await refused.request("POST", "/api/auth/invitation/sign-in", { token })).status).toBe(
      400,
    );
    expect((await refused.request("GET", "/api/me")).status).toBe(401);
    // A second invitation hands them no token: they choose a password, then give the app's code.
    expect(await accepted(c, "baraka@example.com", "Bahari Two")).toBeNull();
  });

  test("a token is taken from the request body only, never from the address", async () => {
    const reply = await browser(api).request("POST", "/api/auth/reset-password?token=anything", {
      newPassword: "a long enough password",
    });
    expect(reply.status).toBe(400);
  });
});
