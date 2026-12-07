import { describe, expect, test } from "bun:test";
import {
  Client,
  enrollAuthenticatorFor,
  signIn as signInAs,
  signInWithPassword,
  useApi,
} from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, type Person, platformMember } from "../people.js";

const t = useTestDatabase();
const api = useApi();

let nextIp = 100;
/** A fresh client address, so the per-address rate limits stay out of the way. */
function client(): Client {
  nextIp += 1;
  return new Client(() => api.url, `198.51.100.${nextIp % 250}`);
}

/** Someone on HashiNet's team, signed in with their authenticator, as the support step needs. */
async function staff(email: string, role: "admin" | "manager" | "operator" = "admin") {
  const person = await platformMember(t.db, { email, name: email.split("@")[0] ?? email, role });
  const c = client();
  await enrollAuthenticatorFor(api, c, email);
  return { person, c };
}

const reset = (c: Client, target: Person, lost: "authenticator" | "everything") =>
  c.request("POST", `/api/team/${target.membershipId}/sign-in-reset`, { lost });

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

describe("support resets a sign-in (ADR-0018)", () => {
  test("lost the app: it goes, they're signed out, and their password signs in without a code", async () => {
    const { c } = await staff("admin@example.com");
    const hamisi = await staff("hamisi@example.com", "operator");
    expect((await hamisi.c.request("GET", "/api/me")).status).toBe(200);

    const before = api.email.sent.length;
    expect((await reset(c, hamisi.person, "authenticator")).status).toBe(204);
    // The person is told, and told to say so if they didn't ask.
    const told = await api.email.waitFor(
      "hamisi@example.com",
      /Your HashiNet authenticator app was removed/,
      before,
    );
    expect(told.text).toContain("If you didn't ask HashiNet's support for this");
    expect((await hamisi.c.request("GET", "/api/me")).status).toBe(401);
    expect(await t.db.twoFactor.count({ where: { userId: hamisi.person.id } })).toBe(0);
    const again = await signInWithPassword(client(), "hamisi@example.com");
    expect(again.status).toBe(200);
    expect(again.body).not.toMatchObject({ twoFactorRedirect: true });
    expect(await t.db.auditLog.findFirst({ where: { action: "signin.reset" } })).toMatchObject({
      targetType: "membership",
      targetId: hamisi.person.membershipId,
      change: { before: { lost: null }, after: { lost: "authenticator" } },
    });
    // Nothing left to remove.
    expect((await reset(c, hamisi.person, "authenticator")).status).toBe(409);
  });

  test("lost every way in: a business owner's passkeys and app go, and the emailed link works", async () => {
    const { c } = await staff("admin@example.com");
    const owner = await staff("neema@example.com", "operator");
    await t.db.membership.update({
      where: { id: owner.person.membershipId },
      data: { status: "removed" },
    });
    const neema = await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
    });
    await addPasskey(neema.id);

    const sent = api.email.sent.length;
    expect((await reset(c, neema, "everything")).status).toBe(204);
    expect(await t.db.passkey.count({ where: { userId: neema.id } })).toBe(0);
    expect(await t.db.twoFactor.count({ where: { userId: neema.id } })).toBe(0);
    expect(await t.db.session.count({ where: { userId: neema.id } })).toBe(0);

    // The old password is gone too: only the emailed link gets back in.
    expect((await signInWithPassword(client(), "neema@example.com")).status).toBe(401);
    const told = await api.email.waitFor(
      "neema@example.com",
      /Your HashiNet sign-in was reset/,
      sent,
    );
    expect(told.text).toContain("your passkeys, authenticator app and password are removed");
    const token = await api.email.resetTokenFor("neema@example.com", sent);
    const chosen = { token, newPassword: "a new password for neema" };
    expect((await client().request("POST", "/api/auth/reset-password", chosen)).status).toBe(200);
    const signedIn = await signInWithPassword(client(), "neema@example.com", chosen.newPassword);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body).not.toMatchObject({ twoFactorRedirect: true });
  });

  test("only HashiNet's admin and managers, for their team below them or an owner", async () => {
    const admin = await staff("admin@example.com");
    const manager = await staff("manager@example.com", "manager");
    const operator = await staff("operator@example.com", "operator");
    const otherAdmin = await staff("second@example.com");
    const businessManager = await businessMember(t.db, {
      email: "grace@example.com",
      name: "Grace",
      role: "business_manager",
    });

    // Never one's own, never someone at or above, never a business's staff below its owner.
    expect((await reset(admin.c, admin.person, "authenticator")).status).toBe(400);
    expect((await reset(admin.c, otherAdmin.person, "authenticator")).status).toBe(403);
    expect((await reset(manager.c, admin.person, "authenticator")).status).toBe(403);
    expect((await reset(admin.c, businessManager, "everything")).status).toBe(403);
    // An operator resets nobody.
    expect((await reset(operator.c, manager.person, "authenticator")).status).toBe(403);

    // Decided by the person: an owner who is also HashiNet's admin is out of a manager's reach.
    const alsoOwner = await businessMember(t.db, {
      email: "admin@example.com",
      name: "Admin",
      role: "owner",
    });
    expect((await reset(manager.c, alsoOwner, "everything")).status).toBe(403);
    expect(await t.db.twoFactor.count({ where: { userId: admin.person.id } })).toBe(1);
  });

  test("a password alone never resets anyone's sign-in", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const c = client();
    expect((await signInAs(api, c, "admin@example.com")).status).toBe(200);
    const hamisi = await platformMember(t.db, {
      email: "hamisi@example.com",
      name: "Hamisi",
      role: "operator",
    });
    expect((await reset(c, hamisi, "authenticator")).status).toBe(403);
  });
});
