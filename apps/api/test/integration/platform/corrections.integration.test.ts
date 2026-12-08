import { describe, expect, test } from "bun:test";
import type { BillingAccount, VenueOnboarding } from "@hashinet/types";
import { ServiceAccessService } from "../../../src/platform/billing/service-access.js";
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
    expect((await voidIt("Issued for test sales\nbefore the home went live.")).status).toBe(204);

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
    const audit = await t.db.auditLog.findFirstOrThrow({
      where: { action: "billing.invoice.void" },
    });
    expect(audit).toMatchObject({ businessId, targetId: invoice.id });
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
});
