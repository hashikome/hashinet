import type { SignInService } from "../../core/auth/sign-in-service.js";
import type { PrismaClient } from "../../core/database/client.js";

/** The packages every new business starts with (ADR-0011, 10), in the order they are shown. */
export const DEFAULT_PACKAGES = [
  { name: "1 hour", durationMinutes: 60, deviceLimit: 1, priceTsh: "500" },
  { name: "1 day", durationMinutes: 1440, deviceLimit: 1, priceTsh: "1500" },
  { name: "1 week", durationMinutes: 10080, deviceLimit: 2, priceTsh: "7000" },
] as const;

export interface BootstrapResult {
  admin: "invited" | "exists";
  defaultPackages: "created" | "exist";
}

/** The bootstrap's own visitor, as the sign-in service's limits count it. */
const OPERATOR = { ip: "127.0.0.1", agent: "hashinet platform:bootstrap-admin" };

/**
 * What a fresh database needs before anyone can be invited: the platform's admin and the default
 * packages. The admin is invited like everyone (ADR-0019): auth's sign-in service emails the link,
 * and the admin sets up a way in and names themselves on HashiNet's invitation page. Safe to repeat:
 * with an admin already, nothing is sent; with only an invitation, it is sent again. Nothing else is
 * created; businesses, venues and people come only from invitations (ADR-0011).
 */
export async function bootstrapPlatform(
  db: PrismaClient,
  signIn: SignInService,
  input: { email: string },
): Promise<BootstrapResult> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("A valid email is required.");

  const existing = await db.membership.findFirst({
    where: { scope: "platform", role: "admin", status: "active" },
  });
  const sent =
    existing === null
      ? await signIn.invite(OPERATOR, {
          email,
          team: null,
          as: "its admin",
          inviter: null,
        })
      : null;
  return db.$transaction(async (tx) => {
    let admin: BootstrapResult["admin"] = "exists";
    if (sent !== null) {
      const now = new Date();
      await tx.invitation.updateMany({
        where: { scope: "platform", role: "admin", acceptedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.invitation.create({
        data: {
          email,
          scope: "platform",
          role: "admin",
          authInvitationId: sent.invitation,
          expiresAt: new Date(now.getTime() + sent.expiresIn * 1000),
        },
      });
      admin = "invited";
    }

    let defaultPackages: BootstrapResult["defaultPackages"] = "exist";
    if ((await tx.platformDefaultPackage.count()) === 0) {
      await tx.platformDefaultPackage.createMany({
        data: DEFAULT_PACKAGES.map((p, position) => ({ ...p, position })),
      });
      defaultPackages = "created";
    }
    return { admin, defaultPackages };
  });
}
