import type { PrismaClient } from "../../core/database/client.js";

export interface AdminStatus {
  admin: string | null;
  /** The first admin's invitation, while it waits. */
  waiting: { email: string; expiresAt: Date } | null;
}

/** Who HashiNet's admin is, or the invitation that waits for one. */
export async function adminStatus(db: PrismaClient): Promise<AdminStatus> {
  const admin = await db.membership.findFirst({
    where: { scope: "platform", role: "admin", status: "active" },
    select: { user: { select: { email: true } } },
  });
  const waiting = await db.invitation.findFirst({
    where: {
      scope: "platform",
      role: "admin",
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { email: true, expiresAt: true },
  });
  return { admin: admin?.user.email ?? null, waiting };
}

/** One line for the startup log and the status command. */
export function describeAdmin(status: AdminStatus): string {
  if (status.admin !== null) return `HashiNet's admin: ${status.admin}.`;
  const waits = status.waiting
    ? ` An invitation waits for ${status.waiting.email} until ${status.waiting.expiresAt.toISOString()}.`
    : "";
  return `no admin: run bootstrap-admin EMAIL.${waits}`;
}
