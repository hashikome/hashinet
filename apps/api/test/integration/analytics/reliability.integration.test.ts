import { describe, expect, test } from "bun:test";
import type { ReliabilityReport } from "@hashinet/types";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

const OCTOBER = "range=custom&from=2026-10-01&to=2026-10-31";
const at = (iso: string) => new Date(iso);

async function staff(role: "admin" | "operator"): Promise<Client> {
  const email = `${role}@example.com`;
  await platformMember(t.db, { email, name: role, role });
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

/**
 * October 2026 in Dar es Salaam: from 30 September 21:00 UTC to 31 October 21:00 UTC (744 hours).
 * Home's router was set up in September. Its outages in October: one from before the month, 3 hours
 * of it inside; an offline and a no-internet outage that overlap (9 hours together); one still open
 * at the month's end, 3 hours of it inside. That is 15 hours down, three drops, the longest 6 hours.
 * Other's router was set up on 17 October (Dar) and never went down; a router never set up counts
 * nowhere.
 */
async function october() {
  const businessId = await testBusinessId(t.db);
  const venue = (name: string) =>
    t.db.venue.create({ data: { businessId, name, region: "Dar es Salaam", area: "Dar" } });
  const home = await venue("Home");
  const other = await venue("Other");
  // Each set up as given; its last setup passed today, as a release's setup again leaves it.
  const router = (venueId: string, ip: string, setUpAt: Date | null) =>
    t.db.router.create({
      data: {
        venueId,
        name: "Counter",
        ipAddress: ip,
        setUpAt,
        provisionedAt: setUpAt === null ? null : new Date(),
        status: "online",
      },
    });
  const a = await router(home.id, "192.0.2.1", at("2026-09-01T00:00:00Z"));
  const b = await router(other.id, "192.0.2.2", at("2026-10-16T21:00:00Z"));
  await router(other.id, "192.0.2.3", null);
  const outage = (kind: "offline" | "no_internet", startedAt: string, endedAt: string | null) =>
    t.db.routerOutage.create({
      data: {
        routerId: a.id,
        kind,
        startedAt: at(startedAt),
        endedAt: endedAt === null ? null : at(endedAt),
      },
    });
  await outage("offline", "2026-09-30T20:00:00Z", "2026-10-01T00:00:00Z");
  await outage("offline", "2026-10-05T00:00:00Z", "2026-10-05T06:00:00Z");
  await outage("no_internet", "2026-10-05T03:00:00Z", "2026-10-05T09:00:00Z");
  await outage("offline", "2026-10-31T18:00:00Z", null);
  // Home's router failed twice and then set up; Other's failed once and hasn't since.
  const run = (routerId: string, ok: boolean, finishedAt: string) =>
    t.db.routerSetupRun.create({ data: { routerId, ok, finishedAt: at(finishedAt) } });
  await run(a.id, false, "2026-10-10T08:00:00Z");
  await run(a.id, false, "2026-10-10T09:00:00Z");
  await run(a.id, true, "2026-10-11T09:00:00Z");
  await run(b.id, false, "2026-10-20T09:00:00Z");
  // Five codes typed at Home in October, three of them worked; one in September counts in no October.
  const signIn = (
    outcome: "worked" | "wrong_code" | "router_no_answer",
    when: string,
    routerId = a.id,
  ) => t.db.portalSignIn.create({ data: { routerId, outcome, hour: at(when), count: 1 } });
  await signIn("worked", "2026-09-15T10:00:00Z");
  for (const h of ["10", "11", "12"]) await signIn("worked", `2026-10-07T${h}:00:00Z`);
  await signIn("wrong_code", "2026-10-07T13:00:00Z");
  await signIn("router_no_answer", "2026-10-08T13:00:00Z");
  return { home, other, a };
}

describe("Reports › Reliability", () => {
  test("uptime, drops, setups and sign-ins from what the routers and the portal recorded", async () => {
    await october();
    const c = await staff("admin");
    const reply = await c.request("GET", `/api/analytics/reliability?${OCTOBER}&show=day`);
    expect(reply.status).toBe(200);
    const r = reply.body as ReliabilityReport;
    // Home: 1 - 15/744 = 97.98%; Other: 100%; the average across the two routers, rounded down.
    expect(r.uptimePercent).toBe(98.9);
    expect(r.drops).toBe(3);
    expect(r.mostDrops).toBe("Home");
    expect(r.failedSetups).toBe(3);
    expect(r.mostFailedSetups).toEqual({ venue: "Home", setUpSince: true });
    expect(r.signIns).toEqual({ tried: 5, worked: 3, workedPercent: 60 });
    expect(r.signInsCountedFrom).toBe("2026-09-15");
    expect(r.failedSignIns).toEqual([
      { reason: "wrong_code", count: 1 },
      { reason: "router_no_answer", count: 1 },
    ]);
    // Drops by the Dar day each began: two on 5 October, one on 31 October.
    expect(r.series[4]).toBe(2);
    expect(r.series[30]).toBe(1);
    expect(r.venues.map((v) => [v.name, v.routers, v.uptimePercent, v.drops])).toEqual([
      ["Home", 1, 97.9, 3],
      ["Other", 1, 100, 0],
    ]);
    expect(r.venues[0]).toMatchObject({
      longestOutageMinutes: 360,
      signInsTried: 5,
      signInsWorkedPercent: 60,
    });
    expect(r.venues[1]).toMatchObject({ longestOutageMinutes: null, signInsWorkedPercent: null });
  });

  test("a venue narrows it, and a period with no router set up is empty", async () => {
    const { other } = await october();
    const c = await staff("admin");
    const one = (
      await c.request("GET", `/api/analytics/reliability?${OCTOBER}&venueId=${other.id}`)
    ).body as ReliabilityReport;
    expect(one).toMatchObject({ uptimePercent: 100, drops: 0, failedSetups: 1 });
    expect(one.mostFailedSetups).toEqual({ venue: "Other", setUpSince: false });
    expect(one.signIns).toEqual({ tried: 0, worked: 0, workedPercent: null });
    const august = (
      await c.request(
        "GET",
        "/api/analytics/reliability?range=custom&from=2026-08-01&to=2026-08-31",
      )
    ).body as ReliabilityReport;
    expect(august.empty).toBe(true);
    expect(august.uptimePercent).toBeNull();
  });

  test("a router set up after the period, with an outage across its setup, has no time in it", async () => {
    const { home } = await october();
    const late = await t.db.router.create({
      data: {
        venueId: home.id,
        name: "Terrace",
        ipAddress: "192.0.2.9",
        setUpAt: at("2026-11-10T00:00:00Z"),
        provisionedAt: at("2026-11-10T00:00:00Z"),
        status: "online",
      },
    });
    await t.db.routerOutage.create({
      data: { routerId: late.id, kind: "no_internet", startedAt: at("2026-10-30T00:00:00Z") },
    });
    const c = await staff("admin");
    const reply = await c.request("GET", `/api/analytics/reliability?${OCTOBER}`);
    expect(reply.status).toBe(200);
    const r = reply.body as ReliabilityReport;
    expect(r.uptimePercent).toBe(98.9);
    expect(r.venues.find((v) => v.name === "Home")?.uptimePercent).toBe(97.9);
  });

  test("it is HashiNet's whole team's, operators included, and never a business's", async () => {
    await october();
    expect(
      (await (await staff("operator")).request("GET", `/api/analytics/reliability?${OCTOBER}`))
        .status,
    ).toBe(200);
    await businessMember(t.db, { email: "owner@example.com", name: "Owner", role: "owner" });
    const owner = browser(api);
    await enrollAuthenticatorFor(api, owner, "owner@example.com");
    expect((await owner.request("GET", `/api/analytics/reliability?${OCTOBER}`)).status).toBe(403);
  });
});
