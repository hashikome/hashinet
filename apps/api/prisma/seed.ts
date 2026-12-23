// Local development data, all invented: the prototype's personas (prototypes/hearth-design) with
// example.com addresses, so the screens can be checked against it. Safe to run again.
// Run with `bun run db:seed`. Production starts from `bun run platform:bootstrap-admin <email>` instead.
import type { BusinessRole, Region } from "@hashinet/types";
import { DEV_PASSWORD, standInSubject } from "../src/core/auth/stand-in.js";
import { loadConfig } from "../src/core/config/config.js";
import { createPrismaClient } from "../src/core/database/client.js";
import { copyToBusiness, copyToVenue } from "../src/guest/portal/copy-down.js";
import { PHASE_TITLES } from "../src/network/provisioning/setup.js";
import { SETUP_VERSION, type StoredSetup } from "../src/network/routers/router-journey.js";
import { DEFAULT_PACKAGES } from "../src/platform/bootstrap/bootstrap.js";
import { beginOnboarding, packageKey } from "../src/platform/onboarding/begin.js";
import { seedHistory } from "./seed-history.js";

if (process.env.NODE_ENV === "production") {
  throw new Error("The seed is for local development only.");
}

const db = createPrismaClient(loadConfig().databaseUrl);

/**
 * A seeded person, known to the development stand-in for auth by the same ID (`SIGNIN_STAND_IN`),
 * where every address signs in with the development password.
 */
async function person(email: string, name: string) {
  return (
    (await db.user.findUnique({ where: { email } })) ??
    (await db.user.create({
      data: {
        id: Bun.randomUUIDv7(),
        subject: standInSubject(email),
        email,
        name,
        hasPassword: true,
      },
    }))
  );
}

const admin = await person("paul@example.com", "Paul John");
if (!(await db.membership.findFirst({ where: { userId: admin.id, scope: "platform" } }))) {
  await db.membership.create({ data: { userId: admin.id, scope: "platform", role: "admin" } });
}
if ((await db.platformDefaultPackage.count()) === 0) {
  await db.platformDefaultPackage.createMany({
    data: DEFAULT_PACKAGES.map((p, position) => ({ ...p, position })),
  });
}

async function platformMember(email: string, name: string, role: "manager" | "operator") {
  const user = await person(email, name);
  const existing = await db.membership.findFirst({ where: { userId: user.id, scope: "platform" } });
  if (!existing) await db.membership.create({ data: { userId: user.id, scope: "platform", role } });
}

interface SeedVenue {
  name: string;
  region: Region;
  area: string;
}

/**
 * A business with its venues, its own copy of the default packages sold at every venue, and its
 * owner. Found by name, so a second run adds nothing.
 */
async function business(
  name: string,
  region: Region,
  area: string,
  venues: SeedVenue[],
  owner: [email: string, name: string],
) {
  const found = await db.business.findFirst({ where: { name }, include: { venues: true } });
  if (found) return found;
  const created = await db.business.create({
    data: { name, region, area, venues: { create: venues } },
    include: { venues: true },
  });
  // Its portal and every venue's start as the app's do, and every venue at its package.
  await copyToBusiness(db, created.id);
  for (const v of created.venues) {
    await copyToVenue(db, v.id, created.id);
    await beginOnboarding(db, v.id);
  }
  for (const p of DEFAULT_PACKAGES) {
    await db.package.create({
      data: {
        businessId: created.id,
        name: p.name,
        durationMinutes: p.durationMinutes,
        deviceLimit: p.deviceLimit,
        priceTsh: p.priceTsh,
        downloadSpeedMbps: 10,
      },
    });
  }
  const user = await person(...owner);
  await db.membership.create({
    data: { userId: user.id, scope: "business", businessId: created.id, role: "owner" },
  });
  return created;
}

async function businessMember(
  businessId: string,
  email: string,
  name: string,
  role: Exclude<BusinessRole, "owner">,
  venueIds: string[] = [],
) {
  const user = await person(email, name);
  const existing = await db.membership.findFirst({ where: { userId: user.id, businessId } });
  if (existing) return;
  await db.membership.create({
    data: {
      userId: user.id,
      scope: "business",
      businessId,
      role,
      venues: { create: venueIds.map((venueId) => ({ venueId })) },
    },
  });
}

await platformMember("asha@example.com", "Asha Komba", "manager");
await platformMember("hamisi@example.com", "Hamisi Juma", "operator");

// What running HashiNet cost (the prototype's), recorded by Paul and Asha. Invented.
if ((await db.platformCost.count()) === 0) {
  const byEmail = async (email: string) =>
    (
      await db.membership.findFirstOrThrow({
        where: { scope: "platform", user: { email } },
        select: { id: true },
      })
    ).id;
  const paul = await byEmail("paul@example.com");
  const asha = await byEmail("asha@example.com");
  const cost = (
    on: string,
    kind: "hosting" | "sms" | "mobile_money_charges" | "email_delivery",
    what: string,
    amountTsh: number,
    recordedById: string,
  ) => ({ occurredOn: new Date(`${on}T00:00:00Z`), kind, what, amountTsh, recordedById });
  await db.platformCost.createMany({
    data: [
      cost("2026-09-30", "hosting", "Server and database, September", 210_000, paul),
      cost("2026-09-30", "sms", "Texts sent for businesses' credits, September", 64_000, asha),
      cost("2026-10-31", "hosting", "Server and database, October", 210_000, paul),
      cost("2026-10-31", "sms", "Texts sent for businesses' credits, October", 71_500, asha),
      cost(
        "2026-10-31",
        "mobile_money_charges",
        "Charges on online sales and payouts, October",
        38_200,
        asha,
      ),
      cost(
        "2026-11-01",
        "email_delivery",
        "Invoices, invitations and sign-in emails, October",
        46_000,
        paul,
      ),
    ],
  });
}

const neema = await business(
  "Neema Hospitality",
  "Mwanza",
  "Isamilo",
  [
    { name: "Mama Neema Lodge", region: "Mwanza", area: "Isamilo" },
    { name: "Kijiwe Café", region: "Mwanza", area: "Kirumba" },
    { name: "Rock City Hostel", region: "Mwanza", area: "Capri Point" },
  ],
  ["neema@example.com", "Neema Mushi"],
);
const lodge = neema.venues.find((v) => v.name === "Mama Neema Lodge");
const cafe = neema.venues.find((v) => v.name === "Kijiwe Café");
if (!lodge || !cafe) throw new Error("Neema Hospitality's venues are missing.");
await businessMember(neema.id, "grace@example.com", "Grace Wambura", "business_manager");
await businessMember(neema.id, "daudi@example.com", "Daudi Masanja", "venue_manager", [lodge.id]);
await businessMember(neema.id, "musa@example.com", "Musa Lyimo", "venue_operator", [cafe.id]);
await businessMember(neema.id, "upendo@example.com", "Upendo Mrema", "accountant");
// Two accounts and two tills, invented (prototype money.js): the lodge's till lands in the M-Pesa wallet
// and is the default; the café reads out its own, which lands in the CRDB account.
if ((await db.paymentWay.count({ where: { businessId: neema.id } })) === 0) {
  const opened = new Date("2026-08-01T00:00:00Z");
  const wallet = await db.moneyAccount.create({
    data: {
      businessId: neema.id,
      name: "M-Pesa business wallet",
      kind: "mobile_money_wallet",
      provider: "M-Pesa",
      number: "0754 100 200",
      holder: "NEEMA HOSPITALITY",
      openingTsh: 150_000,
      openingOn: opened,
    },
  });
  const bank = await db.moneyAccount.create({
    data: {
      businessId: neema.id,
      name: "CRDB current account",
      kind: "bank_account",
      provider: "CRDB Bank",
      number: "0150 3381 4420",
      holder: "NEEMA HOSPITALITY LTD",
      branch: "Mwanza",
      openingTsh: 250_000,
      openingOn: opened,
    },
  });
  const reception = await db.paymentWay.create({
    data: {
      businessId: neema.id,
      kind: "lipa_namba",
      accountId: wallet.id,
      provider: "M-Pesa",
      number: "5123 4567",
      name: "NEEMA HOSPITALITY",
      label: "Lodge reception",
    },
  });
  const till = await db.paymentWay.create({
    data: {
      businessId: neema.id,
      kind: "lipa_namba",
      accountId: bank.id,
      provider: "CRDB",
      number: "6620 1188",
      name: "KIJIWE CAFE",
      label: "Café till",
    },
  });
  await db.business.update({
    where: { id: neema.id },
    data: { defaultPaymentWayId: reception.id },
  });
  await db.venue.update({ where: { id: cafe.id }, data: { paymentWayId: till.id } });
}

/**
 * A venue already serving, as one with a sales history is: its package agreed and its setup done
 * before the history starts, and a router set up and online. The router has no API account, so the
 * live monitor leaves it as it is rather than finding no router at its address. Safe to run again.
 */
async function servingVenue(venueId: string, name: string, since: Date) {
  const day = (d: Date) => new Date(`${d.toISOString().slice(0, 10)}T00:00:00Z`);
  await db.venueOnboarding.update({
    where: { venueId },
    data: {
      preference: "connect",
      preferredAt: since,
      plan: "connect",
      confirmedAt: since,
      setupDate: day(since),
      completedAt: since,
      lines: {
        deleteMany: {},
        create: [
          {
            position: 0,
            kind: "onboarding_fee",
            description: "Set up on its own router",
            amountTsh: 0,
          },
        ],
      },
    },
  });
  await db.issue.updateMany({
    where: { key: packageKey(venueId), status: "open" },
    data: { status: "resolved", resolvedAt: since },
  });
  if ((await db.router.count({ where: { venueId } })) > 0) return;
  const setup: StoredSetup = {
    ok: true,
    version: SETUP_VERSION,
    phases: Object.entries(PHASE_TITLES).map(([id, title]) => ({
      id,
      title,
      status: "pass",
      detail: "",
    })),
    blockers: [],
  };
  await db.router.create({
    data: {
      venueId,
      name: `${name} router`,
      model: "hAP ax²",
      ipAddress: "192.168.88.2",
      ssid: name,
      status: "online",
      internetOk: true,
      provisionedAt: since,
      lastSetup: setup as object,
      lastSetupAt: since,
      lastSeenAt: new Date(),
    },
  });
}

// Neema's venues serve, set up before their history starts (95 days ago).
const servingSince = new Date(Date.now() - 95 * 86_400_000);
for (const v of neema.venues) await servingVenue(v.id, v.name, servingSince);

// Its history, invented, for Analytics and the venue pages.
await seedHistory(
  db,
  neema.id,
  neema.venues.map((v) => v.id),
);

await business(
  "Juma's home",
  "Dar es Salaam",
  "Mbweni",
  [{ name: "Juma's home", region: "Dar es Salaam", area: "Mbweni" }],
  ["juma@example.com", "Juma Said"],
);
await business(
  "Bahari Beach Bar",
  "Dar es Salaam",
  "Mjimwema, Kigamboni",
  [{ name: "Bahari Beach Bar", region: "Dar es Salaam", area: "Mjimwema, Kigamboni" }],
  ["baraka@example.com", "Baraka Mollel"],
);

const counts = {
  businesses: await db.business.count(),
  venues: await db.venue.count(),
  memberships: await db.membership.count(),
  packages: await db.package.count(),
};
console.log(
  `Seeded: ${JSON.stringify(counts)}. With SIGNIN_STAND_IN=true, everyone's password is "${DEV_PASSWORD}".`,
);
await db.$disconnect();
