import { describe, expect, test } from "bun:test";
import {
  Client,
  enrollAuthenticatorFor,
  givePassword,
  signIn as signInAs,
  signInWithPassword,
  TEST_PASSWORD,
  totp,
  useApi,
} from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember } from "../people.js";

const t = useTestDatabase();
const api = useApi();

let nextIp = 1;
/** A fresh client address, so the per-address rate limits stay out of the way. */
function client(): Client {
  nextIp += 1;
  return new Client(() => api.url, `203.0.113.${nextIp % 250}`);
}

const signIn = (c: Client, email: string) => signInAs(api, c, email);
const enrollAuthenticator = (c: Client, email: string) => enrollAuthenticatorFor(api, c, email);
const requestReset = (c: Client, email: string) =>
  c.request("POST", "/api/auth/request-password-reset", { email });
const resetsTo = (to: string) =>
  api.email.sent.filter((m) => m.to === to && /Reset your/.test(m.subject)).length;
const NEW_PASSWORD = "another long password";

describe("sign-in", () => {
  test("a password signs active staff in", async () => {
    await businessMember(t.db, {
      email: "Manager@Example.com",
      name: "Manager",
      role: "venue_manager",
    });
    const c = client();
    expect((await c.request("GET", "/api/me")).status).toBe(401);
    expect((await signIn(c, "manager@example.com")).status).toBe(200);
    const me = await c.request("GET", "/api/me");
    expect(me.status).toBe(200);
    // A new venue manager signed in with a password alone may get set up, not sell (ADR-0011, 9).
    expect(me.body).toMatchObject({
      email: "manager@example.com",
      active: { role: "venue_manager", scope: "business", access: "setup" },
      protection: { required: true, authenticator: false, passkeys: 0, password: true },
    });
    expect((await t.db.membership.findFirstOrThrow()).lastUsedAt).not.toBeNull();
    expect((await t.db.session.findFirstOrThrow()).signedInWith).toBe("password");

    expect((await c.request("POST", "/api/auth/sign-out", {})).status).toBe(200);
    expect((await c.request("GET", "/api/me")).status).toBe(401);
  });

  test("a wrong password and a stranger's email get the same answer", async () => {
    await businessMember(t.db, {
      email: "staff@example.com",
      name: "Staff",
      role: "venue_manager",
    });
    await givePassword(api, "staff@example.com");
    const wrong = await signInWithPassword(client(), "staff@example.com", "not the password");
    const stranger = await signInWithPassword(client(), "stranger@example.com", "not the password");
    expect(wrong.status).toBe(401);
    expect(stranger).toEqual(wrong);
  });

  test("one address may try five passwords a minute", async () => {
    const c = client();
    for (let i = 0; i < 5; i++) {
      expect((await signInWithPassword(c, "nobody@example.com", "wrong password!")).status).toBe(
        401,
      );
    }
    expect((await signInWithPassword(c, "nobody@example.com", "wrong password!")).status).toBe(429);
  });

  test("removing a person's membership ends their session and stops their resets", async () => {
    const { membershipId: id } = await businessMember(t.db, {
      email: "leaver@example.com",
      name: "Leaver",
      role: "venue_manager",
    });
    const c = client();
    expect((await signIn(c, "leaver@example.com")).status).toBe(200);
    await t.db.membership.update({ where: { id }, data: { status: "removed" } });
    expect((await c.request("GET", "/api/me")).status).toBe(401);
    expect((await signInWithPassword(client(), "leaver@example.com")).status).toBe(403);

    expect((await requestReset(client(), "leaver@example.com")).status).toBe(200);
    await Bun.sleep(100);
    expect(resetsTo("leaver@example.com")).toBe(0);
  });

  test("only the sign-in routes HashiNet uses are reachable", async () => {
    const c = client();
    const routes: [string, string, unknown][] = [
      ["POST", "/api/auth/sign-up/email", { email: "x@example.com", password: "p", name: "x" }],
      ["POST", "/api/auth/email-otp/send-verification-otp", { email: "x@example.com" }],
      ["POST", "/api/auth/sign-in/magic-link", { email: "x@example.com" }],
      ["GET", "/api/auth/reset-password/some-token?callbackURL=https://evil.example", null],
      ["POST", "/api/auth/two-factor/disable", {}],
      ["POST", "/api/auth/two-factor/get-totp-uri", {}],
      ["POST", "/api/auth/update-user", { name: "x" }],
      ["POST", "/api/auth/change-email", { newEmail: "y@example.com" }],
      ["POST", "/api/auth/passkey/update-passkey", { id: "x", name: "x" }],
      ["GET", "/api/auth/passkey/list-user-passkeys", null],
    ];
    for (const [method, path, body] of routes) {
      expect((await c.request(method, path, body)).status).toBe(404);
    }
  });
});

describe("forgotten passwords", () => {
  test("staff and a stranger get the same answer, and only staff an email", async () => {
    await businessMember(t.db, {
      email: "staff@example.com",
      name: "Staff",
      role: "venue_manager",
    });
    const staff = await requestReset(client(), "staff@example.com");
    const stranger = await requestReset(client(), "stranger@example.com");
    expect(staff.status).toBe(200);
    expect(stranger).toEqual(staff);
    await api.email.resetTokenFor("staff@example.com");
    await Bun.sleep(100);
    expect(api.email.sent.some((m) => m.to === "stranger@example.com")).toBe(false);
  });

  test("the link goes to HashiNet's own page, whatever the request names", async () => {
    await businessMember(t.db, { email: "link@example.com", name: "Link", role: "venue_manager" });
    const before = api.email.sent.length;
    await client().request("POST", "/api/auth/request-password-reset", {
      email: "link@example.com",
      redirectTo: "https://evil.example/steal",
    });
    const mail = await api.email.waitFor("link@example.com", /Reset your/, before);
    expect(mail.text).toMatch(
      /http:\/\/localhost:3006\/reset-password#token=[\w-]+&email=link%40example\.com/,
    );
    expect(mail.text + mail.html).not.toContain("evil.example");
    expect(mail.text).toContain("It works once, for one hour.");
  });

  test("a reset sets the password once, signs out everywhere, and says so by email", async () => {
    await businessMember(t.db, {
      email: "forgot@example.com",
      name: "Forgot",
      role: "venue_manager",
    });
    const elsewhere = client();
    expect((await signIn(elsewhere, "forgot@example.com")).status).toBe(200);

    const before = api.email.sent.length;
    await requestReset(client(), "forgot@example.com");
    const token = await api.email.resetTokenFor("forgot@example.com", before);
    // Stored hashed: a copy of the database holds no live link.
    const stored = await t.db.verification.findMany();
    expect(stored.some((v) => v.identifier.includes(token) || v.value.includes(token))).toBe(false);

    const c = client();
    const short = await c.request("POST", "/api/auth/reset-password", {
      token,
      newPassword: "short",
    });
    expect(short.status).toBe(400);
    const reset = await c.request("POST", "/api/auth/reset-password", {
      token,
      newPassword: NEW_PASSWORD,
    });
    expect(reset.status).toBe(200);
    expect((await elsewhere.request("GET", "/api/me")).status).toBe(401);
    const told = await api.email.waitFor("forgot@example.com", /password was changed/, before);
    expect(told.text).toContain("The password for forgot@example.com on HashiNet was changed at");

    const again = await c.request("POST", "/api/auth/reset-password", {
      token,
      newPassword: "yet another long one",
    });
    expect(again.status).toBe(400);
    expect((await signInWithPassword(client(), "forgot@example.com")).status).toBe(401);
    expect((await signInWithPassword(client(), "forgot@example.com", NEW_PASSWORD)).status).toBe(
      200,
    );
  });

  test("someone with no password yet gets one by a reset", async () => {
    await businessMember(t.db, { email: "pkonly@example.com", name: "Pk", role: "venue_operator" });
    const before = api.email.sent.length;
    await requestReset(client(), "pkonly@example.com");
    const token = await api.email.resetTokenFor("pkonly@example.com", before);
    expect(
      (
        await client().request("POST", "/api/auth/reset-password", {
          token,
          newPassword: NEW_PASSWORD,
        })
      ).status,
    ).toBe(200);
    expect((await signInWithPassword(client(), "pkonly@example.com", NEW_PASSWORD)).status).toBe(
      200,
    );
    // Their first password: nothing changed, so no "changed" email.
    await Bun.sleep(100);
    const changed = api.email.sent.filter((m) => m.to === "pkonly@example.com");
    expect(changed.some((m) => /changed/.test(m.subject))).toBe(false);
  });

  test("a reset never skips the authenticator", async () => {
    await platformMember(t.db, { email: "tfa@example.com", name: "Tfa", role: "admin" });
    await enrollAuthenticator(client(), "tfa@example.com");
    const before = api.email.sent.length;
    await requestReset(client(), "tfa@example.com");
    const token = await api.email.resetTokenFor("tfa@example.com", before);
    const c = client();
    await c.request("POST", "/api/auth/reset-password", { token, newPassword: NEW_PASSWORD });
    expect((await c.request("GET", "/api/me")).status).toBe(401);
    expect((await signInWithPassword(c, "tfa@example.com", NEW_PASSWORD)).body).toMatchObject({
      twoFactorRedirect: true,
    });
    expect((await c.request("GET", "/api/me")).status).toBe(401);
  });

  test("one person receives at most five reset emails in fifteen minutes, from any address", async () => {
    await businessMember(t.db, {
      email: "flood@example.com",
      name: "Flood",
      role: "venue_manager",
    });
    for (let i = 0; i < 7; i++) {
      expect((await requestReset(client(), "flood@example.com")).status).toBe(200);
    }
    await Bun.sleep(200);
    expect(resetsTo("flood@example.com")).toBe(5);
  });
});

describe("changing the password", () => {
  test("takes the current one, signs out the other sessions, and keeps this one as it was", async () => {
    const person = await businessMember(t.db, {
      email: "change@example.com",
      name: "Change",
      role: "owner",
    });
    const other = client();
    expect((await signIn(other, "change@example.com")).status).toBe(200);
    const c = client();
    expect((await signIn(c, "change@example.com")).status).toBe(200);
    // As if this session had signed in with a passkey just now.
    await t.db.passkey.create({
      data: {
        id: Bun.randomUUIDv7(),
        userId: person.id,
        publicKey: "test-key",
        credentialID: "test-credential-change",
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
      },
    });
    const mine = await t.db.session.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    await t.db.session.update({
      where: { id: mine.id },
      data: { signedInWith: "passkey", provedAt: new Date(), provedWith: "passkey" },
    });
    expect((await c.request("GET", "/api/me")).body).toMatchObject({ active: { access: "full" } });

    const wrong = await c.request("POST", "/api/auth/change-password", {
      currentPassword: "not the password",
      newPassword: NEW_PASSWORD,
    });
    expect(wrong.status).toBe(400);

    const before = api.email.sent.length;
    const changed = await c.request("POST", "/api/auth/change-password", {
      currentPassword: TEST_PASSWORD,
      newPassword: NEW_PASSWORD,
      revokeOtherSessions: false,
    });
    expect(changed.status).toBe(200);
    expect((await other.request("GET", "/api/me")).status).toBe(401);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      active: { access: "full" },
      protection: { provedUntil: expect.any(String) },
    });
    await api.email.waitFor("change@example.com", /password was changed/, before);
    expect((await signInWithPassword(client(), "change@example.com", NEW_PASSWORD)).status).toBe(
      200,
    );
  });
});

describe("my profile", () => {
  test("anyone changes their own name, and only that", async () => {
    await businessMember(t.db, { email: "me@example.com", name: "Old", role: "venue_manager" });
    const c = client();
    await signIn(c, "me@example.com");
    const reply = await c.request("PUT", "/api/me", { name: "  New Name ", role: "admin" });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ name: "New Name", active: { role: "venue_manager" } });
    expect((await c.request("GET", "/api/me")).body).toMatchObject({ name: "New Name" });
    expect((await c.request("PUT", "/api/me", { name: "" })).status).toBe(400);
  });

  test("the theme is kept per person, system until chosen", async () => {
    await businessMember(t.db, { email: "me@example.com", name: "Me", role: "venue_operator" });
    const c = client();
    await signIn(c, "me@example.com");
    expect((await c.request("GET", "/api/me")).body).toMatchObject({ theme: "system" });
    expect((await c.request("PUT", "/api/me", { theme: "dark" })).body).toMatchObject({
      theme: "dark",
      name: "Me",
    });
    expect((await c.request("GET", "/api/me")).body).toMatchObject({ theme: "dark" });
    expect((await c.request("PUT", "/api/me", { theme: "sepia" })).status).toBe(400);
    expect((await c.request("PUT", "/api/me", {})).status).toBe(400);
  });
});

describe("protection is the session's, not the password's", () => {
  test("a passkey-protected person signed in with a password alone cannot add a second factor", async () => {
    const person = await businessMember(t.db, {
      email: "pk@example.com",
      name: "Passkey Person",
      role: "owner",
    });
    await t.db.passkey.create({
      data: {
        id: Bun.randomUUIDv7(),
        userId: person.id,
        publicKey: "test-key",
        credentialID: "test-credential",
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
      },
    });
    const c = client();
    expect((await signIn(c, "pk@example.com")).status).toBe(200);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      active: { access: "account" },
    });
    const enable = await c.request("POST", "/api/auth/two-factor/enable", {
      password: TEST_PASSWORD,
    });
    expect(enable.status).toBe(403);
    expect(enable.body).toMatchObject({ code: "PROOF_REQUIRED" });
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      active: { access: "account" },
      protection: { authenticator: false, passkeys: 1 },
    });
  });
});

describe("passkeys", () => {
  test("registration and sign-in both ask for user verification (ADR-0011, 9)", async () => {
    const c = client();
    const signInOptions = await c.request("GET", "/api/auth/passkey/generate-authenticate-options");
    expect(signInOptions.status).toBe(200);
    expect(signInOptions.body).toMatchObject({ userVerification: "required", rpId: "localhost" });

    await businessMember(t.db, {
      email: "pk@example.com",
      name: "Passkey",
      role: "venue_operator",
    });
    const operator = client();
    expect((await signIn(operator, "pk@example.com")).status).toBe(200);
    const register = await operator.request("GET", "/api/auth/passkey/generate-register-options");
    expect(register.status).toBe(200);
    expect(register.body).toMatchObject({
      rp: { id: "localhost", name: "HashiNet" },
      // Filed under the address the person signs in with, whatever name the client asks for.
      user: { name: "pk@example.com" },
      authenticatorSelection: { userVerification: "required" },
    });
    const asked = await operator.request(
      "GET",
      "/api/auth/passkey/generate-register-options?name=someone-else",
    );
    expect(asked.body).toMatchObject({ user: { name: "pk@example.com" } });
  });

  test("removing a passkey asks for proof first: a password alone cannot", async () => {
    const person = await businessMember(t.db, {
      email: "rm@example.com",
      name: "Rm",
      role: "owner",
    });
    const id = Bun.randomUUIDv7();
    await t.db.passkey.create({
      data: {
        id,
        userId: person.id,
        publicKey: "test-key",
        credentialID: "test-credential",
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
      },
    });
    const c = client();
    expect((await signIn(c, "rm@example.com")).status).toBe(200);
    const removed = await c.request("POST", "/api/auth/passkey/delete-passkey", { id });
    expect(removed.status).toBe(403);
    expect(removed.body).toMatchObject({ code: "PROOF_REQUIRED" });
    expect(await t.db.passkey.count({ where: { userId: person.id } })).toBe(1);
  });
});

describe("recovery codes", () => {
  test("new codes need a protected session, and a code signs in once", async () => {
    await platformMember(t.db, { email: "rc@example.com", name: "Rc", role: "admin" });
    const first = client();
    await enrollAuthenticator(first, "rc@example.com");
    const made = await first.request("POST", "/api/auth/two-factor/generate-backup-codes", {
      password: TEST_PASSWORD,
    });
    expect(made.status).toBe(200);
    const codes = (made.body as { backupCodes: string[] }).backupCodes;
    expect(codes.length).toBeGreaterThan(0);

    const c = client();
    expect((await signIn(c, "rc@example.com")).body).toMatchObject({ twoFactorRedirect: true });
    const used = await c.request("POST", "/api/auth/two-factor/verify-backup-code", {
      code: codes[0],
    });
    expect(used.status).toBe(200);
    // A recovery code is proof enough: the session may act.
    expect((await c.request("GET", "/api/me")).body).toMatchObject({ active: { access: "full" } });

    const again = client();
    await signIn(again, "rc@example.com");
    const reused = await again.request("POST", "/api/auth/two-factor/verify-backup-code", {
      code: codes[0],
    });
    expect(reused.status).toBe(401);
  });
});

describe("authenticator app", () => {
  test("an admin without one reaches only Account and security", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const c = client();
    expect((await signIn(c, "admin@example.com")).status).toBe(200);
    const me = await c.request("GET", "/api/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      active: { role: "admin", access: "account", capabilities: [] },
      protection: { required: true, authenticator: false },
    });
    const refused = await c.request("GET", "/api/venues");
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "PROTECTION_REQUIRED" });
  });

  test("once set up, sign-in needs the password and the code, and no device skips the code", async () => {
    await platformMember(t.db, { email: "owner@example.com", name: "Owner", role: "admin" });
    const first = client();
    const uri = await enrollAuthenticator(first, "owner@example.com");
    const enrolled = await first.request("GET", "/api/me");
    // Setting it up proves this session holds it, so the session may act at once.
    expect(enrolled.body).toMatchObject({
      active: { access: "full" },
      protection: { authenticator: true },
    });
    const again = await first.request("POST", "/api/auth/two-factor/enable", {
      password: TEST_PASSWORD,
    });
    expect(again.status).toBe(400);

    const c = client();
    const challenged = await signIn(c, "owner@example.com");
    expect(challenged.body).toMatchObject({ twoFactorRedirect: true });
    expect((await c.request("GET", "/api/me")).status).toBe(401);
    const wrong = await c.request("POST", "/api/auth/two-factor/verify-totp", { code: "000000" });
    expect(wrong.status).toBe(401);
    const verified = await c.request("POST", "/api/auth/two-factor/verify-totp", {
      code: totp(uri),
      trustDevice: true,
    });
    expect(verified.status).toBe(200);
    expect((await c.request("GET", "/api/me")).status).toBe(200);

    // Asked to trust this browser, HashiNet still asks for the authenticator next time.
    await c.request("POST", "/api/auth/sign-out", {});
    expect((await signIn(c, "owner@example.com")).body).toMatchObject({ twoFactorRedirect: true });
    expect((await c.request("GET", "/api/me")).status).toBe(401);
  });
});

describe("proof lasts 2 hours, and a wrong code proves nothing", () => {
  test("a failed authenticator check never upgrades a password session", async () => {
    await businessMember(t.db, { email: "new@example.com", name: "New", role: "owner" });
    const c = client();
    await signIn(c, "new@example.com");
    expect((await c.request("GET", "/api/me")).body).toMatchObject({ active: { access: "setup" } });
    const wrong = await c.request("POST", "/api/auth/two-factor/verify-totp", { code: "000000" });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      active: { access: "setup" },
      protection: { provedUntil: null },
    });
  });

  test("new recovery codes after 2 hours ask again; an authenticator code proves it afresh", async () => {
    await platformMember(t.db, { email: "late@example.com", name: "Late", role: "admin" });
    const c = client();
    const uri = await enrollAuthenticator(c, "late@example.com");
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      protection: { provedUntil: expect.any(String) },
    });
    await t.db.session.updateMany({ data: { provedAt: new Date(Date.now() - 3 * 3_600_000) } });
    const refused = await c.request("POST", "/api/auth/two-factor/generate-backup-codes", {
      password: TEST_PASSWORD,
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "PROOF_REQUIRED" });

    await Bun.sleep(1000); // a fresh 30-second step is not needed, but the code must not repeat
    const proved = await c.request("POST", "/api/auth/two-factor/verify-totp", { code: totp(uri) });
    expect(proved.status).toBe(200);
    expect(
      (
        await c.request("POST", "/api/auth/two-factor/generate-backup-codes", {
          password: TEST_PASSWORD,
        })
      ).status,
    ).toBe(200);
  });

  test("replacing the authenticator: proof first, then the old one stops and a new one is set up", async () => {
    await platformMember(t.db, { email: "swap@example.com", name: "Swap", role: "admin" });
    const c = client();
    const oldUri = await enrollAuthenticator(c, "swap@example.com");

    await t.db.session.updateMany({ data: { provedAt: null } });
    const refused = await c.request("POST", "/api/me/authenticator/replace", {
      password: TEST_PASSWORD,
    });
    expect(refused.status).toBe(403);
    expect(await t.db.twoFactor.count()).toBe(1);

    await t.db.session.updateMany({ data: { provedAt: new Date() } });
    // A wrong password stops the replacement before the old app goes.
    const wrongPassword = await c.request("POST", "/api/me/authenticator/replace", {
      password: "not the password",
    });
    expect(wrongPassword.status).toBe(400);
    expect(await c.request("POST", "/api/me/authenticator/replace", {})).toMatchObject({
      status: 400,
    });
    expect(await t.db.twoFactor.count()).toBe(1);
    const replaced = await c.request("POST", "/api/me/authenticator/replace", {
      password: TEST_PASSWORD,
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body).toMatchObject({ protection: { authenticator: false } });
    expect(await t.db.twoFactor.count()).toBe(0);
    expect((await t.db.auditLog.findMany()).map((a) => a.action)).toContain(
      "authenticator.replace",
    );

    const enabled = await c.request("POST", "/api/auth/two-factor/enable", {
      password: TEST_PASSWORD,
    });
    expect(enabled.status).toBe(200);
    const newUri = (enabled.body as { totpURI: string }).totpURI;
    expect(newUri).not.toBe(oldUri);
    expect(
      (await c.request("POST", "/api/auth/two-factor/verify-totp", { code: totp(newUri) })).status,
    ).toBe(200);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      protection: { authenticator: true },
    });

    // Signing in now takes the new app's code, and the old one's no longer works.
    const next = client();
    expect((await signIn(next, "swap@example.com")).body).toMatchObject({
      twoFactorRedirect: true,
    });
    const stale = await next.request("POST", "/api/auth/two-factor/verify-totp", {
      code: totp(oldUri),
    });
    expect(stale.status).toBe(401);
  });
});

describe("recovery codes are read off paper", () => {
  test("eight unambiguous codes, accepted in any case and spacing", async () => {
    await platformMember(t.db, { email: "paper@example.com", name: "Paper", role: "admin" });
    const first = client();
    await enrollAuthenticator(first, "paper@example.com");
    const codes = (
      (
        await first.request("POST", "/api/auth/two-factor/generate-backup-codes", {
          password: TEST_PASSWORD,
        })
      ).body as {
        backupCodes: string[];
      }
    ).backupCodes;
    expect(codes).toHaveLength(8);
    for (const code of codes) expect(code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);

    const c = client();
    await signIn(c, "paper@example.com");
    const typed = ` ${codes[1]?.toLowerCase().replace("-", " ")} `;
    expect(
      (await c.request("POST", "/api/auth/two-factor/verify-backup-code", { code: typed })).status,
    ).toBe(200);
  });
});

describe("adding a factor needs fresh proof", () => {
  test("a session that signed in with protection hours ago cannot add a factor until it proves again", async () => {
    const person = await businessMember(t.db, {
      email: "old@example.com",
      name: "Old",
      role: "owner",
    });
    await t.db.passkey.create({
      data: {
        id: Bun.randomUUIDv7(),
        userId: person.id,
        publicKey: "test-key",
        credentialID: "test-credential-old",
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
      },
    });
    const c = client();
    await signIn(c, "old@example.com");
    // As if this session had signed in with the passkey, three hours ago.
    await t.db.session.updateMany({
      data: {
        signedInWith: "passkey",
        provedAt: new Date(Date.now() - 3 * 3_600_000),
        provedWith: "passkey",
      },
    });
    const options = await c.request("GET", "/api/auth/passkey/generate-register-options");
    expect(options.status).toBe(403);
    expect(options.body).toMatchObject({ code: "PROOF_REQUIRED" });
    const enable = await c.request("POST", "/api/auth/two-factor/enable", {
      password: TEST_PASSWORD,
    });
    expect(enable.status).toBe(403);
    expect(await t.db.twoFactor.count()).toBe(0);

    await t.db.session.updateMany({ data: { provedAt: new Date() } });
    expect((await c.request("GET", "/api/auth/passkey/generate-register-options")).status).toBe(
      200,
    );
  });
});

describe("each change takes its own proof (ADR-0011, 9)", () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
  const proveWith = (
    provedWith: "passkey" | "authenticator" | "recovery_code",
    provedAt = new Date(),
  ) => t.db.session.updateMany({ data: { provedWith, provedAt } });
  const addPasskey = (userId: string) =>
    t.db.passkey.create({
      data: {
        id: Bun.randomUUIDv7(),
        userId,
        publicKey: "test-key",
        credentialID: `test-credential-${userId}`,
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
      },
    });

  test("new recovery codes take a passkey or the app, never a recovery code", async () => {
    await platformMember(t.db, { email: "codes@example.com", name: "Codes", role: "admin" });
    const c = client();
    await enrollAuthenticator(c, "codes@example.com");

    await proveWith("recovery_code");
    const refused = await c.request("POST", "/api/auth/two-factor/generate-backup-codes", {
      password: TEST_PASSWORD,
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "PROOF_REQUIRED" });
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      protection: {
        proof: { newRecoveryCodes: { needed: true, accepts: ["passkey", "authenticator"] } },
      },
    });

    await proveWith("passkey");
    expect(
      (
        await c.request("POST", "/api/auth/two-factor/generate-backup-codes", {
          password: TEST_PASSWORD,
        })
      ).status,
    ).toBe(200);
  });

  test("replacing the app takes its code or a recovery code, given just now; a passkey can't", async () => {
    await platformMember(t.db, { email: "rep@example.com", name: "Rep", role: "admin" });
    const c = client();
    await enrollAuthenticator(c, "rep@example.com");

    await proveWith("passkey");
    expect(
      (await c.request("POST", "/api/me/authenticator/replace", { password: TEST_PASSWORD }))
        .status,
    ).toBe(403);
    await proveWith("authenticator", minutesAgo(10));
    expect(
      (await c.request("POST", "/api/me/authenticator/replace", { password: TEST_PASSWORD }))
        .status,
    ).toBe(403);
    expect((await c.request("GET", "/api/me")).body).toMatchObject({
      protection: {
        proof: {
          replaceAuthenticator: { needed: true, accepts: ["authenticator", "recovery_code"] },
        },
      },
    });
    expect(await t.db.twoFactor.count()).toBe(1);

    await proveWith("recovery_code");
    expect(
      (await c.request("POST", "/api/me/authenticator/replace", { password: TEST_PASSWORD }))
        .status,
    ).toBe(200);
    expect(await t.db.twoFactor.count()).toBe(0);
  });

  test("removing the app takes the passkey that stays, and nothing else", async () => {
    const person = await platformMember(t.db, {
      email: "drop@example.com",
      name: "Drop",
      role: "admin",
    });
    const c = client();
    await enrollAuthenticator(c, "drop@example.com");

    // No passkey to stay: nothing removes the app this way.
    await proveWith("passkey");
    const alone = await c.request("POST", "/api/me/authenticator/remove", {});
    expect(alone.status).toBe(409);
    expect(alone.body).toMatchObject({ code: "PASSKEY_REQUIRED" });

    await addPasskey(person.id);
    expect((await c.request("GET", "/api/me/passkeys")).body).toEqual([
      expect.objectContaining({
        credentialId: `test-credential-${person.id}`,
        lastUsedAt: null,
      }),
    ]);
    await proveWith("authenticator");
    const withApp = await c.request("POST", "/api/me/authenticator/remove", {});
    expect(withApp.status).toBe(403);
    expect(withApp.body).toMatchObject({ code: "PROOF_REQUIRED" });
    expect(await t.db.twoFactor.count()).toBe(1);

    await proveWith("passkey");
    const removed = await c.request("POST", "/api/me/authenticator/remove", {});
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ protection: { authenticator: false, passkeys: 1 } });
    expect(await t.db.twoFactor.count()).toBe(0);
    expect((await t.db.auditLog.findMany()).map((a) => a.action)).toContain("authenticator.remove");
    // The passkey goes on protecting the sign-in.
    expect((await c.request("GET", "/api/me")).body).toMatchObject({ active: { access: "full" } });
  });

  test("a proof with no factor recorded counts for nothing", async () => {
    await platformMember(t.db, { email: "bare@example.com", name: "Bare", role: "admin" });
    const c = client();
    await enrollAuthenticator(c, "bare@example.com");
    await t.db.session.updateMany({ data: { provedAt: new Date(), provedWith: null } });
    expect(
      (
        await c.request("POST", "/api/auth/two-factor/generate-backup-codes", {
          password: TEST_PASSWORD,
        })
      ).status,
    ).toBe(403);
  });
});
