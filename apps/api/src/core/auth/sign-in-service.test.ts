import { describe, expect, test } from "bun:test";
import type { SignInConfig } from "../config/config.js";
import { HttpSignInService, SignInRefused, SignInUnavailable } from "./sign-in-service.js";

const config: SignInConfig = {
  serviceUrl: "http://signin.test",
  key: "k".repeat(32),
  issuer: "https://auth.test",
  clientId: "hashinet",
  clientSecret: "s".repeat(32),
};
const visitor = { ip: "203.0.113.9", agent: "test" };

/** The client against one answer of the service's. */
function answering(status: number, body: unknown) {
  const fetchFn = (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;
  return new HttpSignInService(config, fetchFn);
}

describe("HttpSignInService answers", () => {
  // The contract's table: a 401 is the person's wrong password or code, unless it refuses HashiNet's key.
  test.each([
    [401, "not-recognised"],
    [401, "wrong-code"],
    [410, "expired"],
    [429, "too-many"],
    [403, "needs-passkey"],
    [400, "weak-password"],
  ])("%i %s is the person's refusal", async (status, error) => {
    const failed = await answering(status, { error })
      .password(visitor, "flow", "pw")
      .catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(SignInRefused);
    expect((failed as SignInRefused).reason as string).toBe(error);
  });

  test("HashiNet's key refused, or an answer outside the set, is unavailable", async () => {
    for (const [status, body] of [
      [401, { error: "not-allowed" }],
      [413, { error: "too-large" }],
      [500, { error: "invalid" }],
    ] as const) {
      const failed = await answering(status, body)
        .password(visitor, "flow", "pw")
        .catch((e: unknown) => e);
      expect(failed).toBeInstanceOf(SignInUnavailable);
    }
  });

  test("an opened invitation names its address and ID, or is unavailable", async () => {
    const authorize = {
      client_id: "hashinet",
      redirect_uri: "https://hashinet.test/cb",
      scope: "openid",
      code_challenge: "c",
      state: "s",
    };
    const opened = { flow: "f", next: "set-up", email: "asha@example.com", inviter: "Neema" };
    const accept = (body: unknown) => answering(200, body).accept(visitor, authorize, "link");
    expect(await accept({ ...opened, invitation: "ab12" })).toMatchObject({
      email: "asha@example.com",
      invitation: "ab12",
    });
    const failed = await accept(opened).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(SignInUnavailable);
  });

  test("a person without an email is unavailable, never an empty address", async () => {
    const person = {
      givenName: "Asha",
      familyName: "Mushi",
      email: "asha@example.com",
      passkeys: 1,
      passkeyList: [
        { id: "pk1", name: "iCloud Keychain", addedAt: "2026-12-18T20:52:00Z", lastUsedAt: "" },
      ],
      password: true,
      totp: false,
    };
    expect(await answering(200, person).person(visitor, "1")).toEqual(person);
    for (const email of ["", null]) {
      const failed = await answering(200, { ...person, email })
        .person(visitor, "1")
        .catch((e: unknown) => e);
      expect(failed).toBeInstanceOf(SignInUnavailable);
    }
  });
});
