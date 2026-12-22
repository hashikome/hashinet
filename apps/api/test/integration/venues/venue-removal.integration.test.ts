import { describe, expect, test } from "bun:test";
import type { VenueOnboarding } from "@hashinet/types";
import { VenueRemoval } from "../../../src/venues/venues/venue-removal.js";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

async function signedIn(email: string): Promise<Client> {
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

describe("a venue waiting for its router", () => {
  test("is reminded on day 23 and removed on day 30; its first venue, and one scheduled, stay", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    await platformMember(t.db, { email: "asha@example.com", name: "Asha", role: "manager" });
    await businessMember(t.db, { email: "baraka@example.com", name: "Baraka", role: "owner" });
    const [admin, asha, baraka] = await Promise.all(
      ["admin@example.com", "asha@example.com", "baraka@example.com"].map(signedIn),
    );
    if (!admin || !asha || !baraka) throw new Error("not signed in");
    const businessId = await testBusinessId(t.db);
    const venue = async (name: string, age: number) => {
      const created = await admin.request("POST", "/api/venues", {
        businessId,
        name,
        region: "Dar es Salaam",
        area: "Kigamboni",
      });
      const id = (created.body as { venue: { id: string } }).venue.id;
      await t.db.venue.update({ where: { id }, data: { createdAt: daysAgo(age) } });
      return id;
    };
    const first = await venue("Bahari Beach Bar", 60);
    const waiting = await venue("Bahari Mjimwema", 24);
    const scheduled = await venue("Bahari Kibada", 40);
    await t.db.venueOnboarding.update({
      where: { venueId: scheduled },
      data: { setupDate: new Date() },
    });
    // Its package is agreed but not paid: that doesn't stop the clock, and its invoice goes with it.
    const base = `/api/venues/${waiting}/onboarding`;
    await baraka.request("PUT", `${base}/preference`, { plan: "connect" });
    const agreed = (
      await asha.request("POST", `${base}/confirm`, {
        plan: "connect",
        lines: [{ kind: "onboarding_fee", description: "One technician", amountTsh: 50_000 }],
      })
    ).body as VenueOnboarding;
    const invoiceId = agreed.invoice?.id ?? "";

    const removesAt = async (id: string) =>
      ((await baraka.request("GET", `/api/venues/${id}/onboarding`)).body as VenueOnboarding)
        .removesAt;
    expect(await removesAt(first)).toBeNull();
    expect(await removesAt(scheduled)).toBeNull();
    const day30 = await removesAt(waiting);
    expect(Math.abs(Date.parse(day30 ?? "") - (Date.now() + 6 * DAY))).toBeLessThan(60_000);

    const removal = api.app.get(VenueRemoval);
    await removal.sweep();
    const reminder = await api.email.waitFor(
      "baraka@example.com",
      /^Bahari Mjimwema is removed in 7 days without a router$/,
    );
    expect(reminder.text).toContain("has waited 23 days for its router");
    await removal.sweep();
    expect(api.email.sent.filter((m) => m.subject === reminder.subject)).toHaveLength(1);

    // Day 30 comes, but the reminder went out today: it waits a week from the reminder, and says so.
    await t.db.venue.update({ where: { id: waiting }, data: { createdAt: daysAgo(31) } });
    await removal.sweep();
    expect(await t.db.venue.findUnique({ where: { id: waiting } })).not.toBeNull();
    const later = Date.parse((await removesAt(waiting)) ?? "");
    expect(Math.abs(later - (Date.now() + 7 * DAY))).toBeLessThan(60_000);

    await t.db.venueOnboarding.update({
      where: { venueId: waiting },
      data: { remindedAt: daysAgo(8) },
    });
    await removal.sweep();
    await api.email.waitFor("baraka@example.com", /^Bahari Mjimwema is removed$/);
    expect(await t.db.venue.findUnique({ where: { id: waiting } })).toBeNull();
    expect(await t.db.venue.count({ where: { id: { in: [first, scheduled] } } })).toBe(2);
    const invoice = await t.db.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(invoice.voidedAt).not.toBeNull();
    expect(
      await t.db.auditLog.findFirst({
        where: { action: "venue.delete", targetId: waiting, actorMembershipId: null },
      }),
    ).not.toBeNull();
  });

  test("one first seen past day 30 is reminded first; one paid, with a router, or of a closed business stays", async () => {
    await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
    await platformMember(t.db, { email: "asha@example.com", name: "Asha", role: "manager" });
    await businessMember(t.db, { email: "baraka@example.com", name: "Baraka", role: "owner" });
    const admin = await signedIn("admin@example.com");
    const asha = await signedIn("asha@example.com");
    const baraka = await signedIn("baraka@example.com");
    const businessId = await testBusinessId(t.db);
    const venue = async (name: string, age: number) => {
      const created = await admin.request("POST", "/api/venues", {
        businessId,
        name,
        region: "Dar es Salaam",
        area: "Kigamboni",
      });
      const id = (created.body as { venue: { id: string } }).venue.id;
      await t.db.venue.update({ where: { id }, data: { createdAt: daysAgo(age) } });
      return id;
    };
    await venue("Bahari Beach Bar", 90);
    const late = await venue("Bahari Kibada", 45);
    const paid = await venue("Bahari Mjimwema", 45);
    const routed = await venue("Bahari Tungi", 45);
    for (const id of [paid, routed]) {
      await t.db.venueOnboarding.update({
        where: { venueId: id },
        data: { remindedAt: daysAgo(10) },
      });
    }
    const base = `/api/venues/${paid}/onboarding`;
    await baraka.request("PUT", `${base}/preference`, { plan: "connect" });
    const agreed = (
      await asha.request("POST", `${base}/confirm`, {
        plan: "connect",
        lines: [{ kind: "onboarding_fee", description: "One technician", amountTsh: 50_000 }],
      })
    ).body as VenueOnboarding;
    // Part paid: the money is the business's, so the venue isn't removed under it.
    expect(
      (
        await asha.request("POST", "/api/billing/payments", {
          businessId,
          invoiceId: agreed.invoice?.id,
          amountTsh: 10_000,
          receivedOn: new Date().toISOString().slice(0, 10),
          method: "cash",
          reference: "",
        })
      ).status,
    ).toBe(204);
    await t.db.router.create({
      data: { venueId: routed, name: "Lobby", ipAddress: "192.168.88.2", status: "offline" },
    });

    const removal = api.app.get(VenueRemoval);
    const before = api.email.sent.length;
    await removal.sweep();
    await api.email.waitFor("baraka@example.com", /^Bahari Kibada is removed in 7 days/);
    expect(await t.db.venue.count({ where: { id: { in: [late, paid, routed] } } })).toBe(3);
    expect(
      api.email.sent
        .slice(before)
        .some((m) => /^Bahari (Mjimwema|Tungi) is removed/.test(m.subject)),
    ).toBe(false);

    // Its business closed, a venue waits with it, whatever its days.
    await t.db.venueOnboarding.update({
      where: { venueId: late },
      data: { remindedAt: daysAgo(8) },
    });
    await t.db.business.update({
      where: { id: businessId },
      data: { status: "closed", closedAt: new Date(), deletesAt: new Date(Date.now() + 30 * DAY) },
    });
    await removal.sweep();
    expect(await t.db.venue.findUnique({ where: { id: late } })).not.toBeNull();
  });
});
