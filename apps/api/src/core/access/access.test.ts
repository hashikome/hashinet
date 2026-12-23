import { describe, expect, test } from "bun:test";
import type { MembershipRole } from "@hashinet/types";
import { allows, capabilitiesOf, needsProtectedSession } from "./policy.js";
import { accessLevel, type Principal } from "./principal.js";
import { venueScope } from "./venue-scope.js";

const day = 24 * 60 * 60 * 1000;
const now = new Date("2026-11-12T12:00:00Z");
const facts = (over: Partial<Parameters<typeof accessLevel>[0]>) => ({
  role: "owner" as MembershipRole,
  signedInWith: "password" as const,
  personProtected: false,
  membershipStartedAt: new Date(now.getTime() - day),
  now,
  ...over,
});

describe("sign-in protection (ADR-0011, 9)", () => {
  test("a session signed in with an authenticator or a passkey may act", () => {
    for (const signedInWith of ["authenticator", "passkey"] as const) {
      expect(accessLevel(facts({ signedInWith, personProtected: true }))).toBe("full");
    }
  });

  test("operators may sign in with a password alone", () => {
    expect(accessLevel(facts({ role: "venue_operator" }))).toBe("full");
  });

  test("platform staff with a password alone reach only Account and security", () => {
    for (const role of ["admin", "manager", "operator"] as const) {
      expect(accessLevel(facts({ role }))).toBe("account");
    }
  });

  test("an unprotected owner or manager gets set up for 7 days, then only Account", () => {
    for (const role of ["owner", "business_manager", "accountant", "venue_manager"] as const) {
      expect(accessLevel(facts({ role }))).toBe("setup");
      const later = new Date(now.getTime() - 8 * day);
      expect(accessLevel(facts({ role, membershipStartedAt: later }))).toBe("account");
    }
  });

  test("someone with a passkey who signed in with a password alone reaches only Account", () => {
    expect(accessLevel(facts({ personProtected: true }))).toBe("account");
  });

  test("selling needs a protected session", () => {
    expect(needsProtectedSession("sale.record")).toBe(true);
    expect(needsProtectedSession("package.read")).toBe(false);
  });
});

describe("the policy (ADR-0011)", () => {
  test("business-wide prices are the owner's alone", () => {
    expect(allows("owner", "package.manage")).toBe(true);
    for (const role of ["business_manager", "venue_manager", "venue_operator", "admin"] as const) {
      expect(allows(role, "package.manage")).toBe(false);
    }
  });

  test("the platform sees no guest's codes, sessions or devices (ADR-0014)", () => {
    for (const role of ["admin", "manager", "operator"] as const) {
      for (const action of [
        "voucher.read",
        "session.read",
        "device.read",
        "payment.read",
      ] as const) {
        expect(allows(role, action)).toBe(false);
      }
    }
  });

  test("only HashiNet's admin and managers set up routers; its operators check them", () => {
    expect(allows("admin", "router.manage")).toBe(true);
    expect(allows("manager", "router.manage")).toBe(true);
    expect(allows("operator", "router.manage")).toBe(false);
    expect(allows("operator", "router.check")).toBe(true);
    expect(allows("owner", "router.manage")).toBe(false);
  });

  test("operators sell and block, but neither remove a device nor read the audit log", () => {
    expect(allows("venue_operator", "sale.record")).toBe(true);
    expect(allows("venue_operator", "device.block")).toBe(true);
    expect(allows("venue_operator", "device.delete")).toBe(false);
    expect(allows("venue_operator", "audit.read")).toBe(false);
    expect(allows("operator", "audit.read")).toBe(false);
  });

  test("the accountant keeps the whole business's books and changes nothing at the counter", () => {
    for (const action of [
      "books.read",
      "money_account.read",
      "payment_way.read",
      "payment.read",
      "billing.read",
      "expense.record",
      "bill.claim",
      "issue.read",
      "issue.books.read",
    ] as const) {
      expect(allows("accountant", action)).toBe(true);
    }
    for (const action of [
      "sale.record",
      "voucher.refund",
      "voucher.read",
      "session.read",
      "device.read",
      "money_account.manage",
      "payment_way.manage",
      "package.manage",
      // The books' issues only: never a router's or a venue setup's.
      "issue.network.read",
      "issue.work",
    ] as const) {
      expect(allows("accountant", action)).toBe(false);
    }
  });

  test("a venue manager keeps their venues' books, but not the business's accounts or bills", () => {
    expect(allows("venue_manager", "books.read")).toBe(true);
    expect(allows("venue_manager", "money_account.read")).toBe(false);
    expect(allows("venue_manager", "billing.read")).toBe(false);
    expect(allows("venue_operator", "books.read")).toBe(false);
  });

  test("only the owner adds accounts and ways to be paid", () => {
    expect(allows("owner", "money_account.manage")).toBe(true);
    expect(allows("owner", "payment_way.manage")).toBe(true);
    expect(allows("business_manager", "money_account.manage")).toBe(false);
    expect(allows("business_manager", "payment_way.manage")).toBe(false);
  });

  test("capabilities are exactly the actions the role allows", () => {
    expect(capabilitiesOf("venue_operator")).toContain("sale.record");
    expect(capabilitiesOf("venue_operator")).not.toContain("audit.read");
  });
});

describe("venue scope", () => {
  const principal = (over: Partial<Principal>): Principal => ({
    sessionId: "s",
    signedInWith: "passkey",
    userId: "u",
    email: "e@example.com",
    name: "E",
    membershipId: "m",
    scope: "business",
    businessId: "b",
    role: "venue_manager",
    venueIds: ["v1"],
    access: "full",
    pause: null,
    closed: false,
    ...over,
  });

  test("a venue manager's scope never carries an id that would replace the caller's", () => {
    const where = { id: "theirs", ...venueScope(principal({})) };
    expect(where.id).toBe("theirs");
    expect(where).toMatchObject({ businessId: "b", members: { some: { membershipId: "m" } } });
  });

  test("the owner reaches the business; the platform every venue", () => {
    expect(venueScope(principal({ role: "owner", venueIds: null }))).toEqual({ businessId: "b" });
    expect(venueScope(principal({ scope: "platform", businessId: null, role: "admin" }))).toEqual(
      {},
    );
  });
});

test("a venue manager records their venues' expenses and pays their bills, never HashiNet's", () => {
  for (const action of ["expense.read", "expense.record", "money_account.choose"] as const) {
    expect(allows("venue_manager", action)).toBe(true);
  }
  for (const action of ["bill.claim", "money_account.read", "issue.books.read"] as const) {
    expect(allows("venue_manager", action)).toBe(false);
  }
  expect(allows("manager", "bill.confirm")).toBe(true);
  expect(allows("operator", "bill.confirm")).toBe(false);
  expect(allows("owner", "bill.confirm")).toBe(false);
});
