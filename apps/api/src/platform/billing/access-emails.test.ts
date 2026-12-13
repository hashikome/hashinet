import { describe, expect, test } from "bun:test";
import { accessByBillsEmail } from "./access-emails.js";

const letterhead = { site: "https://hashinet.example", support: "support@example.com" };

describe("the email when a bill is settled", () => {
  test("a payment names what was paid and the invoices it settled, oldest first", () => {
    const email = accessByBillsEmail(
      "neema@example.com",
      "Neema Hospitality",
      {
        from: "enabled",
        holdEnded: false,
        byBills: { access: "enabled" },
        settled: {
          by: "payment",
          amountTsh: 60000,
          invoices: ["INV-2026-11-0005", "INV-2026-12-0006"],
        },
      },
      letterhead,
    );
    expect(email.subject).toBe("Your bill to HashiNet is paid");
    expect(email.text).toContain(
      "HashiNet recorded your payment of TSh 60,000 for INV-2026-11-0005 and INV-2026-12-0006",
    );
  });
});
