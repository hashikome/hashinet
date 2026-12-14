import { describe, expect, test } from "bun:test";
import type { SignInAnswer } from "@hashinet/types";
import { SignInRefused, SignInUnavailable } from "../../../src/core/auth/sign-in-service.js";
import { totpCode } from "../../../src/core/auth/stand-in.js";
import {
  browser,
  type Client,
  enrollAuthenticatorFor,
  finishSignIn,
  givePassword,
  type Reply,
  signIn,
  signInWithPassword,
  TEST_PASSWORD,
  useApi,
} from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember } from "../people.js";

const t = useTestDatabase();
const api = useApi();

const step = (r: Reply) => r.body as SignInAnswer;

/** Starts a sign-in and gives the address, as the sign-in page's first screen does. */
async function begin(c: Client, email: string): Promise<Reply> {
  expect((await c.request("POST", "/api/auth/start", {})).status).toBe(200);
  return c.request("POST", "/api/auth/identify", { email });
}

async function sessionOf(email: string) {
  return t.db.session.findFirstOrThrow({ where: { user: { email } } });
}

describe("signing in with a password", () => {
  test("each step goes through auth; the callback starts HashiNet's own session", async () => {
    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    await givePassword(api, "musa@example.com");
    const c = browser(api);
    const started = await c.request("POST", "/api/auth/start", {});
    expect(started).toMatchObject({ status: 200, body: { step: "email", goTo: null } });
    // The flow, verifier and state stay with the API: the browser holds only the attempt's cookie.
    expect(JSON.stringify(started.body)).not.toMatch(/flow|verifier|state/);
    expect(c.has("hashinet_sign_in")).toBe(true);
    expect(
      step(await c.request("POST", "/api/auth/identify", { email: "Musa@Example.com" })),
    ).toMatchObject({
      step: "choose",
      email: "musa@example.com",
    });
    const done = await c.request("POST", "/api/auth/password", { password: TEST_PASSWORD });
    expect(step(done).step).toBe("done");
    expect(step(done).goTo).toContain("/api/auth/callback?code=");
    expect(await finishSignIn(c, done)).toMatchObject({ status: 200, body: { goTo: "/" } });
    expect(c.has("hashinet_session")).toBe(true);
    expect(c.has("hashinet_sign_in")).toBe(false);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      email: "musa@example.com",
      active: { role: "venue_operator", access: "full" },
    });
    // HashiNet keeps no credential: the token's digest, how it signed in, auth's session, the
    // refresh token sealed.
    const session = await sessionOf("musa@example.com");
    expect(session).toMatchObject({
      signedInWith: "password",
      changeFlow: null,
      changesUntil: null,
    });
    expect(session.refreshToken).toMatch(/^v1:/);
    expect(await t.db.signInAttempt.count()).toBe(0);
  });

  test("a wrong password and an unknown address get the same answer", async () => {
    await platformMember(t.db, { email: "asha@example.com", name: "Asha", role: "manager" });
    await givePassword(api, "asha@example.com");
    const wrong = browser(api);
    await begin(wrong, "asha@example.com");
    const refused = await wrong.request("POST", "/api/auth/password", {
      password: "not it at all",
    });
    const unknown = browser(api);
    await begin(unknown, "nobody@example.com");
    const alike = await unknown.request("POST", "/api/auth/password", { password: TEST_PASSWORD });
    expect(refused).toMatchObject({ status: 400, body: { code: "NOT_RECOGNISED" } });
    expect(alike.body).toEqual(refused.body);
    expect((await wrong.request("GET", "/api/me")).status).toBe(401);
  });

  test("a password alone keeps a protected role to Account and security", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const c = browser(api);
    expect((await signIn(api, c, "admin@example.com")).status).toBe(200);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      active: { access: "account", capabilities: [] },
      protection: { required: true, authenticator: false, passkeys: 0, changesUntil: null },
    });
    expect((await c.request("GET", "/api/me/sign-in")).status).toBe(200);
    expect(await c.request("GET", "/api/venues")).toMatchObject({
      status: 403,
      body: { code: "PROTECTION_REQUIRED" },
    });
  });
});

describe("the authenticator and passkeys", () => {
  test("a password then the authenticator's code: full access, and changes allowed for 10 minutes", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const uri = await enrollAuthenticatorFor(api, browser(api), "admin@example.com");
    const secret = new URL(uri).searchParams.get("secret") ?? "";
    const c = browser(api);
    await begin(c, "admin@example.com");
    expect(
      step(await c.request("POST", "/api/auth/password", { password: TEST_PASSWORD })),
    ).toMatchObject({
      step: "totp",
    });
    expect(await c.request("POST", "/api/auth/totp", { code: "000000" })).toMatchObject({
      status: 400,
      body: { code: "WRONG_CODE" },
    });
    const done = await c.request("POST", "/api/auth/totp", { code: totpCode(secret) });
    expect((await finishSignIn(c, done)).status).toBe(200);
    const me = (await c.request("GET", "/api/me")).body;
    expect(me).toMatchObject({
      active: { access: "full" },
      protection: { authenticator: true, changesUntil: expect.any(String) },
    });
    expect(
      await t.db.user.findUniqueOrThrow({ where: { email: "admin@example.com" } }),
    ).toMatchObject({
      hasAuthenticator: true,
    });
  });

  test("a passkey signs in on its own, and HashiNet marks it used", async () => {
    const owner = await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
    });
    const account = api.auth.addAccount("neema@example.com", {
      sub: (await t.db.user.findUniqueOrThrow({ where: { id: owner.id } })).subject,
      password: null,
      totpSecret: null,
      passkey: true,
    });
    const [held] = account.passkeys;
    await t.db.passkey.create({
      data: {
        id: held?.id ?? "",
        userId: owner.id,
        name: "Phone",
        credentialId: held?.credentialId ?? "",
      },
    });
    const c = browser(api);
    await begin(c, "neema@example.com");
    const options = await c.request("POST", "/api/auth/passkey/begin");
    expect(step(options).passkey).toMatchObject({
      challenge: expect.any(String),
      userVerification: "required",
    });
    expect(
      await c.request("POST", "/api/auth/passkey/finish", { credential: { id: "someone-else" } }),
    ).toMatchObject({ status: 400, body: { code: "NOT_RECOGNISED" } });
    const done = await c.request("POST", "/api/auth/passkey/finish", {
      credential: { id: held?.credentialId, type: "public-key" },
    });
    expect((await finishSignIn(c, done)).status).toBe(200);
    expect(await sessionOf("neema@example.com")).toMatchObject({ signedInWith: "passkey" });
    expect((await t.db.passkey.findFirstOrThrow()).lastUsedAt).toBeInstanceOf(Date);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      active: { access: "full" },
      protection: { passkeys: 1 },
    });
  });
});

describe("the callback and the attempt", () => {
  test("a callback works once, only in the browser that began it, and only with its state", async () => {
    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    await givePassword(api, "musa@example.com");
    const c = browser(api);
    await begin(c, "musa@example.com");
    const done = step(await c.request("POST", "/api/auth/password", { password: TEST_PASSWORD }));
    const callback = new URL(done.goTo ?? "");
    const path = `${callback.pathname}${callback.search}`;

    // Another browser with the link gets nothing: it has no attempt's cookie.
    const other = browser(api);
    const stolen = await other.request("GET", path);
    expect(stolen.headers.location).toMatch(/\/sign-in\?problem=expired$/);
    // The attempt was taken by that try: the code can't be used again, even by its own browser.
    const late = await c.request("GET", path);
    expect(late.headers.location).toMatch(/\/sign-in\?problem=expired$/);
    expect(await t.db.session.count()).toBe(0);
    const forged = await c.request("GET", "/api/auth/callback?code=x&state=y");
    expect(forged.headers.location).toMatch(/problem=expired$/);
    expect((await c.request("GET", "/api/auth/callback")).headers.location).toMatch(
      /problem=expired$/,
    );
  });

  test("a step without an attempt is refused, and only a path on HashiNet is returned to", async () => {
    const c = browser(api);
    expect(await c.request("POST", "/api/auth/identify", { email: "a@example.com" })).toMatchObject(
      {
        status: 410,
        body: { code: "FLOW_EXPIRED" },
      },
    );
    expect((await c.request("POST", "/api/auth/start", { next: "//evil.example/x" })).status).toBe(
      400,
    );
    expect(
      (await c.request("POST", "/api/auth/start", { next: "https://evil.example" })).status,
    ).toBe(400);

    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    await givePassword(api, "musa@example.com");
    await c.request("POST", "/api/auth/start", { next: "/vouchers?venue=1" });
    await c.request("POST", "/api/auth/identify", { email: "musa@example.com" });
    const done = await c.request("POST", "/api/auth/password", { password: TEST_PASSWORD });
    expect(await finishSignIn(c, done)).toMatchObject({ body: { goTo: "/vouchers" } });
  });

  test("a sign-in step needs the web's origin once a cookie is held", async () => {
    const c = browser(api);
    await c.request("POST", "/api/auth/start", {});
    const crossSite = await c.requestWith(
      "POST",
      "/api/auth/identify",
      JSON.stringify({ email: "a@example.com" }),
      { Origin: "https://evil.example", "Content-Type": "application/json" },
    );
    expect(crossSite.status).toBe(403);
  });

  test("auth down or refusing HashiNet's own client is unavailable, never the person's fault", async () => {
    const c = browser(api);
    const start = api.auth.start;
    api.auth.start = async () => {
      throw new SignInUnavailable("down");
    };
    const down = await c.request("POST", "/api/auth/start", {});
    api.auth.start = async () => {
      throw new SignInRefused("not-yours", null);
    };
    const notOurs = await c.request("POST", "/api/auth/start", {});
    api.auth.start = start;
    for (const reply of [down, notOurs]) {
      expect(reply).toMatchObject({ status: 503, body: { code: "SIGN_IN_UNAVAILABLE" } });
    }
  });

  test("too many tries says how long to wait", async () => {
    const c = browser(api);
    await begin(c, "a@example.com");
    const password = api.auth.password;
    api.auth.password = async () => {
      throw new SignInRefused("too-many", 300);
    };
    const refused = await c.request("POST", "/api/auth/password", { password: "x" });
    api.auth.password = password;
    expect(refused).toMatchObject({
      status: 429,
      body: {
        code: "TOO_MANY",
        message: "Too many tries. Try again in 5 minutes.",
        details: { retryAfter: "300" },
      },
    });
  });
});

describe("signing out", () => {
  test("ends HashiNet's session and auth's", async () => {
    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    const c = browser(api);
    await signIn(api, c, "musa@example.com");
    const { serviceSession } = await sessionOf("musa@example.com");
    expect(api.auth.sessionLive(serviceSession)).toBe(true);
    expect((await c.request("POST", "/api/auth/sign-out")).status).toBe(204);
    expect((await c.request("GET", "/api/me")).status).toBe(401);
    expect(api.auth.sessionLive(serviceSession)).toBe(false);
    expect(await t.db.session.count()).toBe(0);
  });
});

describe("resetting a password", () => {
  test("everyone gets the same answer; the link sets the password and signs in", async () => {
    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    await givePassword(api, "musa@example.com");
    const before = browser(api);
    expect((await signIn(api, before, "musa@example.com")).status).toBe(200);
    const asked = await browser(api).request("POST", "/api/auth/reset/request", {
      email: "musa@example.com",
    });
    const unknown = await browser(api).request("POST", "/api/auth/reset/request", {
      email: "nobody@example.com",
    });
    expect(asked).toMatchObject({ status: 200, body: { expiresIn: 3600 } });
    expect(unknown.body).toEqual(asked.body);
    const link = [...api.auth.sent].reverse().find((m) => m.kind === "reset");
    const c = browser(api);
    // The page shows the address first; checking leaves the link usable.
    expect(await c.request("POST", "/api/auth/reset/check", { token: link?.value })).toMatchObject({
      status: 200,
      body: { email: "musa@example.com" },
    });
    expect(await c.request("POST", "/api/auth/reset/check", { token: "1.wrong" })).toMatchObject({
      status: 400,
      body: { code: "WRONG_CODE" },
    });
    expect(
      await c.request("POST", "/api/auth/reset/complete", {
        token: "1.wrong",
        password: "x".repeat(12),
      }),
    ).toMatchObject({ status: 400, body: { code: "WRONG_CODE" } });
    const done = await c.request("POST", "/api/auth/reset/complete", {
      token: link?.value,
      password: "a brand new password",
    });
    expect((await finishSignIn(c, done)).status).toBe(200);
    expect(
      (await signInWithPassword(browser(api), "musa@example.com", "a brand new password")).status,
    ).toBe(200);
    // A reset ends the sessions from before it: one of them may be why it was reset.
    expect((await before.request("GET", "/api/me")).status).toBe(401);
  });
});

describe("Settings › Sign-in and security", () => {
  /** A business manager signed in with a password alone, with no protection yet. */
  async function manager(): Promise<Client> {
    await businessMember(t.db, {
      email: "daudi@example.com",
      name: "Daudi",
      role: "business_manager",
    });
    const c = browser(api);
    expect((await signIn(api, c, "daudi@example.com")).status).toBe(200);
    return c;
  }

  test("a password session confirms it's them with an emailed code, then adds a passkey", async () => {
    const c = await manager();
    expect((await c.request("GET", "/api/me/sign-in")).body).toMatchObject({
      password: { set: true },
      authenticator: false,
      passkeys: [],
      email: "daudi@example.com",
    });
    // A password sign-in can't change the sign-in on its own.
    expect(await c.request("POST", "/api/me/sign-in/passkeys/begin")).toMatchObject({
      status: 410,
      body: { code: "CONFIRM_REQUIRED" },
    });
    expect(step(await c.request("POST", "/api/me/sign-in/confirm/start"))).toMatchObject({
      step: "choose",
      ways: ["password"],
    });
    const codeSent = await c.request("POST", "/api/me/sign-in/confirm/password", {
      password: TEST_PASSWORD,
    });
    expect(step(codeSent)).toMatchObject({ step: "email-code", sent: { expiresIn: 600 } });
    const code = [...api.auth.sent].reverse().find((m) => m.kind === "code")?.value;
    expect(
      step(await c.request("POST", "/api/me/sign-in/confirm/email/confirm", { code })),
    ).toMatchObject({
      step: "confirmed",
    });

    expect(step(await c.request("POST", "/api/me/sign-in/passkeys/begin")).passkey).toMatchObject({
      challenge: expect.any(String),
    });
    expect(
      (
        await c.request("POST", "/api/me/sign-in/passkeys/finish", {
          credential: { id: "daudi-laptop", type: "public-key" },
          name: "Laptop",
        })
      ).status,
    ).toBe(204);
    // The first protection, set up from a password session, proves the session holds it.
    expect(await sessionOf("daudi@example.com")).toMatchObject({ signedInWith: "passkey" });
    expect((await c.request("GET", "/api/me/sign-in")).body).toMatchObject({
      passkeys: [{ name: "Laptop", credentialId: "daudi-laptop", addedAt: expect.any(String) }],
    });
    const actions = (await t.db.auditLog.findMany()).map((a) => a.action);
    expect(actions).toContain("passkey.add");
  });

  test("a new password ends the person's other sessions, and keeps this one", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const elsewhere = browser(api);
    await enrollAuthenticatorFor(api, elsewhere, "admin@example.com");
    const c = browser(api);
    await enrollAuthenticatorFor(api, c, "admin@example.com");
    const { serviceSession } = await t.db.session.findFirstOrThrow({
      orderBy: { createdAt: "asc" },
    });
    expect(
      (await c.request("PUT", "/api/me/sign-in/password", { password: "another long password" }))
        .status,
    ).toBe(204);
    expect((await c.request("GET", "/api/me")).status).toBe(200);
    expect((await elsewhere.request("GET", "/api/me")).status).toBe(401);
    expect(api.auth.sessionLive(serviceSession)).toBe(false);
  });

  test("an authenticator sign-in changes the name at once; turning the app off needs a passkey", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const c = browser(api);
    await enrollAuthenticatorFor(api, c, "admin@example.com");
    expect(
      (await c.request("PUT", "/api/me/sign-in/name", { givenName: "Paul", familyName: "John" }))
        .status,
    ).toBe(204);
    expect(api.auth.accountOf("admin@example.com")).toMatchObject({
      givenName: "Paul",
      familyName: "John",
    });
    expect(await c.request("DELETE", "/api/me/sign-in/authenticator")).toMatchObject({
      status: 403,
      body: { code: "NEEDS_PASSKEY" },
    });
    expect(
      (await c.request("PUT", "/api/me/sign-in/name", { givenName: "", familyName: "John" }))
        .status,
    ).toBe(400);
  });

  test("a Confirm it's you that auth can't start keeps the session's refreshed sign-in", async () => {
    const c = await manager();
    const subject = api.auth.accountOf("daudi@example.com")?.sub ?? "";
    api.auth.unreachable.add(subject);
    expect((await c.request("POST", "/api/me/sign-in/confirm/start")).status).toBe(503);
    api.auth.unreachable.delete(subject);
    expect(step(await c.request("POST", "/api/me/sign-in/confirm/start"))).toMatchObject({
      step: "choose",
    });
  });

  test("Confirm it's you after auth signed the person out everywhere signs HashiNet out too", async () => {
    const c = await manager();
    api.auth.revokeEverywhere("daudi@example.com");
    expect(await c.request("POST", "/api/me/sign-in/confirm/start")).toMatchObject({
      status: 401,
      body: { code: "SIGN_IN_REQUIRED" },
    });
    expect((await c.request("GET", "/api/me")).status).toBe(401);
  });

  test("an owner's protection, as auth last said, lets their venues serve", async () => {
    await businessMember(t.db, { email: "neema@example.com", name: "Neema", role: "owner" });
    const c = browser(api);
    await enrollAuthenticatorFor(api, c, "neema@example.com");
    const { ownerProtected } = await import("../../../src/core/access/owner-protected.js");
    const { businessId } = await t.db.membership.findFirstOrThrow({ where: { role: "owner" } });
    expect(await ownerProtected(t.db, businessId ?? "")).toBe(true);
  });
});

describe("leaving HashiNet", () => {
  test("the only owner can't; someone else leaves, their account deleted and signed out", async () => {
    const owner = await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
    });
    const c = browser(api);
    await enrollAuthenticatorFor(api, c, "neema@example.com");
    expect(await c.request("POST", "/api/me/sign-in/leave")).toMatchObject({
      status: 409,
      body: { code: "ONLY_OWNER" },
    });
    await businessMember(t.db, { email: "musa@example.com", name: "Musa", role: "venue_operator" });
    const musa = browser(api);
    await enrollAuthenticatorFor(api, musa, "musa@example.com");
    expect((await musa.request("POST", "/api/me/sign-in/leave")).status).toBe(204);
    expect((await musa.request("GET", "/api/me")).status).toBe(401);
    expect(api.auth.accountOf("musa@example.com")).toBeNull();
    expect(
      await t.db.membership.count({
        where: { user: { email: "musa@example.com" }, status: "active" },
      }),
    ).toBe(0);
    expect(owner.id).toEqual(expect.any(String));
  });
});
