import { describe, expect, setSystemTime, test } from "bun:test";
import { DAILY_PRODUCT_EMAILS } from "../../../src/core/email/email-share.js";
import { MailLimitReached, ProductMail } from "../../../src/core/email/product-mail.js";
import { CapturingEmailSender } from "../api.js";
import { useTestDatabase } from "../harness.js";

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
    for (let n = 0; n < DAILY_PRODUCT_EMAILS + 2; n += 1) await mail.notify(message(n), today);
    expect(sender.sent).toHaveLength(DAILY_PRODUCT_EMAILS);
    expect(await t.db.heldEmail.count()).toBe(2);
    await expect(mail.sendNow(message(99), today)).rejects.toBeInstanceOf(MailLimitReached);
    // 23:30 in Dar es Salaam is still the same business day: nothing goes out.
    expect(await mail.releaseHeld(new Date("2026-12-13T20:30:00Z"))).toBe(0);
    // The next business day: the held notices go first, oldest first.
    const tomorrow = new Date("2026-12-14T05:00:00Z");
    setSystemTime(tomorrow);
    expect(await mail.releaseHeld(tomorrow)).toBe(2);
    expect(sender.sent.slice(-2).map((m) => m.subject)).toEqual(["Notice 10", "Notice 11"]);
    expect(await t.db.heldEmail.count()).toBe(0);
    setSystemTime();
  });
});
