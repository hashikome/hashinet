import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { requireConfirmed } from "../../core/auth/confirmed.js";
import { visitorOf } from "../../core/auth/sessions.js";
import type { Visitor } from "../../core/auth/sign-in-service.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { idParam } from "../../core/http/id-param.js";
import { parseInput } from "../../core/http/validation.js";
import { IntervalJob, ScheduledJobs } from "../../core/jobs/interval-job.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { RouterSync } from "../../network/monitor/router-sync.js";
import { RoutersModule } from "../../network/routers/routers.module.js";
import { InvitationSender } from "../../people/invitations/invitation-sender.js";
import { InvitationsModule } from "../../people/invitations/invitations.module.js";
import { withdrawOffersTo } from "../../people/invitations/pending.js";
import { deletesAtFrom } from "../../people/lifecycle/rules.js";
import { BusinessDeletion } from "./business-deletion.js";

const HOUR = 60 * 60 * 1000;
const typedName = z.object({
  name: z.string().trim().min(1, "Type the business's name to confirm."),
});
const archiveInput = typedName.extend({
  reason: z.string().trim().min(1, "Say why: it's kept in the audit log.").max(200),
});
const handOverInput = z.object({ membershipId: z.uuid() });

type Tx = Prisma.TransactionClient;

const notFound = () =>
  new NotFoundException(apiError("NOT_FOUND", "That business isn't on HashiNet."));

/** The name as typed matches the business's, ignoring case and spaces around it. */
function confirmName(typed: string, name: string): void {
  if (typed.trim().toLowerCase() !== name.trim().toLowerCase()) {
    throw new ConflictException(apiError("NAME_MISMATCH", `Type ${name} to confirm.`));
  }
}

/**
 * A business's lifecycle (ADR-0020, 4 and 5): its owner closes it, or HashiNet's admin archives it; either
 * way its hotspots let nobody in, its team reaches only Account and security, and it is deleted with its
 * records 30 days on unless the admin restores it first, as it was. No router setting changes, so Restore
 * needs none. A suspended business whose owner is gone or abusive is handed to another member by the
 * admin. Each takes Confirm it's you and is audited.
 */
@Injectable()
class BusinessLifecycle {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly sync: RouterSync,
    private readonly sender: InvitationSender,
  ) {}

  /** Its owner closes it, from Settings, typing its name. */
  async close(owner: Principal, body: unknown): Promise<void> {
    const { name } = parseInput(typedName, body);
    if (owner.businessId === null) throw notFound();
    await this.shut(owner, owner.businessId, name, null, "business.close");
  }

  /** HashiNet's admin archives it, with a reason, typing its name. */
  async archive(admin: Principal, businessId: string, body: unknown): Promise<void> {
    const { name, reason } = parseInput(archiveInput, body);
    await this.shut(admin, businessId, name, reason, "business.archive");
  }

  /**
   * Restore, before its day: as it was, with its team and its hotspots. Only with an owner left to run it.
   * It undoes a removal, so it asks no Confirm it's you (the approved prototype's step-up list).
   */
  async restore(admin: Principal, businessId: string): Promise<void> {
    const b = await this.db.business.findUnique({ where: { id: businessId } });
    if (b === null) throw notFound();
    if (b.status !== "closed") {
      throw new ConflictException(apiError("NOT_CLOSED", `${b.name} isn't closed.`));
    }
    const owners = await this.db.membership.count({
      where: { businessId, role: "owner", status: "active", user: { state: "active" } },
    });
    if (owners === 0) {
      throw new ConflictException(
        apiError(
          "NO_OWNER",
          `${b.name} has no owner left who can sign in, so it can't be restored.`,
        ),
      );
    }
    await this.db.$transaction(async (tx) => {
      await tx.business.update({
        where: { id: businessId },
        data: {
          status: "active",
          closedAt: null,
          closedByUserId: null,
          closedReason: null,
          deletesAt: null,
        },
      });
      await this.audit.record(
        admin,
        {
          action: "business.restore",
          businessId,
          venueId: null,
          target: { type: "business", id: businessId },
          change: { before: { status: "closed" }, after: { status: "active" } },
        },
        tx,
      );
    });
  }

  /**
   * Hands a suspended business to another of its members (ADR-0020, 5): they become its owner, its owners
   * become business managers. It stays suspended until its service access is changed. Every invitation its
   * owners sent stays valid: they held the role when they sent it; the new owner
   * withdraws any they don't want.
   */
  async handOver(
    admin: Principal,
    visitor: Visitor,
    businessId: string,
    body: unknown,
  ): Promise<void> {
    const { membershipId } = parseInput(handOverInput, body);
    const b = await this.db.business.findUnique({ where: { id: businessId } });
    if (b === null) throw notFound();
    if (b.status === "closed" || b.access !== "suspended") {
      throw new ConflictException(
        apiError(
          "NOT_SUSPENDED",
          `Suspend ${b.name} first: it's handed over only while suspended.`,
        ),
      );
    }
    const to = await this.db.membership.findFirst({
      where: {
        id: membershipId,
        businessId,
        status: "active",
        role: { not: "owner" },
        user: { state: "active" },
      },
      include: { user: { select: { name: true } } },
    });
    if (to === null) {
      throw new ConflictException(
        apiError(
          "NOT_A_MEMBER",
          `Choose someone on ${b.name}'s team who can sign in, other than its owner.`,
        ),
      );
    }
    await requireConfirmed(this.db, admin.sessionId);
    const withdrawn = await this.db.$transaction(async (tx) => {
      const owners = await tx.membership.findMany({
        where: { businessId, role: "owner", status: "active" },
        select: { id: true, userId: true },
      });
      const offers = await withdrawOffersTo(
        tx,
        [to.userId, ...owners.map((o) => o.userId)],
        businessId,
      );
      await tx.membership.updateMany({
        where: { id: { in: owners.map((o) => o.id) } },
        data: { role: "business_manager" },
      });
      await tx.membershipVenue.deleteMany({ where: { membershipId: to.id } });
      await tx.membership.update({ where: { id: to.id }, data: { role: "owner" } });
      await this.audit.record(
        admin,
        {
          action: "business.hand_over",
          businessId,
          venueId: null,
          target: { type: "membership", id: to.id },
          change: {
            before: { role: to.role, owners: owners.length },
            after: { role: "owner", to: to.user.name },
          },
        },
        tx,
      );
      return offers;
    });
    await this.sender.withdrawAll(visitor, withdrawn);
  }

  private async shut(
    actor: Principal,
    businessId: string,
    typed: string,
    reason: string | null,
    action: "business.close" | "business.archive",
  ): Promise<void> {
    const b = await this.db.business.findUnique({ where: { id: businessId } });
    if (b === null) throw notFound();
    if (b.status === "closed")
      throw new ConflictException(apiError("CLOSED", `${b.name} is already closed.`));
    // A mistyped name is said first: Confirm it's you is asked only for what would go through.
    confirmName(typed, b.name);
    await requireConfirmed(this.db, actor.sessionId);
    const now = new Date();
    const online = await this.db.$transaction(async (tx: Tx) => {
      await tx.business.update({
        where: { id: businessId },
        data: {
          status: "closed",
          closedAt: now,
          closedByUserId: actor.userId,
          closedReason: reason,
          deletesAt: deletesAtFrom(now),
        },
      });
      await this.audit.record(
        actor,
        {
          action,
          businessId,
          venueId: null,
          target: { type: "business", id: businessId },
          change: {
            before: { status: "active" },
            after: { status: "closed", ...(reason ? { reason } : {}) },
          },
        },
        tx,
      );
      return tx.wifiSession.findMany({
        where: { status: "connected", venue: { businessId } },
        select: { venueId: true, macAddress: true },
      });
    });
    // Its guests online go too: RADIUS lets nobody back in, so each is ended on its venue's routers.
    for (const s of online) {
      if (s.venueId) await this.sync.endDevice(s.venueId, s.macAddress).catch(captureFailure);
    }
  }
}

@Controller()
class BusinessLifecycleController {
  constructor(private readonly lifecycle: BusinessLifecycle) {}

  @Post("api/business/close")
  @HttpCode(204)
  @Can("business.close")
  async close(@CurrentPrincipal() owner: Principal, @Body() body: unknown): Promise<void> {
    await this.lifecycle.close(owner, body);
  }

  @Post("api/businesses/:id/archive")
  @HttpCode(204)
  @Can("business.archive")
  async archive(
    @CurrentPrincipal() admin: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.lifecycle.archive(admin, id, body);
  }

  @Post("api/businesses/:id/restore")
  @HttpCode(204)
  @Can("business.archive")
  async restore(
    @CurrentPrincipal() admin: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<void> {
    await this.lifecycle.restore(admin, id);
  }

  @Post("api/businesses/:id/hand-over")
  @HttpCode(204)
  @Can("business.archive")
  async handOver(
    @CurrentPrincipal() admin: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.lifecycle.handOver(admin, visitorOf(request), id, body);
  }
}

/** Deletes closed businesses on their day. */
@Injectable()
class BusinessJobs extends ScheduledJobs {
  protected readonly jobs: IntervalJob[];

  constructor(@Inject(APP_CONFIG) config: AppConfig, deletion: BusinessDeletion) {
    super(config.jobsEnabled);
    this.jobs = [new IntervalJob("businesses.deletion", HOUR, () => deletion.sweep())];
  }
}

/** Closing, archiving, restoring, handing over and deleting a business (ADR-0020, 4 and 5). */
@Module({
  imports: [RoutersModule, InvitationsModule],
  controllers: [BusinessLifecycleController],
  providers: [BusinessLifecycle, BusinessDeletion, BusinessJobs],
})
export class BusinessLifecycleModule {}
