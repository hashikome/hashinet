import { describe, expect, test } from "bun:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { SignInConfig } from "../config/config.js";
import { ZitadelOidc } from "./oidc.js";
import { SignInUnavailable } from "./sign-in-service.js";

const config: SignInConfig = {
  serviceUrl: "http://signin.test",
  key: "k".repeat(32),
  issuer: "https://auth.test",
  clientId: "hashinet",
  clientSecret: "s".repeat(32),
};
const keys = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(keys.publicKey)), kid: "1", alg: "RS256", use: "sig" };
const person = {
  sub: "42",
  email: "asha@example.com",
  email_verified: true,
  given_name: "Asha",
  family_name: "Mushi",
};

/** The client against a Zitadel that signs in account 42 and answers userinfo as given. */
async function exchanging(userinfo: () => Response) {
  const idToken = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "1" })
    .setSubject("42")
    .setIssuer(config.issuer)
    .setAudience(config.clientId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(keys.privateKey);
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    switch (String(url)) {
      case "https://auth.test/oauth/v2/token":
        return Response.json({ access_token: "access", id_token: idToken, refresh_token: "again" });
      case "https://auth.test/oauth/v2/keys":
        return Response.json({ keys: [jwk] });
      case "https://auth.test/oidc/v1/userinfo":
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer access");
        return userinfo();
      default:
        throw new Error(`Unexpected request to ${String(url)}`);
    }
  }) as unknown as typeof fetch;
  return new ZitadelOidc(config, "https://hashinet.test", fetchFn).exchange("code", "verifier");
}

describe("ZitadelOidc exchange", () => {
  test("the account comes from the ID token, its email and name from userinfo", async () => {
    expect(await exchanging(() => Response.json(person))).toEqual({
      sub: "42",
      email: "asha@example.com",
      name: "Asha Mushi",
      refreshToken: "again",
    });
  });

  test("auth's placeholder is no name", async () => {
    const signedIn = await exchanging(() =>
      Response.json({ ...person, given_name: "-", family_name: "-" }),
    );
    expect(signedIn.name).toBeNull();
  });

  test.each([
    ["another account's", () => Response.json({ ...person, sub: "43" })],
    ["without an email", () => Response.json({ ...person, email: "" })],
    ["with an unverified email", () => Response.json({ ...person, email_verified: false })],
    ["refused", () => Response.json({}, { status: 401 })],
    ["failing", () => Response.json({}, { status: 500 })],
    [
      "timing out",
      () => {
        throw new DOMException("timed out", "TimeoutError");
      },
    ],
  ])("userinfo %s stops the sign-in", async (_case, userinfo) => {
    const failed = await exchanging(userinfo).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(SignInUnavailable);
  });
});
