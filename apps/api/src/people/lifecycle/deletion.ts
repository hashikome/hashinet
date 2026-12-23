import { Inject, Injectable } from "@nestjs/common";
import { returnHandovers } from "../../books/cash/returns.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { SIGN_IN_SERVICE, type SignInService } from "../../core/auth/sign-in-service.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import { IssuesService } from "../../platform/issues/issues.service.js";
import { soleHolder } from "./rules.js";

/** The job asks auth as the server, not on a visitor's behalf. */
const SERVER = { ip: "127.0.0.1", agent: "hashinet people.deletion" };

/** The address a deleted person's row keeps: unique, and never anyone's. */
const tombstone = (id: string) => `deleted-${id}@deleted.invalid`;

/**
 * Deletes people on their day (ADR-0020): someone leaving, deactivated or removed whose 30 days have passed.
 * Their own data goes (address, phone, sessions, preferences, roles); the row keeps their name,
 * so the books and the audit log still say who did what. Then auth is asked to delete the account
 * (`people/remove`), every run until it answers, and that is recorded. Nobody is deleted while they
 * still hold HashiNet's admin role or a business's only ownership: that is reported, never forced.
 */
@Injectable()
export class PeopleDeletion {
  private readonly audit: AuditLog;

  constructor(
    private readonly db: PrismaService,
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
    private readonly issues: IssuesService,
  ) {
    this.audit = new AuditLog(db);
  }

  async sweep(now = new Date()): Promise<void> {
    const due = await this.db.user.findMany({
      where: { state: { not: "active" }, deletedAt: null, deletesAt: { lte: now } },
      select: { id: true },
    });
    for (const { id } of due) await this.deleteOne(id, now);

    const atAuth = await this.db.user.findMany({
      where: { deletedAt: { not: null }, removedFromAuthAt: null },
      select: { id: true, subject: true },
    });
    for (const u of atAuth) {
      try {
        await this.service.removePerson(SERVER, u.subject);
        await this.db.user.update({ where: { id: u.id }, data: { removedFromAuthAt: new Date() } });
      } catch (error) {
        // Auth is down or refused: asked again on the next run.
        captureFailure(error);
      }
    }
  }

  private async deleteOne(userId: string, now: Date): Promise<void> {
    const held = await soleHolder(this.db, userId);
    if (held !== null) {
      captureFailure(
        new Error(
          `A person due for deletion still holds ${held.role === "admin" ? "the admin role" : "a business's only ownership"}`,
        ),
      );
      return;
    }
    await this.db.$transaction(async (tx) => {
      // Claimed first, on the facts that made them due: someone who cancelled, was reactivated or
      // accepted an invitation since the sweep read them matches nothing, and is left alone.
      const claimed = await tx.user.updateMany({
        where: { id: userId, state: { not: "active" }, deletedAt: null, deletesAt: { lte: now } },
        data: { deletedAt: now },
      });
      if (claimed.count === 0) return;
      // Cash handed to them and never counted goes back to its giver as their roles end.
      const memberships = await tx.membership.findMany({
        where: { userId, status: "active" },
        select: { id: true },
      });
      await returnHandovers(
        tx,
        memberships.map((m) => m.id),
        null,
        this.audit,
        this.issues,
      );
      await tx.membership.updateMany({
        where: { userId, status: "active" },
        data: { status: "removed" },
      });
      await tx.session.deleteMany({ where: { userId } });
      await tx.userPreference.deleteMany({ where: { userId } });
      // No row keeps their address: the invitations sent to it go with it.
      const { email } = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      await tx.invitation.deleteMany({ where: { email } });
      await tx.user.update({
        where: { id: userId },
        data: {
          email: tombstone(userId),
          phone: null,
          hasPassword: false,
          hasAuthenticator: false,
          passkeyCount: 0,
          lastSignedInAt: null,
        },
      });
      await this.audit.atServer(
        {
          action: "account.delete",
          businessId: null,
          venueId: null,
          target: { type: "user", id: userId },
        },
        tx,
      );
    });
  }
}
