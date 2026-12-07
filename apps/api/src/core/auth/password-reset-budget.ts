import type { PrismaClient } from "../database/client.js";

/** Reset emails sent to one person per window, whatever address asks. */
const RESET_EMAILS_PER_WINDOW = 5;
const RESET_WINDOW_MINUTES = 15;

/**
 * Takes one reset email from the person's budget, atomically; false when it is spent. Better Auth's
 * limits are per client address, so without this anyone with many addresses could fill a staff
 * member's inbox.
 */
export async function consumeResetEmail(db: PrismaClient, userId: string): Promise<boolean> {
  const window = `${RESET_WINDOW_MINUTES} minutes`;
  const rows = await db.$queryRaw<{ emails_sent: number }[]>`
    INSERT INTO password_reset_budgets (user_id, window_started_at, emails_sent)
    VALUES (${userId}::uuid, now(), 1)
    ON CONFLICT (user_id) DO UPDATE SET
      emails_sent = CASE
        WHEN password_reset_budgets.window_started_at < now() - ${window}::interval THEN 1
        ELSE password_reset_budgets.emails_sent + 1 END,
      window_started_at = CASE
        WHEN password_reset_budgets.window_started_at < now() - ${window}::interval THEN now()
        ELSE password_reset_budgets.window_started_at END
    RETURNING emails_sent`;
  const sent = rows[0]?.emails_sent ?? Number.POSITIVE_INFINITY;
  return sent <= RESET_EMAILS_PER_WINDOW;
}
