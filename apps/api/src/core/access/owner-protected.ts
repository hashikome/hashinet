import type { PrismaClient } from "../../generated/prisma/client.js";
import { isProtected } from "./principal-from-session.js";

/**
 * Whether a business's owner has protected their sign-in (a passkey or the authenticator app, as
 * HashiNet last heard from auth). Until they have, none of its venues serves guests (ADR-0011, 9).
 */
export async function ownerProtected(
  db: Pick<PrismaClient, "membership">,
  businessId: string,
): Promise<boolean> {
  const owner = await db.membership.findFirst({
    where: { businessId, role: "owner", status: "active" },
    select: { user: { select: { hasAuthenticator: true, passkeyCount: true } } },
  });
  return owner !== null && isProtected(owner.user);
}
