import { describe, expect, test } from "bun:test";
import type { PlatformCost, PlatformCostList } from "@hashinet/types";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

async function staff(role: "admin" | "manager" | "operator"): Promise<Client> {
  const email = `${role}@example.com`;
  await platformMember(t.db, { email, name: `Asha ${role}`, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

const HOSTING = {
  what: "Server and database, November",
  kind: "hosting",
  amountTsh: 210_000,
  on: "2026-11-30",
};

describe("the platform's costs", () => {
  test("the admin and managers add and read them, newest first, with their total; recorded in the Audit log", async () => {
    const admin = await staff("admin");
    const manager = await staff("manager");
    expect((await admin.request("POST", "/api/costs", HOSTING)).status).toBe(201);
    const sms = await manager.request("POST", "/api/costs", {
      what: "Texts sent for businesses' credits, December",
      kind: "sms",
      amountTsh: 64_000,
      on: "2026-12-01",
    });
    expect(sms.status).toBe(201);
    expect(sms.body as PlatformCost).toMatchObject({ kind: "sms", recordedBy: "Asha manager" });

    const list = (await admin.request("GET", "/api/costs")).body as PlatformCostList;
    expect(list.costs.map((c) => [c.on, c.kind, c.amountTsh, c.recordedBy])).toEqual([
      ["2026-12-01", "sms", 64_000, "Asha manager"],
      ["2026-11-30", "hosting", 210_000, "Asha admin"],
    ]);
    expect(list.totalTsh).toBe(274_000);
    expect(list).toMatchObject({ recorded: 2, months: ["2026-12", "2026-11"] });

    // The filters narrow the list and its total; the months and the count stay whole.
    const read = async (query: string) =>
      (await admin.request("GET", `/api/costs?${query}`)).body as PlatformCostList;
    const november = await read("month=2026-11");
    expect(november.costs.map((c) => c.kind)).toEqual(["hosting"]);
    expect(november).toMatchObject({ totalTsh: 210_000, recorded: 2 });
    expect((await read("kind=sms")).totalTsh).toBe(64_000);
    expect((await read("q=server")).costs.map((c) => c.kind)).toEqual(["hosting"]);
    expect((await read("q=nothing")).costs).toEqual([]);
    expect((await admin.request("GET", "/api/costs?kind=rent")).status).toBe(400);

    const logged = await t.db.auditLog.findMany({ where: { action: "cost.add" } });
    expect(logged).toHaveLength(2);
    expect(logged.every((l) => l.businessId === null)).toBe(true);
  });

  test("operators and every business's members neither see nor add them", async () => {
    const operator = await staff("operator");
    expect((await operator.request("GET", "/api/costs")).status).toBe(403);
    expect((await operator.request("POST", "/api/costs", HOSTING)).status).toBe(403);
    // Nor through the Audit log, which operators don't read (ADR-0012).
    expect((await operator.request("GET", "/api/audit")).status).toBe(403);

    const businessId = await testBusinessId(t.db);
    await businessMember(t.db, {
      email: "neema@example.com",
      name: "Neema",
      role: "owner",
      businessId,
    });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "neema@example.com");
    expect((await owner.request("GET", "/api/costs")).status).toBe(403);
    expect((await owner.request("POST", "/api/costs", HOSTING)).status).toBe(403);
    expect(await t.db.platformCost.count()).toBe(0);
  });

  test("what it was, its kind, a whole positive amount and a day not ahead are required", async () => {
    const admin = await staff("admin");
    const bad = await admin.request("POST", "/api/costs", {
      what: " ",
      kind: "lunch",
      amountTsh: 10.5,
      on: "2999-01-01",
    });
    expect(bad.status).toBe(400);
    expect(Object.keys((bad.body as { details: object }).details).sort()).toEqual([
      "amountTsh",
      "kind",
      "what",
    ]);
    const ahead = await admin.request("POST", "/api/costs", { ...HOSTING, on: "2999-01-01" });
    expect(ahead.status).toBe(400);
    expect((ahead.body as { details: { on: string } }).details.on).toBe("can't be in the future");
    expect(await t.db.platformCost.count()).toBe(0);
  });
});
