import { createHash } from "node:crypto";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/database/prisma.service.js";
import { FILE_STORE, type FileStore } from "../../core/files/file-store.js";
import { NotAnImageError, processReceipt } from "../../core/files/images.js";
import { apiError } from "../../core/http/error-envelope.js";

/** Every receipt is under this prefix, a business's under its id: nothing else in the store matches. */
const PREFIX = "receipts/";
/** A receipt photo is made small on the phone first (about 1600 px), so this is ample. */
export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MADE_HERE = new RegExp(`^${PREFIX}${UUID}/${UUID}-[0-9a-f]{16}\\.webp$`);
/** How old an unreferenced photo must be before the sweep removes it: its cost may not be saved yet. */
const SWEEP_AFTER_MS = 24 * 60 * 60_000;

/** Where a cost's receipt photo is read: the books' route, which checks who may see it. */
export const receiptRoute = (expenseId: string) => `/api/cash/receipts/${expenseId}`;

/**
 * Photos of receipts for costs paid from cash (business-books.md, B3). Each is stored under its
 * business and the person who took it, so a cost can name only a photo its own payer took; the store
 * is private, and a photo is read only through the books' route, which checks who may see the cost.
 */
@Injectable()
export class Receipts {
  constructor(
    private readonly db: PrismaService,
    @Inject(FILE_STORE) private readonly store: FileStore,
  ) {}

  /** Stores a photo taken by `membershipId` and returns its key, for the cost to name. */
  async save(businessId: string, membershipId: string, upload: Uint8Array): Promise<string> {
    const bytes = await processReceipt(upload).catch((err: unknown) => {
      if (!(err instanceof NotAnImageError)) throw err;
      throw new BadRequestException(
        apiError("INVALID_IMAGE", "Take a photo of the receipt: a JPEG, PNG or WebP image."),
      );
    });
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    const key = `${PREFIX}${businessId}/${membershipId}-${hash}.webp`;
    await this.store.put(key, bytes);
    return key;
  }

  /** Whether `key` is a photo this person took for this business, and is stored. */
  async isTheirs(businessId: string, membershipId: string, key: string): Promise<boolean> {
    if (!MADE_HERE.test(key) || !key.startsWith(`${PREFIX}${businessId}/${membershipId}-`)) {
      return false;
    }
    return (await this.store.get(key)) !== null;
  }

  read(key: string): Promise<Uint8Array | null> {
    return MADE_HERE.test(key) ? this.store.get(key) : Promise.resolve(null);
  }

  /**
   * Removes photos no cost names: taken for a cost that was never saved, or a deleted business's, whose
   * costs went with it (ADR-0020). One written in the last day is left. Returns how many went.
   */
  async sweep(now = new Date()): Promise<number> {
    const kept = new Set(
      (
        await this.db.expense.findMany({
          where: { receiptKey: { not: null } },
          select: { receiptKey: true },
        })
      ).map((e) => e.receiptKey),
    );
    const settled = now.getTime() - SWEEP_AFTER_MS;
    const stale = (await this.store.list(PREFIX)).filter(
      (f) => MADE_HERE.test(f.key) && !kept.has(f.key) && f.at.getTime() < settled,
    );
    for (const file of stale) await this.store.remove(file.key);
    return stale.length;
  }
}
