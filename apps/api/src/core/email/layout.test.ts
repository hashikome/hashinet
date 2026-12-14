import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OutboxEmailSender, ResendEmailSender } from "./email-sender.js";
import { BLANK, composeEmail, type EmailBody } from "./layout.js";

const LETTERHEAD = { site: "https://hashinet.example.com", support: "support@example.com" };

const body: EmailBody = {
  ...BLANK,
  subject: "Selling is paused at <Zuhura & Co>",
  preview: "Pay and selling comes back.",
  title: "Selling is paused at <Zuhura & Co>",
  lead: ["The bill is overdue."],
  items: [
    { name: "INV-2026-12-0004", link: "/billing", detail: "TSh 18,400 · due by 7 December 2026" },
  ],
  paragraphs: [["Your invoices are on ", { words: "Billing", link: "/billing" }, "."]],
  action: { words: "Open the invitation", link: "https://hashinet.example.com/invite#token=abc" },
  reason: "as the owner of <Zuhura & Co> on HashiNet.",
};

describe("composeEmail", () => {
  const mail = composeEmail("owner@example.com", body, LETTERHEAD);

  test("the headline comes straight after the brand: no dateline over it", () => {
    expect(mail.text.split("\n").slice(0, 3)).toEqual([
      "HashiNet",
      "",
      "Selling is paused at <Zuhura & Co>",
    ]);
  });

  test("escapes what a business named, in the HTML", () => {
    expect(mail.html).toContain("Selling is paused at &lt;Zuhura &amp; Co&gt;");
    expect(mail.html).not.toContain("<Zuhura");
  });

  test("links sit on their words in the HTML; the plain text writes each address after them", () => {
    expect(mail.html).toContain('<a href="https://hashinet.example.com/billing">Billing</a>');
    expect(mail.text).toContain(
      "Your invoices are on Billing (https://hashinet.example.com/billing).",
    );
    expect(mail.text).toContain(
      "Open the invitation: https://hashinet.example.com/invite#token=abc",
    );
    expect(mail.text).not.toContain("<a ");
  });

  test("both end with who it was sent to, support and the sign-off", () => {
    const year = new Date().getUTCFullYear();
    const owner = `© ${year} Shikome Technology Limited, Dar es Salaam, Tanzania.`;
    expect(mail.text).toEndWith(
      `Sent to owner@example.com as the owner of <Zuhura & Co> on HashiNet.\n\nNeed help? Email support: support@example.com\n\nHashiNet\nhttps://hashinet.example.com\n${owner}\n`,
    );
    expect(mail.html).toContain('<a href="mailto:support@example.com">Email support</a>');
    expect(mail.html).toContain(owner);
    expect(mail.html).toContain('src="https://hashinet.example.com/email/logo.png"');
  });

  test("the plain text says the same as the HTML, in the same order", () => {
    const order = [
      "The bill is overdue.",
      "INV-2026-12-0004",
      "Your invoices are on",
      "Open the invitation",
      "Sent to",
    ];
    const at = (s: string) => order.map((w) => s.indexOf(w));
    for (const s of [mail.text, mail.html]) {
      const places = at(s);
      expect(places.every((p) => p >= 0)).toBe(true);
      expect([...places].sort((a, b) => a - b)).toEqual(places);
    }
  });

  test("sets no colours but the logo's and the action's, so the reader's theme shows through", () => {
    expect(mail.html).toContain('<meta name="color-scheme" content="light dark">');
    expect(mail.html).not.toMatch(/[^-]color:(?!#0D1B2A)/);
    expect(mail.html.match(/background:/g)).toHaveLength(1);
  });
});

describe("senders", () => {
  const mail = composeEmail("owner@example.com", body, LETTERHEAD);

  test("Resend gets both parts and a Reply-To of the support inbox", async () => {
    let sent: Record<string, unknown> = {};
    const transport = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    await new ResendEmailSender(
      "re_key",
      "HashiNet <hashinet@example.com>",
      "support@example.com",
      transport,
    ).send(mail);
    expect(sent).toMatchObject({
      from: "HashiNet <hashinet@example.com>",
      reply_to: "support@example.com",
      text: mail.text,
      html: mail.html,
    });
  });

  test("the outbox keeps the text and the HTML", async () => {
    const dir = await mkdtemp(join(tmpdir(), "outbox-"));
    await new OutboxEmailSender(dir).send(mail);
    const files = (await readdir(dir)).sort();
    expect(files.map((f) => f.split(".").at(-1))).toEqual(["html", "txt"]);
    expect(await readFile(join(dir, files[0] ?? ""), "utf8")).toBe(mail.html);
  });
});
