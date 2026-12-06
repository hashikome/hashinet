import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** One email, its HTML and its plain-text twin sent together (`composeEmail` makes both). */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends one email. Resolves once the provider has accepted it; rejects otherwise. */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export const EMAIL_SENDER = Symbol("EMAIL_SENDER");

/** Resend's HTTP API. No SDK: one request, with a timeout. A reply goes to the support inbox. */
export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly replyTo: string,
    private readonly transport: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const response = await this.transport("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        reply_to: this.replyTo,
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
    });
    if (!response.ok) throw new Error(`Resend refused the message: HTTP ${response.status}`);
  }
}

/**
 * Development without Resend: each message becomes two files in the outbox directory, its text
 * (where a sign-in code can be read) and its HTML, to open in a browser. Never in logs, which
 * redact codes anyway.
 */
export class OutboxEmailSender implements EmailSender {
  constructor(private readonly directory: string) {}

  async send(message: EmailMessage): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const name = `${new Date().toISOString().replaceAll(":", "-")}-${Bun.randomUUIDv7()}`;
    const body = `To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}`;
    await writeFile(join(this.directory, `${name}.txt`), body, { mode: 0o600 });
    await writeFile(join(this.directory, `${name}.html`), message.html, { mode: 0o600 });
  }
}
