import {
  MONEY_ACCOUNT_KINDS,
  type MoneyAccount,
  type MoneyAccountChoices,
  type MoneyAccountList,
} from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { digits, oneLine, optionalLine, parseInput } from "../../core/http/validation.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";

const accountInput = z
  .object({
    name: oneLine(80).min(1, "is required"),
    kind: z.enum(MONEY_ACCOUNT_KINDS, "choose a kind"),
    provider: optionalLine(60),
    // Left blank, a cash box or a provider's balance has none.
    number: z
      .string()
      .trim()
      .default("")
      .transform((v) => v || null)
      .pipe(digits().nullable()),
    holder: optionalLine(120),
    branch: optionalLine(60),
    openingTsh: z
      .number("must be a number")
      .int("must be whole shillings")
      .min(0, "can't be below zero"),
    openingOn: z.iso.date("must be a date"),
  })
  .superRefine((a, ctx) => {
    // Guests pay to a bank account or a wallet: its bank or network, number and name are needed.
    if (a.kind === "bank_account" || a.kind === "mobile_money_wallet") {
      for (const key of ["provider", "number", "holder"] as const) {
        if (a[key] === null) ctx.addIssue({ code: "custom", path: [key], message: "is required" });
      }
    }
  });

const businessOf = (staff: Principal): string => {
  if (staff.businessId === null) {
    throw new NotFoundException(apiError("NOT_FOUND", "Accounts are a business's own."));
  }
  return staff.businessId;
};

/** How a way is known to the business's people: its label, or what it is. */
const wayName = (w: {
  label: string | null;
  kind: string;
  provider: string | null;
  number: string | null;
}) =>
  w.label ??
  (w.kind === "lipa_namba"
    ? `${w.provider ? `${w.provider} ` : ""}Lipa namba ${w.number ?? ""}`.trim()
    : w.kind === "bank_account"
      ? "Bank transfer"
      : "Mobile money");

/**
 * Where a business's money sits (Finance › Accounts; workspace business-money.md, 3): its owner adds
 * them, each with its opening balance; ways to be paid land in them.
 */
@Injectable()
export class MoneyAccountsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
  ) {}

  async list(staff: Principal): Promise<MoneyAccountList> {
    const rows = await this.db.moneyAccount.findMany({
      where: { businessId: businessOf(staff) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { ways: { select: { label: true, kind: true, provider: true, number: true } } },
    });
    return {
      accounts: rows.map(
        (a): MoneyAccount => ({
          id: a.id,
          name: a.name,
          kind: a.kind,
          provider: a.provider,
          number: a.number,
          holder: a.holder,
          branch: a.branch,
          openingTsh: a.openingTsh,
          openingOn: dateOf(a.openingOn),
          waysLanding: a.ways.map(wayName),
        }),
      ),
    };
  }

  async choices(staff: Principal): Promise<MoneyAccountChoices> {
    const accounts = await this.db.moneyAccount.findMany({
      where: { businessId: businessOf(staff) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true, kind: true },
    });
    return { accounts };
  }

  async add(staff: Principal, body: unknown): Promise<MoneyAccountList> {
    const input = parseInput(accountInput, body);
    const businessId = businessOf(staff);
    if (input.openingOn > businessDayOf(new Date())) {
      throw new BadRequestException(
        apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
          openingOn: "can't be in the future",
        }),
      );
    }
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      if (await tx.moneyAccount.findFirst({ where: { businessId, name: input.name } })) {
        throw new ConflictException(
          apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
            name: "is already one of your accounts",
          }),
        );
      }
      const account = await tx.moneyAccount.create({
        data: {
          businessId,
          name: input.name,
          kind: input.kind,
          provider: input.provider,
          number: input.number,
          holder: input.holder,
          branch: input.kind === "bank_account" ? input.branch : null,
          openingTsh: input.openingTsh,
          openingOn: new Date(`${input.openingOn}T00:00:00Z`),
          addedById: staff.membershipId,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "money_account.create",
          businessId,
          venueId: null,
          target: { type: "money_account", id: account.id },
          change: {
            before: {},
            after: {
              name: input.name,
              kind: input.kind,
              openingTsh: input.openingTsh,
              openingOn: input.openingOn,
            },
          },
        },
        tx,
      );
    });
    return this.list(staff);
  }
}
