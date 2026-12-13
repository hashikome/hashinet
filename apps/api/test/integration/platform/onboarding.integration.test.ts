import { describe, expect, test } from "bun:test";
import type { IssueDetail, IssueList, VenueOnboarding } from "@hashinet/types";
import { businessDayOf } from "../../../src/core/time/business-day.js";
import { OnboardingService } from "../../../src/platform/onboarding/onboarding.service.js";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

async function signedIn(email: string): Promise<Client> {
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}

async function onboarding(c: Client, venueId: string): Promise<VenueOnboarding> {
  return (await c.request("GET", `/api/venues/${venueId}/onboarding`)).body as VenueOnboarding;
}

async function team() {
  await platformMember(t.db, { email: "admin@example.com", name: "Admin", role: "admin" });
  const manager = await platformMember(t.db, {
    email: "asha@example.com",
    name: "Asha",
    role: "manager",
  });
  const operator = await platformMember(t.db, {
    email: "hamisi@example.com",
    name: "Hamisi",
    role: "operator",
  });
  const owner = await businessMember(t.db, {
    email: "baraka@example.com",
    name: "Baraka",
    role: "owner",
  });
  return {
    admin: await signedIn("admin@example.com"),
    asha: await signedIn(manager.email),
    hamisi: await signedIn(operator.email),
    baraka: await signedIn(owner.email),
    manager,
    operator,
  };
}

async function newVenue(admin: Client): Promise<string> {
  const created = await admin.request("POST", "/api/venues", {
    businessId: await testBusinessId(t.db),
    name: "Baraka's Cafe",
    region: "Dar es Salaam",
    area: "Mjimwema",
  });
  expect(created.status).toBe(201);
  return (created.body as { venue: { id: string } }).venue.id;
}

describe("Onboarding a venue", () => {
  test("from the owner's choice through the package, its payment and the setup, to the first guest", async () => {
    const { admin, asha, hamisi, baraka, manager, operator } = await team();
    const venueId = await newVenue(admin);
    const base = `/api/venues/${venueId}/onboarding`;

    // A new venue starts at its package: an issue for the admin and managers, not for operators.
    expect(await onboarding(baraka, venueId)).toMatchObject({
      stage: "choose",
      preference: null,
      issueId: null,
      ownerProtected: true,
      may: { prefer: true, confirm: false, pay: false, schedule: false },
      // What the owner gets ready for the first guest: nothing yet.
      ready: { packagesOnSale: 0 },
    });
    const packageIssue = (await onboarding(admin, venueId)).issueId;
    expect(packageIssue).not.toBeNull();
    // Whom the team calls: the business's owner.
    expect(
      ((await admin.request("GET", `/api/issues/${packageIssue}`)).body as IssueDetail).contact,
    ).toEqual({ name: "Baraka", email: "baraka@example.com", phone: null });
    // An operator reaches a venue only once its setup is handed to them.
    expect((await hamisi.request("GET", base)).status).toBe(404);
    expect((await onboarding(asha, venueId)).may).toEqual({
      prefer: false,
      confirm: true,
      pay: false,
      schedule: false,
    });

    // The owner prefers Install; the team never sets a preference.
    expect((await admin.request("PUT", `${base}/preference`, { plan: "install" })).status).toBe(
      403,
    );
    const chose = (await baraka.request("PUT", `${base}/preference`, { plan: "install" }))
      .body as VenueOnboarding;
    expect(chose).toMatchObject({ stage: "confirm", preference: { plan: "install" } });

    // Asha confirms what was agreed on the call, line by line, and so holds the issue.
    const FEE = {
      kind: "onboarding_fee",
      description: "Two technicians, one day",
      amountTsh: 80_000,
    };
    const MIKROTIK = { kind: "mikrotik_router", description: "hAP ax²", amountTsh: 190_000 };
    for (const refused of [
      { plan: "install", lines: [FEE] }, // Install brings a router
      { plan: "connect", lines: [FEE, MIKROTIK] }, // Connect uses the venue's own
      { plan: "install", lines: [MIKROTIK] }, // one onboarding fee
      { plan: "install", lines: [FEE, FEE, MIKROTIK] },
      { plan: "install", lines: [FEE, { ...MIKROTIK, description: null }] }, // the router's model
      { plan: "install", lines: [FEE, { ...MIKROTIK, description: "hpx" }] }, // a model HashiNet sets up
      { plan: "install", lines: [FEE, MIKROTIK, { kind: "other", amountTsh: 5_000 }] },
    ]) {
      expect((await asha.request("POST", `${base}/confirm`, refused)).status).toBe(400);
    }
    expect((await hamisi.request("POST", `${base}/confirm`, {})).status).toBe(403);
    const agreed = (
      await asha.request("POST", `${base}/confirm`, {
        plan: "install",
        lines: [MIKROTIK, FEE],
        note: "Two floors, about 40 guests at peak",
      })
    ).body as VenueOnboarding;
    expect(agreed).toMatchObject({
      stage: "pay",
      agreed: { plan: "install", lines: [FEE, MIKROTIK], totalTsh: 270_000 },
    });
    // Its invoice, due 7 days later (ADR-0013, 6).
    expect(agreed.invoice).toMatchObject({
      totalTsh: 270_000,
      paidTsh: 0,
      dueOn: businessDayOf(new Date(Date.now() + 7 * 86_400_000)),
      state: "due",
    });
    const invoiceId = agreed.invoice?.id ?? "";
    // Someone else's issue: the admin takes it over to change it.
    expect(
      (await admin.request("POST", `${base}/confirm`, { plan: "connect", lines: [FEE] })).status,
    ).toBe(403);
    // The owner's preference no longer changes.
    expect((await baraka.request("PUT", `${base}/preference`, { plan: null })).status).toBe(409);
    // Nor is the setup scheduled before it is paid.
    expect(
      (await asha.request("POST", `${base}/schedule`, { date: businessDayOf(new Date()) })).status,
    ).toBe(409);

    // The admin records what came in on its invoice, whoever holds the issue: a part first,
    // which leaves the rest due, then the rest. Never more than is owed.
    const pay = (amountTsh: number) =>
      admin.request("POST", "/api/billing/payments", {
        businessId: agreed.business.id,
        invoiceId,
        amountTsh,
        receivedOn: businessDayOf(new Date()),
        method: "mobile_money",
        reference: "",
      });
    expect((await pay(300_000)).status).toBe(400);
    expect((await pay(100_000)).status).toBe(204);
    expect((await onboarding(asha, venueId)).invoice).toMatchObject({
      paidTsh: 100_000,
      dueTsh: 170_000,
      state: "part_paid",
    });
    // Something paid: the package no longer changes.
    expect(
      (await asha.request("POST", `${base}/confirm`, { plan: "connect", lines: [FEE] })).status,
    ).toBe(409);
    expect((await pay(170_000)).status).toBe(204);
    const paid = await onboarding(admin, venueId);
    expect(paid).toMatchObject({
      stage: "schedule",
      invoice: { paidTsh: 270_000, dueTsh: 0, state: "paid" },
      // Asha holds it: the admin recorded the payment, the rest is hers.
      may: { confirm: false, pay: false, schedule: false },
    });
    expect((await onboarding(asha, venueId)).may).toMatchObject({ schedule: true });
    expect(
      (await asha.request("POST", `${base}/confirm`, { plan: "connect", lines: [FEE] })).status,
    ).toBe(409);

    // Scheduled: the package is done and the setup goes to Hamisi.
    expect((await asha.request("POST", `${base}/schedule`, { date: "2020-01-01" })).status).toBe(
      400,
    );
    const scheduled = (
      await asha.request("POST", `${base}/schedule`, {
        date: businessDayOf(new Date()),
        goesId: operator.membershipId,
      })
    ).body as VenueOnboarding;
    expect(scheduled.stage).toBe("add-router");
    const pkg = (await admin.request("GET", `/api/issues/${packageIssue}`)).body as IssueDetail;
    expect(pkg.issue.status).toBe("resolved");
    expect(pkg.events.map((e) => [e.action, e.actor?.name ?? null, e.data])).toEqual([
      ["opened", null, null],
      ["step", "Baraka", { step: "preferred", plan: "install" }],
      ["claimed", "Asha", null],
      ["step", "Asha", { step: "confirmed", plan: "install", totalTsh: 270_000 }],
      ["step", "Admin", { step: "paid", amountTsh: 270_000 }],
      ["step", "Asha", { step: "scheduled", date: businessDayOf(new Date()) }],
      ["resolved", null, { reason: "scheduled" }],
    ]);
    // Handed to Hamisi, it is his to see: his pass to install.
    const setup = (await hamisi.request("GET", "/api/issues")).body as IssueList;
    expect(setup.issues).toMatchObject([
      { kind: "venue_setup", mine: true, holder: { membershipId: operator.membershipId } },
    ]);
    // What to bring, and when; never what it cost.
    expect(await onboarding(hamisi, venueId)).toMatchObject({
      issueId: setup.issues[0]?.id ?? "",
      agreed: {
        plan: "install",
        lines: [
          { kind: "onboarding_fee", amountTsh: null },
          { kind: "mikrotik_router", description: "hAP ax²", amountTsh: null },
        ],
        totalTsh: null,
      },
      invoice: null,
    });
    expect(manager.membershipId).not.toBe(operator.membershipId);

    // A scheduled setup waits for its date: not stalled while the day hasn't passed, though
    // nothing is done; stalled once it has, with the router still not reached.
    await t.db.issueEvent.updateMany({ data: { at: new Date(Date.now() - 3 * 86_400_000) } });
    expect(
      ((await hamisi.request("GET", "/api/issues")).body as IssueList).issues[0]?.stalled,
    ).toBe(false);
    await t.db.venueOnboarding.update({
      where: { venueId },
      data: { setupDate: new Date(Date.now() - 2 * 86_400_000) },
    });
    expect(
      ((await hamisi.request("GET", "/api/issues")).body as IssueList).issues[0]?.stalled,
    ).toBe(true);

    // Hamisi adds the router at the venue handed to him, and nowhere else.
    const otherVenue = await newVenue(admin);
    await t.db.venueOnboarding.update({
      where: { venueId: otherVenue },
      data: { setupDate: new Date() },
    });
    const ROUTER = { name: "Baraka's Cafe", ipAddress: "192.168.88.3", apiUsername: "hashinet" };
    expect(
      (await hamisi.request("POST", "/api/routers", { ...ROUTER, venueId: otherVenue })).status,
    ).toBe(403);
    const added = await hamisi.request("POST", "/api/routers", { ...ROUTER, venueId });
    expect(added.status).toBe(201);
    const addedId = (added.body as { router: { id: string } }).router.id;
    // Editing and removing a router stay with the admin and managers.
    expect((await hamisi.request("DELETE", `/api/routers/${addedId}`)).status).toBe(403);
    await t.db.router.delete({ where: { id: addedId } });

    // The router reaches HashiNet and serves; the first guest closes the setup.
    const router = await t.db.router.create({
      data: {
        venueId,
        name: "Baraka's Cafe",
        ipAddress: "192.168.88.2",
        status: "online",
        lastSeenAt: new Date(),
        lastSetup: { ok: true, phases: [], blockers: [] },
        lastSetupAt: new Date(),
      },
    });
    expect((await onboarding(baraka, venueId)).stage).toBe("first-guest");
    const svc = api.app.get(OnboardingService);
    await svc.syncSetups();
    expect((await onboarding(baraka, venueId)).stage).toBe("first-guest");
    await t.db.wifiSession.create({
      data: { venueId, routerId: router.id, macAddress: "02:00:00:00:00:01" },
    });
    await svc.syncSetups();
    expect(await onboarding(baraka, venueId)).toMatchObject({ stage: "done", issueId: null });
    const closed = (await hamisi.request("GET", "/api/issues?status=resolved")).body as IssueList;
    expect(closed.issues.map((i) => i.kind)).toEqual(["venue_setup"]);
  });

  test("a package with nothing to charge goes straight to its setup day", async () => {
    const { admin, asha } = await team();
    const venueId = await newVenue(admin);
    const agreed = (
      await asha.request("POST", `/api/venues/${venueId}/onboarding/confirm`, {
        plan: "connect",
        lines: [{ kind: "onboarding_fee", description: "In town", amountTsh: 0 }],
      })
    ).body as VenueOnboarding;
    expect(agreed).toMatchObject({ stage: "schedule", invoice: null });
    // Nothing to pay: no invoice, and nothing a payment could settle.
    expect(
      (
        await admin.request("POST", "/api/billing/payments", {
          businessId: agreed.business.id,
          invoiceId: null,
          amountTsh: 1,
          receivedOn: businessDayOf(new Date()),
          method: "cash",
          reference: "",
        })
      ).status,
    ).toBe(409);
  });
});
