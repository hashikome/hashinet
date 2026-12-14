import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, trustedOrigins } from "./config.js";

const BASE = {
  DATABASE_URL: "postgresql://hashinet:hashinet@127.0.0.1:5438/hashinet",
  ENCRYPTION_KEY: "ab".repeat(32),
  PIN_KEY: "ef".repeat(32),
};

const SIGN_IN = {
  SIGNIN_URL: "http://auth_auth-signin:8080/",
  SIGNIN_KEY: "k".repeat(32),
  OIDC_ISSUER: "https://auth.hashikome.com",
  OIDC_CLIENT_ID: "1234567890@hashinet",
  OIDC_CLIENT_SECRET: "s".repeat(32),
};

describe("loadConfig", () => {
  test("the outboxes and the brand store default to data/ at the repository root", () => {
    // The defaults are found from config.ts's own place, so a move that changes its depth breaks
    // them (it did once); the root comes from git here, independently of that place.
    const root = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"]).stdout.toString().trim();
    const config = loadConfig(BASE);
    expect(config.email.outboxDir).toBe(join(root, "data/email/"));
    expect(config.providers.context.dataDir).toBe(join(root, "data/"));
    expect(config.brand.storeDir).toBe(join(root, "data/brand/"));
  });

  test("defaults fill everything optional", () => {
    const config = loadConfig(BASE);
    expect(config.port).toBe(4006);
    expect(config.encryptionKey).toHaveLength(32);
    expect(config.routerManagementUrl).toBeNull();
    expect(config.telemetry.sentryDsn).toBeNull();
    expect(config.email.outboxDir).toMatch(/\/data\/email\/$/);
  });

  test("the former host is trusted only when named", () => {
    expect(trustedOrigins(loadConfig(BASE))).toEqual(["http://localhost:3006"]);
    const moved = loadConfig({
      ...BASE,
      FRONTEND_ORIGIN: "https://hashinet.app",
      FORMER_ORIGIN: "https://hashinet.hashikome.com",
    });
    expect(trustedOrigins(moved)).toEqual([
      "https://hashinet.app",
      "https://hashinet.hashikome.com",
    ]);
  });

  test("the image's revision names Sentry's release; a local build has none", () => {
    expect(loadConfig({ ...BASE, HASHINET_REVISION: "abc123" }).telemetry.release).toBe("abc123");
    expect(loadConfig({ ...BASE, HASHINET_REVISION: "" }).telemetry.release).toBeNull();
    expect(loadConfig(BASE).telemetry.release).toBeNull();
  });

  test("a missing or malformed secret stops startup, naming the variable", () => {
    expect(() => loadConfig({ DATABASE_URL: BASE.DATABASE_URL })).toThrow(/ENCRYPTION_KEY/);
    expect(() => loadConfig({ ...BASE, ENCRYPTION_KEY: "short" })).toThrow(/64 hex/);
    expect(() => loadConfig({ ...BASE, DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
  });

  test("providers are chosen by name, and their settings read as secrets are", () => {
    const off = loadConfig(BASE).providers;
    expect([off.payments, off.sms]).toEqual([null, null]);
    const dir = mkdtempSync(join(tmpdir(), "hashinet-secret-"));
    writeFileSync(join(dir, "key"), "from-a-file\n");
    const chosen = loadConfig({
      ...BASE,
      PAYMENTS_PROVIDER: "snippe",
      SMS_PROVIDER: "briq",
      SNIPPE_API_KEY_FILE: join(dir, "key"),
      BRIQ_APP_ID: "app",
    }).providers;
    expect([chosen.payments, chosen.sms]).toEqual(["snippe", "briq"]);
    expect(chosen.context.setting("SNIPPE_API_KEY")).toBe("from-a-file");
    expect(chosen.context.setting("BRIQ_APP_ID")).toBe("app");
    expect(chosen.context.setting("BRIQ_API_KEY")).toBeNull();
  });

  test("production requires email delivery, the trusted proxies and sign-in through auth", () => {
    const production = { ...BASE, NODE_ENV: "production" };
    expect(() => loadConfig(production)).toThrow(/RESEND_API_KEY: required in production/);
    expect(() => loadConfig(production)).toThrow(/TRUSTED_PROXIES: required in production/);
    expect(() => loadConfig(production)).toThrow(/SIGNIN_KEY: required in production/);
    expect(() => loadConfig({ ...BASE, RESEND_API_KEY: "re_test" })).toThrow(
      /HASHINET_SUPPORT_INBOX: required with RESEND_API_KEY/,
    );
    const config = loadConfig({
      ...production,
      RESEND_API_KEY: "re_test",
      EMAIL_FROM: "HashiNet <hashinet@notify.example.com>",
      HASHINET_SUPPORT_INBOX: "support@example.com",
      R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      R2_BUCKET: "hashinet",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
      TRUSTED_PROXIES: "10.0.1.0/24, 10.0.2.5",
      ...SIGN_IN,
    });
    expect(config.trustedProxies).toEqual(["10.0.1.0/24", "10.0.2.5"]);
    expect(config.email.supportInbox).toBe("support@example.com");
    expect(config.signIn).toEqual({
      serviceUrl: "http://auth_auth-signin:8080",
      key: "k".repeat(32),
      issuer: "https://auth.hashikome.com",
      clientId: "1234567890@hashinet",
      clientSecret: "s".repeat(32),
    });
    // The stand-in for auth is for development only.
    expect(() => loadConfig({ ...production, SIGNIN_STAND_IN: "true" })).toThrow(
      /SIGNIN_STAND_IN: never in production/,
    );
  });

  test("the sign-in settings go together: all five or none", () => {
    expect(loadConfig(BASE).signIn).toBeNull();
    expect(() => loadConfig({ ...BASE, SIGNIN_URL: SIGN_IN.SIGNIN_URL })).toThrow(
      /SIGNIN_KEY: required with the other sign-in settings/,
    );
    expect(
      loadConfig({ ...BASE, ...SIGN_IN, OIDC_ISSUER: "https://auth.hashikome.com/" }).signIn,
    ).toMatchObject({
      issuer: "https://auth.hashikome.com",
    });
  });

  test("the tunnel settings go together, and management must be the platform's address", () => {
    const tunnel = {
      ...BASE,
      TUNNEL_NETWORK: "10.88.0.0/16",
      TUNNEL_PLATFORM_PUBLIC_KEY: `${"A".repeat(43)}=`,
      TUNNEL_ENDPOINT: "tunnel.example.com:51820",
    };
    expect(loadConfig(BASE).tunnel).toBeNull();
    expect(() => loadConfig({ ...BASE, TUNNEL_NETWORK: "10.88.0.0/16" })).toThrow(/together/);
    expect(() => loadConfig(tunnel)).toThrow(/platform's tunnel address 10.88.0.1/);
    expect(() => loadConfig({ ...tunnel, ROUTER_MANAGEMENT_URL: "http://10.88.0.9:8080" })).toThrow(
      /10.88.0.1/,
    );
    const config = loadConfig({ ...tunnel, ROUTER_MANAGEMENT_URL: "http://10.88.0.1:8080" });
    expect(config.tunnel).toEqual({
      network: "10.88.0.0/16",
      platformPublicKey: `${"A".repeat(43)}=`,
      endpointHost: "tunnel.example.com",
      endpointPort: 51820,
    });
  });

  test("blank optional values count as unset", () => {
    expect(loadConfig({ ...BASE, PORTAL_ORIGIN: "", PORT: " " }).portalOrigin).toBeNull();
  });
});
