import { GoneException } from "@nestjs/common";
import type { PrismaClient } from "../database/client.js";
import { apiError } from "../http/error-envelope.js";

export const confirmFirst = () =>
  new GoneException(apiError("CONFIRM_REQUIRED", "Confirm it's you first."));

/**
 * An action that acts on someone's access (Deactivate, Remove, Leave) runs only while the session's
 * Confirm it's you is fresh: the sign-in's own for 10 minutes after a passkey or the authenticator, or a
 * Confirm it's you just done.
 */
export async function requireConfirmed(
  db: Pick<PrismaClient, "session">,
  sessionId: string,
): Promise<void> {
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: { changeFlow: true, changesUntil: true },
  });
  if (
    session === null ||
    session.changeFlow === null ||
    session.changesUntil === null ||
    session.changesUntil.getTime() <= Date.now()
  ) {
    throw confirmFirst();
  }
}
