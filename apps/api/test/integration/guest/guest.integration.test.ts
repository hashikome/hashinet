import { beforeEach, describe, expect, test } from "bun:test";
import { PrismaService } from "../../../src/core/database/prisma.service.js";
import { RouterSync } from "../../../src/network/monitor/router-sync.js";
import { useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { protectedOwner, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi({ ROUTER_MANAGEMENT_URL: "http://10.0.2.2:8080" });

const MAC = "AA:BB:CC:00:00:01";

async function setting(deviceLimit = 1) {
  await protectedOwner(t.db);
  const venue = await t.db.venue.create({
    data: {
      businessId: await testBusinessId(t.db),
      name: "Home",
      region: "Dar es Salaam",
      area: "Dar",
    },
  });
  const router = await t.db.router.create({
    data: { venueId: venue.id, name: "Lobby", ipAddress: "192.168.88.2" },
  });
  const pkg = await t.db.package.create({
    data: {
      businessId: await testBusinessId(t.db),
      name: "Day",
      durationMinutes: 1440,
      downloadSpeedMbps: 10,
      priceTsh: 2000,
      deviceLimit,
    },
  });
  const voucher = await t.db.voucher.create({
    data: {
      venueId: venue.id,
      packageId: pkg.id,
      code: "482716936518",
      durationMinutes: 1440,
      priceTsh: 2000,
    },
  });
  return { venue, router, pkg, voucher };
}

/** A device online on the voucher, as the router's accounting opened it. */
function online(voucherId: string, routerId: string, mac: string, ip: string) {
  return t.db.wifiSession.create({
    data: { voucherId, routerId, macAddress: mac, ipAddress: ip, status: "connected" },
  });
}

function post(path: string, body: unknown) {
  return fetch(`${api.url}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }));
}

function redeem(routerId: string, changes: Record<string, unknown> = {}) {
  return post("/api/guest/redeem", {
    router: routerId,
    mac: MAC,
    ip: "10.5.50.20",
    // As read off the card: three groups of four.
    code: "4827 1693 6518",
    ...changes,
  });
}

/** Sessions ended on a router, as `endSession` was asked. */
const ended: string[] = [];
/** Devices still answering an ARP ping, by address. */
let answering = new Set<string>();

/** The router answers as told: no real router in these tests. */
function routerConfirms(ok: boolean) {
  const sync = api.app.get(RouterSync);
  sync.deviceOnNetwork = async () => true;
  sync.signInDevice = async () => ok;
  sync.stillThere = async (_router, ip) => answering.has(ip);
  sync.endSession = async (_router, mac) => {
    ended.push(mac);
  };
}

beforeEach(() => {
  ended.length = 0;
  answering = new Set();
});

beforeEach(() => routerConfirms(true));

describe("the guest portal", () => {
  test("context names the venue and what it sells", async () => {
    const { router } = await setting();
    const reply = await post("/api/guest/context", {
      router: router.id,
      mac: MAC,
      ip: "10.5.50.20",
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      venueName: "Home",
      packages: [{ name: "Day", priceTsh: "2000.00" }],
    });
  });

  test("a device the router does not see is refused before the voucher's clock starts", async () => {
    const { router, voucher } = await setting();
    const sync = api.app.get(RouterSync);
    sync.deviceOnNetwork = async () => false;
    const absent = await redeem(router.id);
    expect(absent.status).toBe(400);
    expect(absent.body.code).toBe("DEVICE_NOT_ON_NETWORK");
    sync.deviceOnNetwork = async () => null;
    expect((await redeem(router.id)).body.code).toBe("ROUTER_NOT_CONFIRMED");
    expect(await t.db.voucher.findUniqueOrThrow({ where: { id: voucher.id } })).toMatchObject({
      status: "unused",
      activatedAt: null,
    });
  });

  test("a wrong code never reaches the router", async () => {
    const { router } = await setting();
    const sync = api.app.get(RouterSync);
    let asked = 0;
    sync.deviceOnNetwork = async () => {
      asked += 1;
      return true;
    };
    await redeem(router.id, { code: "WRONG" });
    expect(asked).toBe(0);
  });

  test("the voucher goes active only once the router reports the device online", async () => {
    const { router, voucher } = await setting();
    const sync = api.app.get(RouterSync);
    sync.signInDevice = async () => false;
    const refused = await redeem(router.id);
    expect(refused.status).toBe(503);
    expect(refused.body.code).toBe("ROUTER_NOT_CONFIRMED");
    const row = await t.db.voucher.findUniqueOrThrow({ where: { id: voucher.id } });
    expect(row.status).toBe("pending_activation");
    let signedIn: unknown = null;
    sync.signInDevice = async (_router, client) => {
      signedIn = client;
      return true;
    };
    expect((await redeem(router.id)).status).toBe(200);
    expect(signedIn).toEqual({ user: "482716936518", ip: "10.5.50.20", mac: MAC });
  });

  test("each code typed counts once for Reliability, by how it ended, and never holds the code", async () => {
    const { router } = await setting();
    await redeem(router.id, { code: "WRONG" });
    const sync = api.app.get(RouterSync);
    sync.signInDevice = async () => false;
    await redeem(router.id);
    sync.signInDevice = async () => true;
    await redeem(router.id);
    const counts = async () =>
      Object.fromEntries(
        (await t.db.portalSignIn.findMany()).map((r) => [`${r.routerId}:${r.outcome}`, r.count]),
      );
    expect(await counts()).toEqual({
      [`${router.id}:wrong_code`]: 1,
      [`${router.id}:router_no_answer`]: 1,
      [`${router.id}:worked`]: 1,
    });
    // The same outcome again adds to its hour's count, not a row.
    await redeem(router.id, { code: "WRONG" });
    expect((await counts())[`${router.id}:wrong_code`]).toBe(2);
    expect(await t.db.portalSignIn.count()).toBe(3);
    // A code typed at a router HashiNet doesn't know counts nowhere.
    await redeem("00000000-0000-7000-8000-000000000000");
    expect(await t.db.portalSignIn.count()).toBe(3);
  });

  test("a count that fails never changes the guest's answer", async () => {
    const { router } = await setting();
    const db = api.app.get(PrismaService);
    const real = db.portalSignIn;
    Object.defineProperty(db, "portalSignIn", {
      configurable: true,
      value: { upsert: () => Promise.reject(new Error("the count failed")) },
    });
    try {
      expect((await redeem(router.id, { code: "WRONG" })).body.code).toBe("INVALID_VOUCHER");
      const worked = await redeem(router.id);
      expect(worked.status).toBe(200);
    } finally {
      Object.defineProperty(db, "portalSignIn", { configurable: true, value: real });
    }
  });

  test("redeeming starts the voucher only once the router confirms it", async () => {
    const { router, voucher } = await setting();
    routerConfirms(false);
    const waiting = await redeem(router.id);
    expect(waiting.status).toBe(503);
    expect(waiting.body.code).toBe("ROUTER_NOT_CONFIRMED");
    const pending = await t.db.voucher.findUniqueOrThrow({ where: { id: voucher.id } });
    expect(pending.status).toBe("pending_activation");

    routerConfirms(true);
    const done = await redeem(router.id, { linkOrig: "http://example.com/a?b=1" });
    const active = await t.db.voucher.findUniqueOrThrow({ where: { id: voucher.id } });
    expect(done).toEqual({
      status: 200,
      body: {
        dst: "http://example.com/a?b=1",
        expiresAt: active.expiresAt?.toISOString(),
        givenBackMinutes: 0,
        switchPin: expect.stringMatching(/^\d{4}$/),
      },
    });
    expect(active.status).toBe("active");
    expect(active.activatedAt).toEqual(pending.activatedAt);
    const hours = ((active.expiresAt?.getTime() ?? 0) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(await t.db.wifiSession.count()).toBe(0);
  });

  test("a voucher from another venue is refused before its clock starts", async () => {
    const { voucher } = await setting();
    const other = await t.db.venue.create({
      data: {
        businessId: await testBusinessId(t.db),
        name: "Other",
        region: "Dar es Salaam",
        area: "Arusha",
      },
    });
    const elsewhere = await t.db.router.create({
      data: { venueId: other.id, name: "Elsewhere", ipAddress: "192.168.1.2" },
    });
    const reply = await redeem(elsewhere.id);
    expect(reply.body.code).toBe("INVALID_VOUCHER");
    expect((await t.db.voucher.findUniqueOrThrow({ where: { id: voucher.id } })).status).toBe(
      "unused",
    );
  });

  test("finished vouchers say why", async () => {
    const { router, voucher } = await setting();
    for (const [status, code] of [
      ["refunded", "VOUCHER_REFUNDED"],
      ["used", "VOUCHER_USED"],
      ["expired", "VOUCHER_EXPIRED"],
    ] as const) {
      await t.db.voucher.update({ where: { id: voucher.id }, data: { status } });
      expect((await redeem(router.id)).body.code).toBe(code);
    }
  });

  test("a voucher in use moves to a new device only with its switch PIN, shown once", async () => {
    const { router, voucher } = await setting(1);
    const first = await redeem(router.id, { mac: "AA:BB:CC:00:00:02" });
    const pin = String(first.body.switchPin);
    expect(pin).toMatch(/^\d{4}$/);
    const stored = await t.db.voucher.findUniqueOrThrow({ where: { id: voucher.id } });
    expect(stored.pinHmac).not.toContain(pin);
    // It is online there, still answering.
    await online(voucher.id, router.id, "AA:BB:CC:00:00:02", "10.5.50.2");

    const other = { mac: "AA:BB:CC:00:00:03", ip: "10.5.50.3" };
    expect((await redeem(router.id, other)).body.code).toBe("PIN_REQUIRED");
    expect(
      (await redeem(router.id, { ...other, pin: pin === "0517" ? "0518" : "0517" })).body.code,
    ).toBe("PIN_WRONG");
    const moved = await redeem(router.id, { ...other, pin });
    expect(moved.status).toBe(200);
    expect(moved.body.switchPin).toBeNull();
    expect(ended).toEqual(["AA:BB:CC:00:00:02"]);
    expect(await t.db.wifiSession.findFirstOrThrow()).toMatchObject({
      status: "terminated",
      terminationReason: "moved_to_another_device",
    });
    expect(await t.db.radiusAdmission.count({ where: { macAddress: other.mac } })).toBe(1);
    // The right PIN starts the device's count again.
    expect(await t.db.pinAttempt.findFirstOrThrow()).toMatchObject({ wrongTries: 0 });
    // The device it moved from is off the voucher: it signs in again at the portal, not by its
    // address before the new device's session opens.
    expect(
      await t.db.voucherDevice.count({
        where: { voucherId: voucher.id, device: { macAddress: "AA:BB:CC:00:00:02" } },
      }),
    ).toBe(0);
  });

  test("its answer, which carries the PIN, is never cached", async () => {
    const { router } = await setting(1);
    const r = await fetch(`${api.url}/api/guest/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ router: router.id, mac: MAC, ip: "10.5.50.20", code: "482716936518" }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  test("two devices at once: the second finds the voucher in use, never free", async () => {
    const { router } = await setting(1);
    const replies = await Promise.all([
      redeem(router.id, { mac: "AA:BB:CC:00:00:02", ip: "10.5.50.2" }),
      redeem(router.id, { mac: "AA:BB:CC:00:00:03", ip: "10.5.50.3" }),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(replies.find((r) => r.status === 409)?.body.code).toBe("PIN_REQUIRED");
  });

  test("a device's third wrong PIN waits 15 minutes and its sixth locks it out; others still move it", async () => {
    const { router, voucher } = await setting(1);
    const pin = String((await redeem(router.id, { mac: "AA:BB:CC:00:00:02" })).body.switchPin);
    await online(voucher.id, router.id, "AA:BB:CC:00:00:02", "10.5.50.2");
    answering.add("10.5.50.2");
    const wrong = pin === "0517" ? "0518" : "0517";
    const guesser = { mac: "AA:BB:CC:00:00:03", ip: "10.5.50.3", pin: wrong };
    for (let i = 1; i < 3; i++)
      expect((await redeem(router.id, guesser)).body.code).toBe("PIN_WRONG");
    const waiting = await redeem(router.id, guesser);
    expect(waiting.status).toBe(429);
    expect(waiting.body).toMatchObject({
      code: "PIN_WAIT",
      details: { until: expect.any(String) },
    });
    // That device waits, even with the right PIN; another device doesn't.
    expect((await redeem(router.id, { ...guesser, pin })).body.code).toBe("PIN_WAIT");
    const bystander = { mac: "AA:BB:CC:00:00:04", ip: "10.5.50.4" };
    expect((await redeem(router.id, { ...bystander, pin: wrong })).body.code).toBe("PIN_WRONG");

    await t.db.pinAttempt.updateMany({
      where: { device: { macAddress: guesser.mac } },
      data: { waitUntil: new Date() },
    });
    for (let i = 4; i < 6; i++)
      expect((await redeem(router.id, guesser)).body.code).toBe("PIN_WRONG");
    const locked = await redeem(router.id, guesser);
    expect(locked.status).toBe(423);
    expect(locked.body.code).toBe("PIN_LOCKED");
    expect((await redeem(router.id, { ...guesser, pin })).body.code).toBe("PIN_LOCKED");

    // The holder stays online throughout; another device moves it with the right PIN.
    expect(ended).toEqual([]);
    expect((await redeem(router.id, { ...bystander, pin })).status).toBe(200);
    expect(ended).toEqual(["AA:BB:CC:00:00:02"]);
  });

  test("a device waiting or locked out costs no router call", async () => {
    const { router, voucher } = await setting(1);
    await redeem(router.id, { mac: "AA:BB:CC:00:00:02" });
    const guesser = await t.db.device.create({ data: { macAddress: "AA:BB:CC:00:00:03" } });
    await t.db.pinAttempt.create({
      data: { voucherId: voucher.id, deviceId: guesser.id, wrongTries: 6, lockedAt: new Date() },
    });
    let asked = 0;
    const sync = api.app.get(RouterSync);
    sync.deviceOnNetwork = async () => {
      asked += 1;
      return true;
    };
    sync.stillThere = async () => {
      asked += 1;
      return true;
    };
    const reply = await redeem(router.id, {
      mac: guesser.macAddress,
      ip: "10.5.50.3",
      pin: "0517",
    });
    expect(reply.body.code).toBe("PIN_LOCKED");
    expect(asked).toBe(0);
  });

  test("fifteen wrong PINs in the hour from rotating addresses make every move wait, not the holder", async () => {
    const { router, voucher } = await setting(1);
    const pin = String((await redeem(router.id, { mac: "AA:BB:CC:00:00:02" })).body.switchPin);
    await online(voucher.id, router.id, "AA:BB:CC:00:00:02", "10.5.50.2");
    answering.add("10.5.50.2");
    const wrong = pin === "0517" ? "0518" : "0517";
    const replies: string[] = [];
    for (let i = 0; i < 15; i++) {
      const mac = `AA:BB:CC:00:01:${String(i).padStart(2, "0")}`;
      replies.push(
        String((await redeem(router.id, { mac, ip: "10.5.50.9", pin: wrong })).body.code),
      );
    }
    expect(replies.slice(0, 14).every((c) => c === "PIN_WRONG")).toBe(true);
    expect(replies[14]).toBe("PIN_WAIT");
    // A fresh device with the right PIN waits too.
    const fresh = await redeem(router.id, { mac: "AA:BB:CC:00:02:01", ip: "10.5.50.8", pin });
    expect(fresh.status).toBe(429);
    expect(fresh.body).toMatchObject({ code: "PIN_WAIT", details: { until: expect.any(String) } });
    // The holder is not moved, and signs in again on its own place without a PIN.
    expect(ended).toEqual([]);
    expect((await redeem(router.id, { mac: "AA:BB:CC:00:00:02", ip: "10.5.50.2" })).status).toBe(
      200,
    );
  });

  test("a device that used the voucher comes back without the PIN to a free place, or one whose holder has gone", async () => {
    const { router, voucher } = await setting(1);
    await redeem(router.id, { mac: "AA:BB:CC:00:00:02", ip: "10.5.50.2" });
    // Its own place, free again: no PIN.
    expect((await redeem(router.id, { mac: "AA:BB:CC:00:00:02", ip: "10.5.50.2" })).status).toBe(
      200,
    );

    // A second device moved it there with the PIN; then it left without signing off.
    await online(voucher.id, router.id, "AA:BB:CC:00:00:03", "10.5.50.3");
    expect((await redeem(router.id, { mac: "AA:BB:CC:00:00:02", ip: "10.5.50.2" })).status).toBe(
      200,
    );
    expect(ended).toEqual(["AA:BB:CC:00:00:03"]);

    // But a holder still there keeps its place: only a PIN takes it.
    await online(voucher.id, router.id, "AA:BB:CC:00:00:04", "10.5.50.4");
    answering.add("10.5.50.4");
    await t.db.voucherDevice.deleteMany({ where: { device: { macAddress: "AA:BB:CC:00:00:02" } } });
    expect((await redeem(router.id, { mac: "AA:BB:CC:00:00:02", ip: "10.5.50.2" })).body.code).toBe(
      "PIN_REQUIRED",
    );
  });

  test("a voucher blocked with a device is refused on any device", async () => {
    const { router, voucher } = await setting();
    await t.db.voucher.update({ where: { id: voucher.id }, data: { blockedAt: new Date() } });
    const reply = await redeem(router.id, { mac: "AA:BB:CC:00:00:09" });
    expect(reply.status).toBe(403);
    expect(reply.body.code).toBe("VOUCHER_BLOCKED");
  });

  test("a device its business blocked is refused, whatever the case of its MAC address", async () => {
    const { router } = await setting();
    const device = await t.db.device.create({ data: { macAddress: MAC } });
    // Another business's block is that business's own: it changes nothing here.
    const other = await t.db.business.create({
      data: { name: "Elsewhere", region: "Arusha", area: "Njiro" },
    });
    await t.db.deviceBlock.create({ data: { businessId: other.id, deviceId: device.id } });
    expect((await redeem(router.id, { mac: MAC.toLowerCase() })).body.code).not.toBe(
      "DEVICE_BLOCKED",
    );
    await t.db.deviceBlock.create({
      data: { businessId: await testBusinessId(t.db), deviceId: device.id },
    });
    const reply = await redeem(router.id, { mac: MAC.toLowerCase() });
    expect(reply.status).toBe(403);
    expect(reply.body.code).toBe("DEVICE_BLOCKED");
  });

  test("wrong codes are limited per device, without counting right ones", async () => {
    const { router } = await setting();
    for (let i = 0; i < 10; i++) {
      expect((await redeem(router.id, { code: `WRONG-${i}` })).status).toBe(400);
    }
    const limited = await redeem(router.id, { code: "WRONG-X" });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe("TOO_MANY_ATTEMPTS");
    const other = await redeem(router.id, { mac: "AA:BB:CC:00:00:09" });
    expect(other.status).toBe(200);
  });

  test("an unknown router and malformed values are refused", async () => {
    const reply = await redeem("01a18895-f25f-7622-b47d-8a428187786f");
    expect(reply.status).toBe(404);
    const { router } = await setting();
    expect((await redeem(router.id, { mac: "<script>" })).status).toBe(400);
    expect((await redeem(router.id, { ip: "x" })).status).toBe(400);
  });

  test("session status answers for a device on a voucher, and never with its code", async () => {
    const { router } = await setting();
    const session = (mac: string, id: string = router.id) =>
      post("/api/guest/session", { router: id, mac });
    expect((await session(MAC)).body.active).toBe(false);
    await redeem(router.id);
    const reply = await session(MAC);
    expect(reply.body).toMatchObject({
      active: true,
      data: { unlimited: true, usedBytes: 0 },
      time: { unlimited: false },
    });
    expect(JSON.stringify(reply.body)).not.toContain("WIFI-");
    expect((await session("02:00:00:00:00:01")).body.active).toBe(false);
    const elsewhere = await t.db.venue.create({
      data: {
        businessId: await testBusinessId(t.db),
        name: "Other",
        region: "Dar es Salaam",
        area: "Arusha",
      },
    });
    const other = await t.db.router.create({
      data: { name: "Other", ipAddress: "10.9.0.1", venueId: elsewhere.id },
    });
    expect((await session(MAC, other.id)).body.active).toBe(false);
    expect((await post("/api/guest/session", { code: "WIFI-TESTCODE" })).status).toBe(400);
    const preflight = await fetch(`${api.url}/api/guest/session`, { method: "OPTIONS" });
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
  });

  test("a router's pages carry its id and the portal's address, and nothing secret", async () => {
    const { router } = await setting();
    const page = await fetch(`${api.url}/portal/hotspot-files/${router.id}/login.html`);
    // Cloudflare adds a script to text/html, which would break the router's byte-exact check.
    expect(page.headers.get("content-type")).not.toContain("html");
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(`/join#router=${router.id}`);
    expect(html).not.toContain("?mac=");
    expect(html).not.toContain("__ROUTER_ID__");
    expect(html).toContain("$(link-orig-esc)");
    expect(html).not.toContain("<form");
    const status = await fetch(`${api.url}/portal/hotspot-files/${router.id}/status.html`);
    expect(await status.text()).toContain(`router: "${router.id}"`);
    const refused = await fetch(`${api.url}/portal/hotspot-files/${router.id}/config.txt`);
    expect(refused.status).toBe(404);
  });
});

describe("before the owner protects their sign-in", () => {
  test("the venue serves no guest", async () => {
    const { router } = await setting();
    await t.db.user.updateMany({ data: { hasAuthenticator: false } });
    const reply = await fetch(`${api.url}/api/guest/context`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ router: router.id, mac: MAC, ip: "10.5.50.20" }),
    });
    expect(reply.status).toBe(403);
    expect(((await reply.json()) as { code: string }).code).toBe("NOT_OPEN");
  });
});
