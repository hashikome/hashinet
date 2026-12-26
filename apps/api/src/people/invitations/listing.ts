import type { Prisma } from "../../generated/prisma/client.js";

/** How long an expired or revoked invitation stays listed after that day, to be sent again. */
const KEPT_DAYS = 30;

const keptFrom = (now: Date) => new Date(now.getTime() - KEPT_DAYS * 86_400_000);

/**
 * The invitations a list shows: waiting, and those that expired or were revoked in the last 30 days, so
 * they can be sent again. An accepted one leaves the list; none is ever deleted.
 */
export function shown(now = new Date()) {
  const from = keptFrom(now);
  return {
    acceptedAt: null,
    OR: [{ revokedAt: null, expiresAt: { gt: from } }, { revokedAt: { gt: from } }],
  } satisfies Prisma.InvitationWhereInput;
}

/**
 * Waiting, or expired in the last 30 days, and revoked by no one: what a new invitation to the same address
 * replaces, and whose sender a new inviter must outrank.
 */
export function unended(now = new Date()) {
  return {
    acceptedAt: null,
    revokedAt: null,
    expiresAt: { gt: keptFrom(now) },
  } satisfies Prisma.InvitationWhereInput;
}

export function stateOf(row: { revokedAt: Date | null; expiresAt: Date }, now = new Date()) {
  if (row.revokedAt !== null) return "revoked" as const;
  return row.expiresAt.getTime() > now.getTime() ? ("waiting" as const) : ("expired" as const);
}

type Row = {
  email: string;
  scope: Prisma.InvitationWhereInput["scope"] & string;
  businessId: string | null;
  createdAt: Date;
  revokedAt: Date | null;
  expiresAt: Date;
};
type Reader = { invitation: { findMany: Prisma.TransactionClient["invitation"]["findMany"] } };

/**
 * Drops an expired or revoked invitation that a later one to the same address, in the same workspace,
 * replaced, so inviting again never leaves a red twin on the list.
 */
export async function latestOnly<T extends Row>(db: Reader, rows: T[]): Promise<T[]> {
  const ended = rows.filter((r) => stateOf(r) !== "waiting");
  if (ended.length === 0) return rows;
  const later = await db.invitation.findMany({
    where: { email: { in: [...new Set(ended.map((r) => r.email))] } },
    select: { email: true, scope: true, businessId: true, createdAt: true },
  });
  const replaced = (r: T) =>
    later.some(
      (l) =>
        l.email === r.email &&
        l.scope === r.scope &&
        l.businessId === r.businessId &&
        l.createdAt.getTime() > r.createdAt.getTime(),
    );
  return rows.filter((r) => stateOf(r) === "waiting" || !replaced(r));
}

type Lookup = { invitation: { findFirst: Prisma.TransactionClient["invitation"]["findFirst"] } };

/** Whether a later invitation to the same address, in the same workspace, replaced this one. */
export async function isReplaced(db: Lookup, row: Row): Promise<boolean> {
  const later = await db.invitation.findFirst({
    where: {
      email: row.email,
      scope: row.scope,
      businessId: row.businessId,
      createdAt: { gt: row.createdAt },
    },
    select: { id: true },
  });
  return later !== null;
}

/**
 * What sending an invitation again writes, only while it is still as it was read: neither accepted, nor
 * revoked or sent again meanwhile. Whoever sends it again becomes its sender.
 */
export function resentOnly(row: {
  id: string;
  revokedAt: Date | null;
  authInvitationId: string | null;
}) {
  return {
    id: row.id,
    acceptedAt: null,
    revokedAt: row.revokedAt,
    authInvitationId: row.authInvitationId,
  } satisfies Prisma.InvitationWhereInput;
}
