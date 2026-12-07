import type { AppConfig } from "../config/config.js";
import { BUSINESS_TIME_ZONE } from "../time/business-day.js";
import type { EmailMessage } from "./email-sender.js";

/**
 * Every email's one form (workspace templates/email.md): the logo, a dateline and headline, the body,
 * at most one action, then the footer and the sign-off. Drawn twice from the same body, as HTML and as
 * its plain-text twin, saying the same in the same order. The HTML sets no colours but the logo's and
 * the action's, so the reader's light or dark theme shows through.
 */

/** Where an email comes from: the product's address and its support inbox. */
export interface Letterhead {
  site: string;
  support: string;
}

export const letterheadOf = (config: AppConfig): Letterhead => ({
  site: config.frontendOrigin,
  support: config.email.supportInbox,
});

/** A link on its words. `link` is a path on the site, or an absolute URL (a one-time link). */
interface EmailLink {
  words: string;
  link: string;
}

/** A paragraph: plain text and links, in order. Never markup, so a business's name stays text. */
type Paragraph = readonly (string | EmailLink)[];

/** An item: its name, linked where it has a page, over one line of detail. */
export interface EmailItem {
  name: string;
  link: string | null;
  detail: string;
}

export interface EmailBody {
  subject: string;
  /** The inbox's preview line, after the subject. */
  preview: string;
  /** The day the email is about, over the headline. */
  dateline: string | null;
  title: string;
  lead: Paragraph | null;
  /** A code to type, the largest thing in the email. */
  code: string | null;
  items: readonly EmailItem[];
  paragraphs: readonly Paragraph[];
  /** Someone's own words, quoted apart from HashiNet's: HashiNet's team's message to an owner. */
  quote: { by: string; text: string } | null;
  action: EmailLink | null;
  /** A short line under the action: how long its link works. */
  after: string | null;
  /** Why the reader has it, finishing "Sent to <address> ". */
  reason: string;
  note: string | null;
}

/** What most bodies leave out. */
export const BLANK = {
  dateline: null,
  lead: null,
  code: null,
  items: [],
  paragraphs: [],
  quote: null,
  action: null,
  after: null,
  note: null,
} as const satisfies Partial<EmailBody>;

/** The action's fill: the logo's ember, with midnight text, reads on light and dark alike. */
const EMBER = "#F59E2A";
const MIDNIGHT = "#0D1B2A";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** The logo, served by the web as an image: mail apps don't draw SVG. */
const LOGO_PATH = "/email/logo.png";

/** "Tuesday 1 December 2026": the business day an email is about, over its headline. */
export function datelineOf(instant: Date): string {
  const part = partsOf(instant, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return `${part.weekday} ${part.day} ${part.month} ${part.year}`;
}

/** "19:05 on 9 December 2026": when something happened, in business time. */
export function momentOf(instant: Date): string {
  const part = partsOf(instant, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return `${part.hour}:${part.minute} on ${part.day} ${part.month} ${part.year}`;
}

function partsOf(instant: Date, options: Intl.DateTimeFormatOptions): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIME_ZONE, ...options })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
}

const ownerLine = () =>
  `© ${new Date().getUTCFullYear()} Shikome Technology Limited, Dar es Salaam, Tanzania.`;

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const urlOf = (site: string, link: string) => (/^(https?|mailto):/.test(link) ? link : site + link);

/** The message for `to`: the body drawn as HTML and as plain text. */
export function composeEmail(to: string, body: EmailBody, letterhead: Letterhead): EmailMessage {
  return {
    to,
    subject: body.subject,
    text: emailText(to, body, letterhead),
    html: emailHtml(to, body, letterhead),
  };
}

/** The plain text has no links, so it writes each address after its words. */
function emailText(to: string, b: EmailBody, { site, support }: Letterhead): string {
  const words = (p: Paragraph) =>
    p
      .map((part) =>
        typeof part === "string"
          ? part
          : `${part.words} (${urlOf(site, part.link).replace(/^mailto:/, "")})`,
      )
      .join("");
  const out = ["HashiNet", ""];
  if (b.dateline !== null) out.push(b.dateline);
  out.push(b.title, "");
  if (b.lead !== null) out.push(words(b.lead), "");
  if (b.code !== null) out.push(b.code, "");
  for (const i of b.items) {
    out.push(`${i.name}: ${i.detail}`);
    if (i.link !== null) out.push(`  ${urlOf(site, i.link)}`);
    out.push("");
  }
  for (const p of b.paragraphs) out.push(words(p), "");
  if (b.quote !== null) {
    out.push(`${b.quote.by}:`, ...b.quote.text.split("\n").map((line) => `> ${line}`), "");
  }
  if (b.action !== null) out.push(`${b.action.words}: ${urlOf(site, b.action.link)}`, "");
  if (b.after !== null) out.push(b.after, "");
  out.push("--", `Sent to ${to} ${b.reason}`);
  if (b.note !== null) out.push(b.note);
  out.push("", `Need help? Email support: ${support}`);
  out.push("", "HashiNet", site, ownerLine());
  return `${out.join("\n")}\n`;
}

function emailHtml(to: string, b: EmailBody, { site, support }: Letterhead): string {
  const e = escapeHtml;
  const inline = (p: Paragraph) =>
    p
      .map((part) =>
        typeof part === "string"
          ? e(part)
          : `<a href="${e(urlOf(site, part.link))}">${e(part.words)}</a>`,
      )
      .join("");
  const small = "margin:0;font-size:12px;line-height:18px";
  // The logo with the name beside it; a mail app that blocks images still shows the name.
  const brand = (px: number) =>
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    `<td style="padding:0 ${Math.round(px / 3)}px 0 0;vertical-align:middle"><img src="${e(site + LOGO_PATH)}" width="${px}" height="${px}" alt="" style="display:block;border:0;border-radius:${Math.round(px / 4.5)}px"></td>` +
    `<td style="vertical-align:middle;font-size:${Math.round(px * 0.68)}px;line-height:${px}px;font-weight:600;letter-spacing:-0.01em">HashiNet</td></tr></table>`;
  const out = [brand(24)];
  if (b.dateline !== null) {
    out.push(`<p style="margin:32px 0 0;font-size:15px;line-height:22px">${e(b.dateline)}</p>`);
  }
  out.push(
    `<h1 style="margin:${b.dateline === null ? "32px" : "4px"} 0 0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-0.01em">${e(b.title)}</h1>`,
  );
  if (b.lead !== null) out.push(`<p style="margin:16px 0 0">${inline(b.lead)}</p>`);
  if (b.code !== null) {
    out.push(
      `<p style="margin:24px 0 0;font-size:34px;line-height:42px;font-weight:700;letter-spacing:0.18em">${e(b.code)}</p>`,
    );
  }
  for (const i of b.items) {
    const name =
      i.link === null
        ? e(i.name)
        : `<a href="${e(urlOf(site, i.link))}" style="text-decoration:none">${e(i.name)}</a>`;
    out.push(
      `<p style="margin:16px 0 0;font-size:17px;line-height:24px">${name}</p>` +
        `<p style="margin:2px 0 0;font-size:14px;line-height:21px">${e(i.detail)}</p>`,
    );
  }
  for (const p of b.paragraphs) out.push(`<p style="margin:16px 0 0">${inline(p)}</p>`);
  if (b.quote !== null) {
    const lines = b.quote.text
      .split("\n")
      .map((line) => `<p style="margin:0">${e(line)}</p>`)
      .join("");
    out.push(
      `<p style="margin:20px 0 0;font-size:14px;line-height:21px">${e(b.quote.by)}:</p>` +
        `<blockquote style="margin:4px 0 0;padding:0 0 0 14px;border-left:3px solid #8886">${lines}</blockquote>`,
    );
  }
  if (b.action !== null) {
    out.push(
      `<p style="margin:28px 0 0"><a class="action" href="${e(urlOf(site, b.action.link))}" style="display:inline-block;padding:12px 22px;border-radius:7px;background:${EMBER};color:${MIDNIGHT};font-weight:600;text-decoration:none">${e(b.action.words)}</a></p>`,
    );
  }
  if (b.after !== null) {
    out.push(`<p style="margin:12px 0 0;font-size:14px;line-height:21px">${e(b.after)}</p>`);
  }
  out.push(
    '<hr style="margin:40px 0 20px;border:0;border-top:1px solid #8884">',
    `<p style="${small}">Sent to ${e(to)} ${e(b.reason)}</p>`,
  );
  if (b.note !== null) out.push(`<p style="${small};margin-top:4px">${e(b.note)}</p>`);
  out.push(
    `<p style="${small};margin-top:12px">Need help? <a href="mailto:${e(support)}">Email support</a>.</p>`,
    `<div style="margin:24px 0 0">${brand(16)}</div>`,
    `<p style="${small};margin-top:4px"><a href="${e(site)}">${e(site)}</a></p>`,
    `<p style="${small};margin-top:2px;opacity:.75">${e(ownerLine())}</p>`,
  );
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">' +
    `<title>${e(b.title)}</title>` +
    // On a phone the action takes the full width; mail apps without media queries keep it text-sized.
    "<style>@media (max-width:600px){.action{display:block!important;text-align:center!important}}</style></head>" +
    `<body style="margin:0;font-family:${FONT};font-size:16px;line-height:24px">` +
    `<div style="display:none;max-height:0;overflow:hidden">${e(b.preview)}</div>` +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px"><tr><td style="padding:32px 24px;text-align:left">' +
    out.join("\n") +
    "</td></tr></table></td></tr></table></body></html>"
  );
}
