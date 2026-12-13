import { describe, expect, test } from "bun:test";
import type { BillingAccount, VenueOnboarding, VenueSites } from "@hashinet/types";
import { ServiceAccessService } from "../../../src/platform/billing/service-access.js";
import { packageKey } from "../../../src/platform/onboarding/begin.js";
import { openHosts } from "../../../src/venues/sites/open-sites.js";
import { browser, type Client, enrollAuthenticatorFor, useApi } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, platformMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const api = useApi();

/** A month's fees for the test business, issued and due in October: overdue now. */
async function overdueMonth(totalTsh = 10_000) {
  const businessId = await testBusinessId(t.db);
  const invoice = await t.db.invoice.create({
    data: {
      number: "INV-2026-10-0901",
      businessId,
      kind: "monthly_fees",
      period: new Date("2026-09-01T00:00:00Z"),
      issuedAt: new Date("2026-10-01T06:00:00Z"),
      dueOn: new Date("2026-10-07T00:00:00Z"),
      totalTsh,
      lines: { create: [{ position: 0, label: "Home", amountTsh: totalTsh }] },
    },
  });
  return { businessId, invoice };
}

async function signedIn(email: string): Promise<Client> {
  const c = browser(api);
  await enrollAuthenticatorFor(api, c, email);
  return c;
}
async function staff(role: "admin" | "manager" | "operator") {
  await platformMember(t.db, { email: `${role}@example.com`, name: role, role });
  return signedIn(`${role}@example.com`);
}
async function owner() {
  await businessMember(t.db, { email: "owner@example.com", name: "Owner", role: "owner" });
  return signedIn("owner@example.com");
}
const account = async (c: Client) =>
  (await c.request("GET", "/api/billing/account")).body as BillingAccount;
const today = () => new Date().toISOString().slice(0, 10);

/** How the Audit log names the newest event of `action`, as HashiNet's team reads it. */
async function loggedLabel(c: Client, action: string): Promise<string | null | undefined> {
  const list = (await c.request("GET", "/api/audit?kind=sales")).body as {
    entries: { action: string; target: { label: string | null } }[];
  };
  return list.entries.find((e) => e.action === action)?.target.label;
}

describe("voiding an invoice", () => {
  test("a month's fees issued in error is void: kept, never owed, its owner told why, access back", async () => {
    const { businessId, invoice } = await overdueMonth();
    const c = await owner();
    await api.app.get(ServiceAccessService).sync(businessId);
    expect((await account(c)).access.access).toBe("grace_period");

    const asha = await staff("manager");
    const voidIt = (reason: string) =>
      asha.request("POST", `/api/billing/invoices/${invoice.id}/void`, { reason });
    // A reason is needed: its owner reads it.
    expect((await voidIt("  ")).status).toBe(400);
    const sent = api.email.sent.length;
    expect((await voidIt("Issued for test sales\nbefore the home went live")).status).toBe(204);

    const after = await account(c);
    expect(after.invoices[0]).toMatchObject({
      number: invoice.number,
      state: "void",
      dueTsh: 0,
      voided: { reason: "Issued for test sales before the home went live." },
    });
    expect(after).toMatchObject({ dueTsh: 0, overdueTsh: 0, owed: [] });
    expect(after.access.access).toBe("enabled");
    const mail = api.email.sent.slice(sent).find((m) => m.subject.includes(invoice.number));
    expect(mail?.subject).toBe(`Invoice ${invoice.number} is void`);
    // Access back: the owner is told the void did it, never that they paid.
    const back = api.email.sent.slice(sent).find((m) => m.subject.startsWith("Nothing is overdue"));
    expect(back?.text).toContain(`Invoice ${invoice.number} is void, so nothing is overdue`);
    expect(api.email.sent.slice(sent).some((m) => /paid|payment/i.test(m.subject))).toBe(false);
    expect(
      await t.db.serviceAccessChange.findFirst({
        where: { businessId, access: "enabled" },
        select: { reason: true },
      }),
    ).toEqual({ reason: "bill_corrected" });
    const audit = await t.db.auditLog.findFirstOrThrow({
      where: { action: "billing.invoice.void" },
    });
    expect(audit).toMatchObject({ businessId, targetId: invoice.id });
    // The Audit log names it by its number.
    expect(await loggedLabel(asha, "billing.invoice.void")).toBe(invoice.number);
    expect(await t.db.issue.count({ where: { kind: "bill_due", status: "open" } })).toBe(0);
    // Void once: it can't be voided again, credited or paid.
    expect((await voidIt("Again.")).status).toBe(409);
    expect(
      (
        await asha.request("POST", `/api/billing/invoices/${invoice.id}/credit-notes`, {
          amountTsh: 1_000,
          reason: "Goodwill.",
        })
      ).status,
    ).toBe(409);
  });

  test("never once paid or credited, never a one-off charge, and only by HashiNet's admins and managers", async () => {
    const { businessId, invoice } = await overdueMonth();
    const admin = await staff("admin");
    const reason = { reason: "Issued in error." };
    expect(
      (
        await (
          await staff("operator")
        ).request("POST", `/api/billing/invoices/${invoice.id}/void`, reason)
      ).status,
    ).toBe(403);
    expect(
      (await (await owner()).request("POST", `/api/billing/invoices/${invoice.id}/void`, reason))
        .status,
    ).toBe(403);
    expect(
      (
        await admin.request("POST", "/api/billing/payments", {
          businessId,
          invoiceId: invoice.id,
          amountTsh: 1_000,
          receivedOn: today(),
          method: "cash",
          reference: "",
        })
      ).status,
    ).toBe(204);
    expect(
      (await admin.request("POST", `/api/billing/invoices/${invoice.id}/void`, reason)).status,
    ).toBe(409);

    const charge = await t.db.invoice.create({
      data: {
        number: "INV-2026-11-0902",
        businessId,
        kind: "onboarding",
        issuedAt: new Date("2026-11-01T06:00:00Z"),
        dueOn: new Date("2026-11-08T00:00:00Z"),
        totalTsh: 50_000,
        lines: { create: [{ position: 0, label: "In town", amountTsh: 50_000 }] },
      },
    });
    expect(
      (await admin.request("POST", `/api/billing/invoices/${charge.id}/void`, reason)).status,
    ).toBe(409);
  });
});

describe("credit notes", () => {
  test("a credit note takes up to what is left off an invoice, numbered in its own series", async () => {
    const { businessId, invoice } = await overdueMonth(10_000);
    const c = await owner();
    const asha = await staff("manager");
    await asha.request("POST", "/api/billing/payments", {
      businessId,
      invoiceId: invoice.id,
      amountTsh: 4_000,
      receivedOn: today(),
      method: "cash",
      reference: "",
    });
    const credit = (amountTsh: number, reason = "A fault on HashiNet's side.") =>
      asha.request("POST", `/api/billing/invoices/${invoice.id}/credit-notes`, {
        amountTsh,
        reason,
      });
    // More than the TSh 6,000 left is refused: a credit note is never a refund.
    expect((await credit(6_001)).status).toBe(400);
    expect((await credit(1_000, "")).status).toBe(400);
    const sent = api.email.sent.length;
    expect((await credit(1_000)).status).toBe(204);

    const once = await account(c);
    expect(once.invoices[0]).toMatchObject({
      paidTsh: 4_000,
      creditedTsh: 1_000,
      dueTsh: 5_000,
      state: "overdue",
    });
    const [note] = once.invoices[0]?.creditNotes ?? [];
    expect(note?.number).toMatch(/^CN-\d{4}-\d{2}-\d{4}$/);
    expect(note).toMatchObject({ invoiceNumber: invoice.number, amountTsh: 1_000 });
    // Money only is paid to HashiNet.
    expect(once.paidTsh).toBe(4_000);
    const mail = api.email.sent.slice(sent).find((m) => m.subject.startsWith("Credit note"));
    expect(mail?.subject).toBe(
      `Credit note ${note?.number}: TSh 1,000 off invoice ${invoice.number}`,
    );
    expect(
      await t.db.auditLog.count({ where: { action: "billing.credit_note.create", businessId } }),
    ).toBe(1);
    expect(await loggedLabel(asha, "billing.credit_note.create")).toBe(note?.number);

    // The rest credited: settled, and paid since money came in.
    expect((await credit(5_000)).status).toBe(204);
    const settled = await account(c);
    expect(settled.invoices[0]).toMatchObject({ dueTsh: 0, state: "paid" });
    expect(settled.invoices[0]?.creditNotes.map((n) => n.number)).toHaveLength(2);
    expect(settled.access.access).toBe("enabled");
    expect((await credit(1)).status).toBe(409);

    // The owner downloads the credit note as its own PDF.
    const pdf = await c.request("GET", `/api/billing/credit-notes/${note?.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(String(pdf.body).startsWith("%PDF-")).toBe(true);
    expect(
      (await (await staff("operator")).request("GET", `/api/billing/credit-notes/${note?.id}/pdf`))
        .status,
    ).toBe(403);
  });

  test("cleared by credit alone an invoice reads credited; an onboarding charge counts as paid and its package no longer changes", async () => {
    const asha = await staff("manager");
    const c = await owner();
    const created = await asha.request("POST", "/api/venues", {
      businessId: await testBusinessId(t.db),
      name: "Baraka's Cafe",
      region: "Dar es Salaam",
      area: "Mjimwema",
    });
    const venueId = (created.body as { venue: { id: string } }).venue.id;
    const confirm = (amountTsh: number) =>
      asha.request("POST", `/api/venues/${venueId}/onboarding/confirm`, {
        plan: "connect",
        lines: [{ kind: "onboarding_fee", description: "In town", amountTsh }],
      });
    expect((await confirm(50_000)).status).toBe(200);
    const [charge] = (await account(c)).invoices;
    const stage = async () =>
      ((await asha.request("GET", `/api/venues/${venueId}/onboarding`)).body as VenueOnboarding)
        .stage;
    expect(await stage()).toBe("pay");

    expect(
      (
        await asha.request("POST", `/api/billing/invoices/${charge?.id}/credit-notes`, {
          amountTsh: 50_000,
          reason: "Onboarding waived for a launch partner.",
        })
      ).status,
    ).toBe(204);
    expect((await account(c)).invoices[0]).toMatchObject({ state: "credited", dueTsh: 0 });
    expect(await stage()).not.toBe("pay");
    // Credited is settled history: the package no longer changes under it.
    expect((await confirm(20_000)).status).toBe(409);
  });

  test("a part credited onboarding charge freezes its package; cleared, its setup issue says paid", async () => {
    const asha = await staff("manager");
    const c = await owner();
    const created = await asha.request("POST", "/api/venues", {
      businessId: await testBusinessId(t.db),
      name: "Bahari Beach Bar",
      region: "Dar es Salaam",
      area: "Kunduchi",
    });
    const venueId = (created.body as { venue: { id: string } }).venue.id;
    const confirm = (amountTsh: number) =>
      asha.request("POST", `/api/venues/${venueId}/onboarding/confirm`, {
        plan: "connect",
        lines: [{ kind: "onboarding_fee", description: "In town", amountTsh }],
      });
    expect((await confirm(50_000)).status).toBe(200);
    const [charge] = (await account(c)).invoices;
    const credit = (amountTsh: number) =>
      asha.request("POST", `/api/billing/invoices/${charge?.id}/credit-notes`, {
        amountTsh,
        reason: "Launch discount.",
      });
    expect((await credit(10_000)).status).toBe(204);
    // Something is still left, but the credit already fixed the charge.
    expect((await confirm(20_000)).status).toBe(409);
    const paidSteps = async () =>
      (
        await t.db.issueEvent.findMany({
          where: { issue: { key: packageKey(venueId) }, action: "step" },
          select: { data: true },
        })
      ).filter((e) => (e.data as { step?: string } | null)?.step === "paid");
    expect(await paidSteps()).toHaveLength(0);
    expect((await credit(40_000)).status).toBe(204);
    expect(await paidSteps()).toHaveLength(1);
  });

  test("a credited extra site opens, and stays when another site is removed", async () => {
    const lodge = await t.db.venue.create({
      data: {
        businessId: await testBusinessId(t.db),
        name: "Lodge",
        region: "Mwanza",
        area: "Isamilo",
      },
    });
    const c = await owner();
    const path = `/api/venues/${lodge.id}/sites`;
    await c.request("POST", path, { host: "first.co.tz" });
    const second = (await c.request("POST", path, { host: "second.co.tz" })).body as VenueSites;
    const invoiceId = second.sites[1]?.invoice?.id ?? "";
    expect(await openHosts(t.db, lodge.id)).toEqual(["first.co.tz"]);
    const asha = await staff("manager");
    expect(
      (
        await asha.request("POST", `/api/billing/invoices/${invoiceId}/credit-notes`, {
          amountTsh: 10_000,
          reason: "Goodwill for a slow setup.",
        })
      ).status,
    ).toBe(204);
    expect(await openHosts(t.db, lodge.id)).toEqual(["first.co.tz", "second.co.tz"]);
    // Removing the first leaves one site and a credited slot: the slot is settled, so it stays.
    const first = (await c.request("GET", path)).body as VenueSites;
    await c.request("DELETE", `${path}/${first.sites[0]?.id}`);
    expect(await t.db.siteSlot.count({ where: { venueId: lodge.id } })).toBe(1);
    expect(await t.db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).toMatchObject({
      voidedAt: null,
    });
  });

  test("a credit note's PDF is its own business's, and says what was left once it was issued", async () => {
    const { invoice } = await overdueMonth(10_000);
    const c = await owner();
    const asha = await staff("manager");
    const credit = (amountTsh: number) =>
      asha.request("POST", `/api/billing/invoices/${invoice.id}/credit-notes`, {
        amountTsh,
        reason: "Goodwill.",
      });
    await credit(1_000);
    await credit(9_000);
    const notes = await t.db.creditNote.findMany({ orderBy: { issuedAt: "asc" } });
    const account = (await c.request("GET", "/api/billing/account")).body as BillingAccount;
    expect(account.invoices[0]?.creditNotes.map((n) => n.dueAfterTsh)).toEqual([9_000, 0]);

    const elsewhere = await testBusinessId(t.db, "Another Business");
    await businessMember(t.db, {
      email: "other@example.com",
      name: "Other",
      role: "owner",
      businessId: elsewhere,
    });
    const other = await signedIn("other@example.com");
    expect(
      (await other.request("GET", `/api/billing/credit-notes/${notes[0]?.id}/pdf`)).status,
    ).toBe(404);
  });
});
