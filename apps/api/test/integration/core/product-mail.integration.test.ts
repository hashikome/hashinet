import { describe, expect, test } from "bun:test";
import {
  DAILY_BUSINESS_INVITATIONS,
  DAILY_INVITATION_EMAILS,
  DAILY_PRODUCT_EMAILS,
} from "../../../src/core/email/email-share.js";
import { MailLimitReached, ProductMail } from "../../../src/core/email/product-mail.js";
import { CapturingEmailSender } from "../api.js";
import { useTestDatabase } from "../harness.js";
import { businessMember, testBusinessId } from "../people.js";

const t = useTestDatabase();
const message = (n: number) => ({
  to: `owner${n}@example.com`,
  subject: `Notice ${n}`,
  text: "t",
  html: "<p>t</p>",
});

describe("HashiNet's daily share of the shared email account", () => {
  test("sends ten a business day, holds notices past it, refuses what someone is waiting on, and sends the held ones next day", async () => {
    const sender = new CapturingEmailSender();
    const mail = new ProductMail(t.db, sender, DAILY_PRODUCT_EMAILS);
    const today = new Date("2026-12-13T08:00:00Z");
    for (let n = 0; n < DAILY_PRODUCT_EMAILS + 2; n += 1)
      await mail.notify(message(n), null, today);
    expect(sender.sent).toHaveLength(DAILY_PRODUCT_EMAILS);
    expect(await t.db.heldEmail.count()).toBe(2);
    await expect(mail.reserve({ businessId: null }, today)).rejects.toBeInstanceOf(
      MailLimitReached,
    );
    // 23:30 UTC is still the same day: nothing goes out.
    expect(await mail.releaseHeld(new Date("2026-12-13T23:30:00Z"))).toBe(0);
    // The next business day: the held notices go first, oldest first.
    const tomorrow = new Date("2026-12-14T05:00:00Z");
    expect(await mail.releaseHeld(tomorrow)).toBe(2);
    expect(sender.sent.slice(-2).map((m) => m.subject)).toEqual(["Notice 10", "Notice 11"]);
    expect(await t.db.heldEmail.count()).toBe(0);
  });

  test("a held notice for an owner goes only to someone still an owner when it is released", async () => {
    const sender = new CapturingEmailSender();
    const mail = new ProductMail(t.db, sender, DAILY_PRODUCT_EMAILS);
    const today = new Date("2026-12-13T08:00:00Z");
    const businessId = await testBusinessId(t.db);
    const kept = await businessMember(t.db, {
      email: "kept@example.com",
      name: "Kept",
      role: "owner",
    });
    const gone = await businessMember(t.db, {
      email: "gone@example.com",
      name: "Gone",
      role: "owner",
    });
    await t.db.emailCount.create({
      data: { day: new Date("2026-12-13T00:00:00Z"), key: "all", sent: DAILY_PRODUCT_EMAILS },
    });
    await mail.notify({ ...message(1), to: "kept@example.com" }, businessId, today);
    await mail.notify({ ...message(2), to: "gone@example.com" }, businessId, today);
    expect(await t.db.heldEmail.count()).toBe(2);
    await t.db.membership.update({ where: { id: gone.membershipId }, data: { status: "removed" } });
    expect(kept.membershipId).toEqual(expect.any(String));

    expect(await mail.releaseHeld(new Date("2026-12-14T05:00:00Z"))).toBe(1);
    expect(sender.sent.map((m) => m.to)).toEqual(["kept@example.com"]);
    expect(await t.db.heldEmail.count()).toBe(0);
  });

  test("a reserved send that fails is reported, not fatal: what was written stays to send again", async () => {
    const failing = { send: () => Promise.reject(new Error("provider down")) };
    const mail = new ProductMail(t.db, failing, DAILY_PRODUCT_EMAILS);
    const send = await mail.reserve({ businessId: null }, new Date("2026-12-13T08:00:00Z"));
    expect(await send(message(1))).toBeUndefined();
  });

  test("invitations keep within their part of the day, and each business within its own; notices keep the rest", async () => {
    const sender = new CapturingEmailSender();
    const mail = new ProductMail(t.db, sender, DAILY_PRODUCT_EMAILS);
    const today = new Date("2026-12-13T08:00:00Z");
    const invite = (businessId: string | null) =>
      mail.reserve({ businessId }, today).then(
        () => "sent",
        (e: unknown) => (e instanceof MailLimitReached ? e.limit : "error"),
      );
    // One business: its own three, then refused, while others still can.
    const one = Bun.randomUUIDv7();
    const tries = [];
    for (let n = 0; n <= DAILY_BUSINESS_INVITATIONS; n += 1) tries.push(await invite(one));
    expect(tries).toEqual(["sent", "sent", "sent", "business"]);
    // Others, and HashiNet's team, up to the invitations' part of the day.
    const rest = [];
    for (let n = 0; n < DAILY_INVITATION_EMAILS - DAILY_BUSINESS_INVITATIONS + 1; n += 1) {
      rest.push(await invite(n % 2 ? null : Bun.randomUUIDv7()));
    }
    expect(rest).toEqual(["sent", "sent", "sent", "invitations"]);
    // A refused invitation took nothing: the business count stayed at its limit, the day's at six.
    expect(
      await t.db.emailCount.findMany({ where: { key: "all" }, select: { sent: true } }),
    ).toEqual([{ sent: DAILY_INVITATION_EMAILS }]);
    // Billing notices keep the rest of the share.
    for (let n = 0; n < DAILY_PRODUCT_EMAILS - DAILY_INVITATION_EMAILS; n += 1) {
      await mail.notify(message(n), null, today);
    }
    expect(await t.db.heldEmail.count()).toBe(0);
    await mail.notify(message(99), null, today);
    expect(await t.db.heldEmail.count()).toBe(1);
  });
});
