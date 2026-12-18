import { describe, expect, test } from "bun:test";
import WebSocket from "ws";
import { LiveHub } from "../../../src/network/live/live-hub.js";
import { RouterLogger } from "../../../src/network/mikrotik/router-log.js";
import {
  browser,
  type Client,
  enrollAuthenticatorFor,
  FRONTEND_ORIGIN,
  signIn,
  useApi,
} from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

/** Opens the live socket as `client`; resolves with it open, or rejects with the HTTP status. */
function connect(client: Client | null, origin = FRONTEND_ORIGIN): Promise<LiveSocket> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Origin: origin };
    if (client) headers.Cookie = client.cookieHeader();
    const socket = new WebSocket(`${api.url.replace(/^http/, "ws")}/ws/live`, { headers });
    const live = new LiveSocket(socket);
    socket.on("open", () => resolve(live));
    socket.on("unexpected-response", (_req, res) => reject(new Error(String(res.statusCode))));
    socket.on("error", reject);
  });
}

class LiveSocket {
  readonly messages: { type: string; venueId?: string }[] = [];
  closedWith: number | null = null;

  constructor(readonly socket: WebSocket) {
    socket.on("message", (data) => this.messages.push(JSON.parse(String(data))));
    socket.on("close", (code) => {
      this.closedWith = code;
    });
  }

  close() {
    this.socket.close();
  }
}

const settle = () => Bun.sleep(100);

function update(venueId: string) {
  return {
    type: "hotspot_update" as const,
    routerId: "r",
    routerName: "Lobby",
    venueId,
    venueName: "Venue",
    timestamp: new Date().toISOString(),
    clients: [],
  };
}

describe("live view", () => {
  test("refuses anyone not signed in, other origins, and admins without an authenticator", async () => {
    await expect(connect(null)).rejects.toThrow("401");
    await businessMember(t.db, { email: "m@example.com", name: "M", role: "venue_manager" });
    const m = browser(api);
    await signIn(api, m, "m@example.com");
    await expect(connect(m, "https://evil.example")).rejects.toThrow("403");

    await platformMember(t.db, { email: "new@example.com", name: "New", role: "admin" });
    const unenrolled = browser(api);
    await signIn(api, unenrolled, "new@example.com");
    await expect(connect(unenrolled)).rejects.toThrow("401");
  });

  test("a manager gets their venues' hotspots only; HashiNet's team gets setup transcripts only", async () => {
    const { membershipId: id } = await businessMember(t.db, {
      email: "m@example.com",
      name: "M",
      role: "venue_manager",
    });
    const mine = await t.db.venue.create({
      data: {
        businessId: await testBusinessId(t.db),
        name: "Home",
        region: "Dar es Salaam",
        area: "Dar",
      },
    });
    if (id) await t.db.membershipVenue.create({ data: { membershipId: id, venueId: mine.id } });
    const theirs = await t.db.venue.create({
      data: {
        businessId: await testBusinessId(t.db),
        name: "Other",
        region: "Dar es Salaam",
        area: "Arusha",
      },
    });
    const m = browser(api);
    await enrollAuthenticatorFor(api, m, "m@example.com");
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    const a = browser(api);
    await enrollAuthenticatorFor(api, a, "admin@example.com");

    const managerSocket = await connect(m);
    const adminSocket = await connect(a);
    const hub = api.app.get(LiveHub);
    expect(hub.watching()).toBe(true);
    hub.publishHotspot(update(mine.id));
    hub.publishHotspot(update(theirs.id));
    new RouterLogger("provision").info("Applying the hotspot step");
    await settle();

    expect(managerSocket.messages.map((x) => [x.type, x.venueId])).toEqual([
      ["hotspot_update", mine.id],
    ]);
    // HashiNet's team gets setup transcripts, never guests' devices (ADR-0014).
    expect(adminSocket.messages.map((x) => x.type)).toEqual(["provision_log"]);
    managerSocket.close();
    adminSocket.close();
    await settle();
    expect(hub.watching()).toBe(false);
  });

  test("a removed manager is disconnected at the next check", async () => {
    const { membershipId: id } = await businessMember(t.db, {
      email: "m@example.com",
      name: "M",
      role: "venue_manager",
    });
    const m = browser(api);
    await signIn(api, m, "m@example.com");
    const socket = await connect(m);
    await t.db.membership.update({ where: { id }, data: { status: "removed" } });
    await api.app.get(LiveHub).revalidate();
    await settle();
    expect(socket.closedWith).toBe(4401);
  });

  test("a closed business's team is disconnected at the next check, and can't connect again", async () => {
    await businessMember(t.db, { email: "m@example.com", name: "M", role: "venue_manager" });
    const m = browser(api);
    await signIn(api, m, "m@example.com");
    const socket = await connect(m);
    await t.db.business.update({
      where: { id: await testBusinessId(t.db) },
      data: {
        status: "closed",
        closedAt: new Date(),
        deletesAt: new Date(Date.now() + 86_400_000),
      },
    });
    await api.app.get(LiveHub).revalidate();
    await settle();
    expect(socket.closedWith).toBe(4401);
    await expect(connect(m)).rejects.toThrow("401");
  });
});
