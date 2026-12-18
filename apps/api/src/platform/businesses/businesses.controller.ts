import type {
  BusinessDetail,
  BusinessList,
  BusinessStanding,
  BusinessSummary,
  PlatformOverview,
  Region,
  RouterCondition,
  ServiceAccessDetail,
} from "@hashinet/types";
import { Body, Controller, Get, NotFoundException, Param, Put } from "@nestjs/common";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import { allows } from "../../core/access/policy.js";
import type { Principal } from "../../core/access/principal.js";
import { requireConfirmed } from "../../core/auth/confirmed.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { idParam } from "../../core/http/id-param.js";
import { parseInput } from "../../core/http/validation.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { routerCondition, worstCondition } from "../../network/routers/router-journey.js";
import { accessChangeInput, ServiceAccessService } from "../billing/service-access.js";
import { VENUE_FACTS, type VenueFacts, venueStage } from "../onboarding/onboarding-stage.js";

const venueSelect = {
  orderBy: { createdAt: "asc" },
  include: VENUE_FACTS,
} as const satisfies Prisma.Business$venuesArgs;

/** A business as the platform lists it: its first owner, and its venues with their facts. */
const listed = {
  memberships: {
    where: { role: "owner", status: "active" },
    orderBy: { createdAt: "asc" },
    take: 1,
    include: { user: { select: { name: true, email: true } } },
  },
  venues: venueSelect,
} as const satisfies Prisma.BusinessInclude;

type Counts = Map<string, { onlineNow: number; midSession: number }>;

/**
 * The businesses on HashiNet, as its team sees them: who owns and manages each, and each venue's
 * way to serving with its guests as counts only (ADR-0014, 1).
 */
@Controller("api/businesses")
export class BusinessesController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: ServiceAccessService,
  ) {}

  @Get()
  @Can("business.read")
  async list(): Promise<BusinessList> {
    const [rows, counts] = await Promise.all([
      this.db.business.findMany({
        where: { deletedAt: null },
        orderBy: { name: "asc" },
        include: listed,
      }),
      this.guestCounts({}),
    ]);
    return {
      businesses: rows.map((b) => {
        const venues = b.venues.map((v) => venueOf(v, counts));
        return {
          id: b.id,
          name: b.name,
          region: b.region as Region,
          area: b.area,
          owner: b.memberships[0]?.user ?? null,
          venues,
          // The worst of its routers: a venue with none adds nothing.
          condition: worstCondition(venues.filter((v) => v.routers > 0).map((v) => v.condition)),
          closed: b.status === "closed",
          createdAt: b.createdAt.toISOString(),
        };
      }),
    };
  }

  /** The platform's Overview: every business at a glance, and the three to look at first. */
  @Get("overview")
  @Can("platform.overview")
  async overview(): Promise<PlatformOverview> {
    const [rows, counts] = await Promise.all([
      this.db.business.findMany({
        where: { status: "active" },
        include: listed,
      }),
      this.guestCounts({}),
    ]);
    const all = rows.map((b) => {
      const conditions = b.venues.flatMap((v) => v.routers.map(routerCondition));
      const venues = b.venues.map((v) => venueOf(v, counts));
      const down = conditions.filter((c) => DOWN.has(c)).length;
      const settingUp = venues.some((v) => v.condition === "setting-up");
      const standing: BusinessStanding =
        b.access !== "enabled"
          ? { kind: "access", access: b.access }
          : down > 0
            ? { kind: "routers_down", routers: down }
            : settingUp
              ? { kind: "setting_up" }
              : { kind: "serving" };
      return {
        row: {
          id: b.id,
          name: b.name,
          region: b.region as Region,
          area: b.area,
          ownerName: b.memberships[0]?.user.name ?? null,
          standing,
          venues: venues.length,
          routers: conditions.length,
          devicesOnline: venues.reduce((n, v) => n + v.onlineNow, 0),
        },
        conditions,
        venues,
        settingUp,
      };
    });
    const venues = all.flatMap((b) => b.venues);
    const conditions = all.flatMap((b) => b.conditions);
    return {
      devicesOnline: venues.reduce((n, v) => n + v.onlineNow, 0),
      businesses: all.length,
      businessesSettingUp: all.filter((b) => b.settingUp).length,
      venues: venues.length,
      venuesServing: venues.filter((v) => v.condition === "serving").length,
      routersOnline: conditions.filter((c) => c === "serving").length,
      routersDown: conditions.filter((c) => DOWN.has(c)).length,
      first: all
        .map((b) => b.row)
        .sort(
          (a, b) =>
            URGENCY[a.standing.kind] - URGENCY[b.standing.kind] ||
            b.devicesOnline - a.devicesOnline ||
            a.name.localeCompare(b.name),
        )
        .slice(0, 3),
    };
  }

  @Get(":id")
  @Can("business.read")
  async get(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<BusinessDetail> {
    const [b, counts] = await Promise.all([
      this.db.business.findFirst({
        where: { id, deletedAt: null },
        include: {
          memberships: {
            // Its owners and managers; its operators are the business's own (ADR-0014, 1).
            where: {
              status: "active",
              role: { in: ["owner", "business_manager", "venue_manager"] },
            },
            orderBy: { createdAt: "asc" },
            include: {
              user: { select: { name: true, email: true, phone: true } },
              venues: { select: { venue: { select: { name: true } } } },
            },
          },
          venues: venueSelect,
        },
      }),
      this.guestCounts({ venue: { businessId: id } }),
    ]);
    if (!b) throw new NotFoundException(apiError("NOT_FOUND", "That business does not exist."));
    // Money is the admin's and managers' (billing is theirs): an operator sees the state, not sums.
    const serviceAccess = await this.access.detail(id, allows(staff.role, "billing.overview"));
    const owner = b.memberships.find((m) => m.role === "owner");
    const admin = allows(staff.role, "business.archive");
    const closed = b.status === "closed";
    const ownerLeft = await this.db.membership.count({
      where: { businessId: id, role: "owner", status: "active", user: { state: "active" } },
    });
    // Closing always records who did it and when it's deleted (the table's checks): a missing one is an error.
    const closedFacts =
      closed && b.closedAt && b.deletesAt && b.closedByUserId
        ? {
            since: b.closedAt,
            deletesAt: b.deletesAt,
            by: (
              await this.db.user.findUniqueOrThrow({
                where: { id: b.closedByUserId },
                select: { name: true },
              })
            ).name,
          }
        : null;
    if (closed && closedFacts === null)
      throw new Error(`Business ${b.id} is closed without its facts`);
    const pool = admin && !closed && b.access === "suspended" ? await this.handOverPool(id) : [];
    return {
      id: b.id,
      name: b.name,
      region: b.region as Region,
      area: b.area,
      createdAt: b.createdAt.toISOString(),
      owner: owner ? owner.user : null,
      people: b.memberships.map((m) => ({
        membershipId: m.id,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        venues: m.venues.map((v) => v.venue.name),
      })),
      venues: b.venues.map((v) => venueOf(v, counts)),
      serviceAccess,
      closed: closedFacts && {
        since: closedFacts.since.toISOString(),
        by: closedFacts.by,
        // The owner closes without a reason; HashiNet's admin archives with one.
        byOwner: b.closedReason === null,
        reason: b.closedReason,
        deletesAt: closedFacts.deletesAt.toISOString(),
      },
      lifecycle: {
        mayArchive: admin && !closed,
        mayRestore: admin && closed,
        restoreRefused:
          closed && ownerLeft === 0
            ? `${b.name} has no owner left who can sign in, so restoring it would leave nobody to run it.`
            : null,
        mayHandOver: admin && !closed && b.access === "suspended",
        handOverTo: pool,
      },
    };
  }

  /** Its members who can sign in, other than its owners: business managers first, as they run it all already. */
  private async handOverPool(businessId: string) {
    const rows = await this.db.membership.findMany({
      where: { businessId, status: "active", role: { not: "owner" }, user: { state: "active" } },
      orderBy: { createdAt: "asc" },
      select: { id: true, role: true, user: { select: { name: true } } },
    });
    const rank = (r: string) => (r === "business_manager" ? 0 : 1);
    return rows
      .sort((x, y) => rank(x.role) - rank(y.role))
      .map((m) => ({ membershipId: m.id, name: m.user.name, role: m.role }));
  }

  /** HashiNet's team holds a business's access by hand, or gives it back to its bills (ADR-0014, 4). */
  @Put(":id/service-access")
  @Can("business.access")
  async changeAccess(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<ServiceAccessDetail> {
    const input = parseInput(accessChangeInput, body);
    // Shutting a business out or stopping it recording takes Confirm it's you.
    if (input.mode === "hold" && (input.access === "suspended" || input.access === "read_only")) {
      await requireConfirmed(this.db, staff.sessionId);
    }
    return this.access.change(staff, id, input);
  }

  /**
   * Devices on a session at each venue: at a router that answers (online now), or not
   * (mid-session: their time runs while the router is down). Counts, never who.
   */
  private async guestCounts(where: Prisma.WifiSessionWhereInput): Promise<Counts> {
    const rows = await this.db.wifiSession.groupBy({
      by: ["venueId", "routerId"],
      where: { ...where, status: "connected", venueId: { not: null } },
      _count: { _all: true },
    });
    const routerIds = rows.flatMap((r) => (r.routerId ? [r.routerId] : []));
    const online = new Set(
      (
        await this.db.router.findMany({
          where: { status: "online", id: { in: routerIds } },
          select: { id: true },
        })
      ).map((r) => r.id),
    );
    const counts: Counts = new Map();
    for (const r of rows) {
      if (!r.venueId) continue;
      const c = counts.get(r.venueId) ?? { onlineNow: 0, midSession: 0 };
      if (r.routerId && online.has(r.routerId)) c.onlineNow += r._count._all;
      else c.midSession += r._count._all;
      counts.set(r.venueId, c);
    }
    return counts;
  }
}

/** A router that should serve and doesn't. */
const DOWN = new Set<RouterCondition>(["offline", "no-internet", "needs-attention"]);

/** Which standing is looked at first. */
const URGENCY: Record<BusinessStanding["kind"], number> = {
  access: 0,
  routers_down: 1,
  setting_up: 2,
  serving: 3,
};

/** A venue as the platform lists it: where it is, its condition and stage, its guests as counts. */
function venueOf(
  v: VenueFacts & { id: string; name: string; region: string; area: string },
  counts: Counts,
): BusinessSummary["venues"][number] {
  const c = counts.get(v.id);
  return {
    id: v.id,
    name: v.name,
    region: v.region as Region,
    area: v.area,
    routers: v.routers.length,
    condition: worstCondition(v.routers.map(routerCondition)),
    stage: venueStage(v),
    onlineNow: c?.onlineNow ?? 0,
    midSession: c?.midSession ?? 0,
  };
}
