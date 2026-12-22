import { PLATFORM_COST_KINDS, type PlatformCost, type PlatformCostList } from "@hashinet/types";
import { BadRequestException, Injectable } from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { oneLine, parseInput } from "../../core/http/validation.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";

const costInput = z.object({
  what: oneLine(160).min(1, "is required"),
  kind: z.enum(PLATFORM_COST_KINDS, "choose a kind"),
  amountTsh: z
    .number("must be a number")
    .int("must be whole shillings")
    .positive("must be above zero"),
  on: z.iso.date("must be a date"),
});

const RECORDED = { recordedBy: { select: { user: { select: { name: true } } } } } as const;

const costOf = (row: {
  id: string;
  occurredOn: Date;
  kind: PlatformCost["kind"];
  what: string;
  amountTsh: number;
  recordedBy: { user: { name: string } } | null;
}): PlatformCost => ({
  id: row.id,
  on: dateOf(row.occurredOn),
  kind: row.kind,
  what: row.what,
  amountTsh: row.amountTsh,
  recordedBy: row.recordedBy?.user.name ?? null,
});

/** What running HashiNet costs: recorded by its admin and managers, never changed (workspace business-money.md, 9). */
@Injectable()
export class CostsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
  ) {}

  async list(): Promise<PlatformCostList> {
    const rows = await this.db.platformCost.findMany({
      include: RECORDED,
      orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }],
    });
    return {
      costs: rows.map(costOf),
      totalTsh: rows.reduce((sum, r) => sum + r.amountTsh, 0),
    };
  }

  async add(staff: Principal, body: unknown): Promise<PlatformCost> {
    const input = parseInput(costInput, body);
    if (input.on > businessDayOf(new Date())) {
      throw new BadRequestException(
        apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
          on: "can't be in the future",
        }),
      );
    }
    const row = await this.db.$transaction(async (tx) => {
      const created = await tx.platformCost.create({
        data: {
          occurredOn: new Date(`${input.on}T00:00:00Z`),
          kind: input.kind,
          what: input.what,
          amountTsh: input.amountTsh,
          recordedById: staff.membershipId,
        },
        include: RECORDED,
      });
      await this.audit.record(
        staff,
        {
          action: "cost.add",
          businessId: null,
          venueId: null,
          target: { type: "cost", id: created.id },
          change: { before: {}, after: { kind: input.kind, amountTsh: input.amountTsh } },
        },
        tx,
      );
      return created;
    });
    return costOf(row);
  }
}
