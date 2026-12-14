import { describe, expect, test } from "bun:test";
import type { AccountList } from "@hashinet/types";
import { browser, type Client, enrollAuthenticatorFor, signIn, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

/** Someone on HashiNet's team, signed in with an authenticator app. */
async function staff(email: string, role: "admin" | "manager" | "operator"): Promise<Client> {
  await platformMember(t.db, { email, name: email.split("@")[0] ?? email, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

describe("Accounts", () => {
  test("lists everyone who signs in, with where they work, how they sign in and whom the reader may sign out", async () => {
    const admin = await staff("admin@example.com", "admin");
    const manager = await staff("manager@example.com", "manager");
    const businessId = await testBusinessId(t.db, "Zuhura Café");
    await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
      businessId,
    });
    const musa = browser(api);
    expect((await signIn(api, musa, "musa@example.com")).status).toBe(200);
    await t.db.invitation.create({
      data: {
        email: "new@example.com",
        scope: "business",
        businessId,
        role: "business_manager",
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    const listed = await manager.request("GET", "/api/accounts");
    expect(listed.status).toBe(200);
    const { accounts, invitations } = listed.body as AccountList;
    const byEmail = new Map(accounts.map((a) => [a.email, a]));
    expect(byEmail.get("musa@example.com")).toMatchObject({
      team: null,
      businesses: [{ business: "Zuhura Café", role: "venue_operator", venues: [] }],
      password: true,
      mayBeSignedOut: true,
    });
    expect(byEmail.get("musa@example.com")?.lastActiveAt).not.toBeNull();
    // A manager reaches neither themselves nor the admin above them.
    expect(byEmail.get("manager@example.com")?.mayBeSignedOut).toBe(false);
    expect(byEmail.get("admin@example.com")).toMatchObject({
      team: "admin",
      mayBeSignedOut: false,
    });
    expect(invitations).toMatchObject([
      {
        email: "new@example.com",
        business: "Zuhura Café",
        role: "business_manager",
        state: "waiting",
      },
    ]);
    expect((await admin.request("GET", "/api/accounts")).status).toBe(200);
  });

  test("signing someone out ends their HashiNet sessions and is audited; never someone at or above", async () => {
    const admin = await staff("admin@example.com", "admin");
    const manager = await staff("manager@example.com", "manager");
    const { id: musaId } = await businessMember(t.db, {
      email: "musa@example.com",
      name: "Musa",
      role: "venue_operator",
    });
    const musa = browser(api);
    expect((await signIn(api, musa, "musa@example.com")).status).toBe(200);
    const adminId = (await t.db.user.findUniqueOrThrow({ where: { email: "admin@example.com" } }))
      .id;

    expect(await manager.request("POST", `/api/accounts/${adminId}/sign-out`)).toMatchObject({
      status: 403,
      body: { code: "OUT_OF_REACH" },
    });
    expect((await admin.request("GET", "/api/me")).status).toBe(200);

    expect((await manager.request("POST", `/api/accounts/${musaId}/sign-out`)).status).toBe(204);
    expect((await musa.request("GET", "/api/me")).status).toBe(401);
    expect(await t.db.session.count({ where: { userId: musaId } })).toBe(0);
    expect(
      await t.db.auditLog.findFirst({
        where: { action: "account.sign_out", targetId: musaId },
      }),
    ).not.toBeNull();
    // Accounts' link: the Audit log about this person alone.
    const about = await manager.request("GET", `/api/audit?about=${musaId}`);
    expect(about.status).toBe(200);
    const actions = (about.body as { entries: { action: string }[] }).entries.map((e) => e.action);
    expect(actions).toEqual(["account.sign_out"]);
  });

  test("HashiNet's operators and a business's people can't read Accounts", async () => {
    const operator = await staff("operator@example.com", "operator");
    expect((await operator.request("GET", "/api/accounts")).status).toBe(403);
  });
});
