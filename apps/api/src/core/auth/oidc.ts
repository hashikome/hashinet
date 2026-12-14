import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import { z } from "zod";
import type { SignInConfig } from "../config/config.js";
import type { Authorize } from "./sign-in-service.js";
import { SignInUnavailable } from "./sign-in-service.js";

export const OIDC = Symbol("OIDC");

/** What HashiNet asks auth's token for: the person, and a refresh token for Confirm it's you. */
const SCOPE = "openid profile email offline_access";

/** Who signed in, from a verified ID token. */
export interface SignedIn {
  sub: string;
  email: string;
  /** The account's name in auth; empty when it has none. */
  name: string;
  refreshToken: string;
}

/**
 * HashiNet's OIDC application at auth (ADR-0019, 2): the authorize request the sign-in service
 * sends for it, the code exchanged for tokens at `done`, and a refresh right before Confirm it's you.
 */
export interface Oidc {
  /** A new authorize request with its PKCE verifier; `state` ties the callback to the attempt. */
  authorize(): { authorize: Authorize; verifier: string };
  exchange(code: string, verifier: string): Promise<SignedIn>;
  /** A fresh ID token, and the refresh token to keep (rotated or the same); null once auth
   * refuses it, as it does after the person is signed out everywhere, locked or removed. */
  refresh(refreshToken: string): Promise<{ idToken: string; refreshToken: string } | null>;
}

const tokens = z.object({
  id_token: z.string(),
  refresh_token: z.string().optional(),
});

const claims = z.object({
  sub: z.string().regex(/^\d{1,32}$/),
  email: z.string().default(""),
  name: z.string().default(""),
});

/** Zitadel's OIDC endpoints under its issuer. */
export class ZitadelOidc implements Oidc {
  private readonly keys: JWTVerifyGetKey;
  readonly redirectUri: string;

  constructor(
    private readonly config: SignInConfig,
    appUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.keys = createRemoteJWKSet(new URL(`${config.issuer}/oauth/v2/keys`));
    this.redirectUri = `${appUrl.replace(/\/+$/, "")}/api/auth/callback`;
  }

  authorize() {
    const verifier = randomBytes(32).toString("base64url");
    return {
      verifier,
      authorize: {
        client_id: this.config.clientId,
        redirect_uri: this.redirectUri,
        scope: SCOPE,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        state: randomBytes(24).toString("base64url"),
      },
    };
  }

  private async token(form: Record<string, string>): Promise<z.infer<typeof tokens> | null> {
    const basic = Buffer.from(
      `${encodeURIComponent(this.config.clientId)}:${encodeURIComponent(this.config.clientSecret)}`,
    ).toString("base64");
    let response: Response;
    try {
      response = await this.fetchFn(`${this.config.issuer}/oauth/v2/token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new SignInUnavailable(`auth's token endpoint can't be reached: ${String(error)}`);
    }
    if (response.status === 400 || response.status === 401) return null;
    if (!response.ok)
      throw new SignInUnavailable(`auth's token endpoint answered ${response.status}`);
    const parsed = tokens.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new SignInUnavailable("auth's token answer wasn't understood");
    return parsed.data;
  }

  private async verified(idToken: string): Promise<z.infer<typeof claims>> {
    const { payload } = await jwtVerify(idToken, this.keys, {
      issuer: this.config.issuer,
      audience: this.config.clientId,
      algorithms: ["RS256"],
    });
    return claims.parse(payload);
  }

  async exchange(code: string, verifier: string): Promise<SignedIn> {
    const answer = await this.token({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.redirectUri,
      code_verifier: verifier,
    });
    if (answer === null) throw new SignInUnavailable("auth refused HashiNet's code");
    if (answer.refresh_token === undefined) {
      throw new SignInUnavailable("auth gave no refresh token for HashiNet's code");
    }
    const person = await this.verified(answer.id_token);
    return { ...person, refreshToken: answer.refresh_token };
  }

  async refresh(refreshToken: string) {
    const answer = await this.token({ grant_type: "refresh_token", refresh_token: refreshToken });
    if (answer === null) return null;
    return { idToken: answer.id_token, refreshToken: answer.refresh_token ?? refreshToken };
  }
}
