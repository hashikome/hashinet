import type {
  PaymentWay,
  PaymentWayList,
  PaymentWayRecord,
  VenuePaymentWay,
} from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { allows } from "../../core/access/policy.js";
import type { Principal } from "../../core/access/principal.js";
import { venueScope } from "../../core/access/venue-scope.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { digits, oneLine, optionalLine } from "../../core/http/validation.js";
import type {
  MoneyAccount,
  PaymentWay as PaymentWayRow,
  Prisma,
} from "../../generated/prisma/client.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import { VenuesService } from "../venues/venues.service.js";

const required = (max: number) => oneLine(max).min(1, "is required");
const common = {
  /** The account its money lands in. */
  accountId: z.uuid("choose an account"),
  label: optionalLine(60),
  /** Venues with no choice of their own read it out from now. */
  makeDefault: z.boolean().default(false),
};

/**
 * A way to be paid. A Lipa namba (a till) has its own provider, number and name, and lands in the
 * account chosen; a mobile number or a bank account is itself one of the accounts, of that kind, and
 * reads its details from it (workspace business-money.md, 3).
 */
export const paymentWayInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("lipa_namba"),
    provider: required(60),
    number: digits(),
    name: required(120),
    ...common,
  }),
  z.object({ kind: z.literal("mobile_number"), ...common }),
  z.object({ kind: z.literal("bank_account"), ...common }),
]);
type PaymentWayInput = z.infer<typeof paymentWayInput>;

export const venuePaymentWayInput = z.object({
  /** One of the business's ways; null follows the business's default. */
  wayId: z.uuid().nullable(),
});

type WayRow = PaymentWayRow & { account: MoneyAccount };
/** A way's row with the account it lands in. */
const WITH_ACCOUNT = { account: true } as const;

/** A detail the CHECKs guarantee: missing, the row is broken, and nothing is read out. */
function held(value: string | null, what: string, w: WayRow): string {
  if (value === null) throw new Error(`payment way ${w.id} has no ${what}`);
  return value;
}

/** What a guest pays to: a Lipa namba's own details, or its account's. */
function wayOf(w: WayRow): PaymentWay {
  const lipa = w.kind === "lipa_namba";
  const provider = lipa ? w.provider : held(w.account.provider, "provider", w);
  // What whoever sells reads first: a Lipa namba and its provider, the network, or the bank.
  const through = !lipa && provider ? provider : provider ? `${provider} Lipa namba` : "Lipa namba";
  return {
    kind: w.kind,
    provider,
    number: held(lipa ? w.number : w.account.number, "number", w),
    name: held(lipa ? w.name : w.account.holder, "name", w),
    branch: lipa ? null : w.account.branch,
    label: w.label,
    through,
  };
}

/** The columns a way's input writes, the ones its kind has no use for cleared. */
function columnsOf(input: PaymentWayInput) {
  const lipa = input.kind === "lipa_namba";
  return {
    kind: input.kind,
    accountId: input.accountId,
    provider: lipa ? input.provider : null,
    number: lipa ? input.number : null,
    name: lipa ? input.name : null,
    label: input.label,
  };
}

/** The account a way may land in: the business's own; for a mobile number or a bank account, one of that kind. */
async function checkAccount(
  tx: Prisma.TransactionClient,
  businessId: string,
  input: PaymentWayInput,
) {
  const account = await tx.moneyAccount.findFirst({ where: { id: input.accountId, businessId } });
  const kind = { mobile_number: "mobile_money_wallet", bank_account: "bank_account" } as const;
  const wanted = input.kind === "lipa_namba" ? null : kind[input.kind];
  if (account === null || (wanted !== null && account.kind !== wanted)) {
    throw new BadRequestException(
      apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
        accountId:
          wanted === null
            ? "is not one of your accounts"
            : `isn't one of your ${wanted === "bank_account" ? "bank accounts" : "mobile money wallets"}`,
      }),
    );
  }
}

const notFound = () =>
  new NotFoundException(apiError("NOT_FOUND", "That way to pay is not in your business."));

/**
 * A business's ways to pay (ADR-0017, 4): where guests pay by mobile money at its counters. Its
 * owner and business managers keep the list; one is the default, which venues with no choice of
 * their own read out, and it can't be removed while it is. Removing another moves the venues that
 * chose it to the default.
 */
@Injectable()
export class PaymentWaysService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly venues: VenuesService,
  ) {}

  async list(staff: Principal): Promise<PaymentWayList> {
    const businessId = this.businessOf(staff);
    const [business, ways, venues] = await Promise.all([
      this.db.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { defaultPaymentWayId: true },
      }),
      this.db.paymentWay.findMany({
        where: { businessId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { ...WITH_ACCOUNT, addedBy: { select: { user: { select: { name: true } } } } },
      }),
      // Only the venues the reader sees say where a way is used.
      this.db.venue.findMany({
        where: venueScope(staff),
        select: { id: true, name: true, paymentWayId: true },
        orderBy: { name: "asc" },
      }),
    ]);
    const defaultId = business.defaultPaymentWayId;
    // Which account a way lands in is the books': a venue manager sees what is read out, not where it goes.
    const readsAccounts = allows(staff.role, "money_account.read");
    const records: PaymentWayRecord[] = ways.map((w) => ({
      ...wayOf(w),
      id: w.id,
      account: readsAccounts ? { id: w.account.id, name: w.account.name } : null,
      isDefault: w.id === defaultId,
      addedAt: w.createdAt.toISOString(),
      addedBy: w.addedBy?.user.name ?? null,
      venues: venues
        .filter((v) => (v.paymentWayId ?? defaultId) === w.id)
        .map((v) => ({ id: v.id, name: v.name })),
    }));
    return { ways: records.sort((a, b) => Number(b.isDefault) - Number(a.isDefault)) };
  }

  async create(staff: Principal, input: PaymentWayInput): Promise<PaymentWayList> {
    const businessId = this.businessOf(staff);
    await this.db.$transaction(async (tx) => {
      const business = await this.lock(tx, businessId);
      await checkAccount(tx, businessId, input);
      const way = await tx.paymentWay.create({
        data: { businessId, addedById: staff.membershipId, ...columnsOf(input) },
        include: WITH_ACCOUNT,
      });
      // A business's first way is its default: there is always one while it has any.
      if (input.makeDefault || business.defaultPaymentWayId === null) {
        await this.makeDefault(tx, businessId, way.id);
      }
      await this.audit.record(
        staff,
        {
          action: "payment_way.create",
          businessId,
          venueId: null,
          target: { type: "payment_way", id: way.id },
          change: {
            before: {},
            after: { kind: input.kind, through: wayOf(way).through, account: way.account.name },
          },
        },
        tx,
      );
    });
    return this.list(staff);
  }

  async update(staff: Principal, id: string, input: PaymentWayInput): Promise<PaymentWayList> {
    const businessId = this.businessOf(staff);
    await this.db.$transaction(async (tx) => {
      await this.lock(tx, businessId);
      const before = await tx.paymentWay.findFirst({
        where: { id, businessId },
        include: WITH_ACCOUNT,
      });
      if (!before) throw notFound();
      await checkAccount(tx, businessId, input);
      const way = await tx.paymentWay.update({
        where: { id },
        data: columnsOf(input),
        include: WITH_ACCOUNT,
      });
      if (input.makeDefault) await this.makeDefault(tx, businessId, id);
      await this.audit.record(
        staff,
        {
          action: "payment_way.update",
          businessId,
          venueId: null,
          target: { type: "payment_way", id },
          change: {
            before: {
              through: wayOf(before).through,
              number: wayOf(before).number,
              account: before.account.name,
            },
            after: {
              through: wayOf(way).through,
              number: wayOf(way).number,
              account: way.account.name,
              makeDefault: input.makeDefault,
            },
          },
        },
        tx,
      );
    });
    return this.list(staff);
  }

  async remove(staff: Principal, id: string): Promise<PaymentWayList> {
    const businessId = this.businessOf(staff);
    await this.db.$transaction(async (tx) => {
      const business = await this.lock(tx, businessId);
      const way = await tx.paymentWay.findFirst({
        where: { id, businessId },
        include: WITH_ACCOUNT,
      });
      if (!way) throw notFound();
      if (business.defaultPaymentWayId === id) {
        throw new ConflictException(
          apiError(
            "PAYMENT_WAY_IS_DEFAULT",
            "This is your default way to pay. Make another the default first.",
          ),
        );
      }
      // Venues that chose it read out the default from now on.
      const moved = await tx.venue.updateMany({
        where: { businessId, paymentWayId: id },
        data: { paymentWayId: null },
      });
      await tx.paymentWay.delete({ where: { id } });
      await this.audit.record(
        staff,
        {
          action: "payment_way.delete",
          businessId,
          venueId: null,
          target: { type: "payment_way", id },
          change: {
            before: { through: wayOf(way).through, number: wayOf(way).number },
            after: { venuesMovedToDefault: moved.count },
          },
        },
        tx,
      );
    });
    return this.list(staff);
  }

  /** The way whoever sells at a venue reads out, within the reader's venues. */
  async atVenue(staff: Principal, venueId: string): Promise<VenuePaymentWay> {
    await this.venues.get(staff, venueId);
    return this.resolve(venueId);
  }

  async choose(
    staff: Principal,
    venueId: string,
    input: z.infer<typeof venuePaymentWayInput>,
  ): Promise<VenuePaymentWay> {
    const venue = await this.venues.get(staff, venueId);
    const { wayId } = input;
    // Under the business's lock, as the list's changes are, so a way removed meanwhile is refused.
    await this.db.$transaction(async (tx) => {
      const business = await this.lock(tx, venue.businessId);
      if (
        wayId !== null &&
        (await tx.paymentWay.count({ where: { id: wayId, businessId: venue.businessId } })) === 0
      ) {
        throw new BadRequestException(
          apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
            wayId: "is not one of your business's ways to pay",
          }),
        );
      }
      const before = await tx.venue.findUniqueOrThrow({
        where: { id: venueId },
        select: { paymentWayId: true },
      });
      // Choosing the default is following it, so a later change of default reaches the venue.
      const chosen = wayId === business.defaultPaymentWayId ? null : wayId;
      await tx.venue.update({ where: { id: venueId }, data: { paymentWayId: chosen } });
      await this.audit.record(
        staff,
        {
          action: "venue.payment_way.choose",
          businessId: venue.businessId,
          venueId,
          target: { type: "venue", id: venueId },
          change: { before: { wayId: before.paymentWayId }, after: { wayId: chosen } },
        },
        tx,
      );
    });
    return this.resolve(venueId);
  }

  /** A venue's way to pay: its own choice, or its business's default. */
  async resolve(venueId: string): Promise<VenuePaymentWay> {
    const { way, choiceId } = await this.wayAt(venueId);
    return { way: way ? wayOf(way) : null, choiceId };
  }

  /** For a sale by mobile money: what is read out, and the account the money lands in. */
  async forSale(venueId: string): Promise<{ way: PaymentWay; accountId: string } | null> {
    const { way } = await this.wayAt(venueId);
    return way ? { way: wayOf(way), accountId: way.accountId } : null;
  }

  private async wayAt(venueId: string) {
    const venue = await this.db.venue.findUniqueOrThrow({
      where: { id: venueId },
      select: {
        paymentWayId: true,
        paymentWay: { include: WITH_ACCOUNT },
        business: { select: { defaultPaymentWay: { include: WITH_ACCOUNT } } },
      },
    });
    return {
      way: venue.paymentWay ?? venue.business.defaultPaymentWay,
      choiceId: venue.paymentWayId,
    };
  }

  private businessOf(staff: Principal): string {
    if (staff.businessId === null) throw notFound();
    return staff.businessId;
  }

  /** The default from now; venues that had chosen it follow it, so a later change reaches them. */
  private async makeDefault(tx: Prisma.TransactionClient, businessId: string, wayId: string) {
    await tx.business.update({ where: { id: businessId }, data: { defaultPaymentWayId: wayId } });
    await tx.venue.updateMany({
      where: { businessId, paymentWayId: wayId },
      data: { paymentWayId: null },
    });
  }

  /** One change at a time to a business's ways, so its default is never lost between two. */
  private async lock(tx: Prisma.TransactionClient, businessId: string) {
    await lockBusiness(tx, businessId);
    return tx.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultPaymentWayId: true },
    });
  }
}
