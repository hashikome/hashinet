import type { PrismaService } from "../../core/database/prisma.service.js";
import type { Prisma } from "../../generated/prisma/client.js";

type Db = PrismaService | Prisma.TransactionClient;

/** One person's cash, worked out from the records: nothing stores it. */
export interface Held {
  /** What they hold: what they took in, and were handed and counted, less what left them. */
  heldTsh: number;
  /** Handed over and not counted yet. */
  handedOutTsh: number;
  /** Costs from their cash waiting for approval. */
  waitingCostsTsh: number;
}

/** What a person may hand over or pay from now. */
export const freeOf = (h: Held) => h.heldTsh - h.handedOutTsh - h.waitingCostsTsh;

/**
 * The cash each member of a business holds, across days (business-money.md §3, business-books.md):
 * the cash sales they recorded and the handovers they received, as counted (by whoever counted one in
 * its receiver's place, who holds it since), less their cash refunds,
 * the handovers they gave, as counted, and the costs paid from their cash once approved. What a count
 * found short stays with the giver. Sales are `Decimal` with no cents, so they are read as whole
 * shillings here, once. Only members with something to show are returned.
 */
export async function cashHeld(db: Db, businessId: string): Promise<Map<string, Held>> {
  const rows = await db.$queryRaw<
    { id: string; held: number; handed_out: number; waiting: number }[]
  >`
    WITH sales AS (
      SELECT p.recorded_by_id AS id, p.amount_tsh::int AS amount FROM payments p
      JOIN memberships m ON m.id = p.recorded_by_id
      WHERE m.business_id = ${businessId}::uuid AND p.status = 'paid'
        AND p.provider IN ('cash', 'manual')
      UNION ALL
      SELECT r.refunded_by_id, -r.amount_tsh::int FROM refunds r
      JOIN memberships m ON m.id = r.refunded_by_id
      WHERE m.business_id = ${businessId}::uuid AND r.method = 'cash'
      UNION ALL
      SELECT COALESCE(h.counted_by_id, h.to_id), h.got_tsh FROM cash_handovers h
      WHERE h.business_id = ${businessId}::uuid AND h.to_id IS NOT NULL AND h.got_tsh IS NOT NULL
      UNION ALL
      SELECT h.from_id, -h.got_tsh FROM cash_handovers h
      WHERE h.business_id = ${businessId}::uuid AND h.got_tsh IS NOT NULL
      UNION ALL
      SELECT e.held_by_id, -e.amount_tsh FROM expenses e
      WHERE e.business_id = ${businessId}::uuid AND e.paid = 'cash' AND e.approved_at IS NOT NULL
        AND e.voided_at IS NULL AND NOT EXISTS (SELECT 1 FROM expenses c WHERE c.corrects_id = e.id)
    ),
    out AS (
      SELECT h.from_id AS id, SUM(h.amount_tsh)::int AS amount FROM cash_handovers h
      WHERE h.business_id = ${businessId}::uuid AND h.got_tsh IS NULL
      GROUP BY h.from_id
    ),
    waiting AS (
      SELECT e.held_by_id AS id, SUM(e.amount_tsh)::int AS amount FROM expenses e
      WHERE e.business_id = ${businessId}::uuid AND e.paid = 'cash' AND e.approved_at IS NULL
        AND e.voided_at IS NULL AND NOT EXISTS (SELECT 1 FROM expenses c WHERE c.corrects_id = e.id)
      GROUP BY e.held_by_id
    ),
    held AS (SELECT id, SUM(amount)::int AS amount FROM sales GROUP BY id)
    SELECT m.id, COALESCE(held.amount, 0) AS held, COALESCE(out.amount, 0) AS handed_out,
           COALESCE(waiting.amount, 0) AS waiting
    FROM memberships m
    LEFT JOIN held ON held.id = m.id
    LEFT JOIN out ON out.id = m.id
    LEFT JOIN waiting ON waiting.id = m.id
    WHERE m.business_id = ${businessId}::uuid
      AND (held.amount <> 0 OR out.amount IS NOT NULL OR waiting.amount IS NOT NULL)`;
  return new Map(
    rows.map((r) => [
      r.id,
      { heldTsh: r.held, handedOutTsh: r.handed_out, waitingCostsTsh: r.waiting },
    ]),
  );
}

/** One member's cash; nothing held is all zeros. */
export async function heldBy(db: Db, businessId: string, membershipId: string): Promise<Held> {
  return (
    (await cashHeld(db, businessId)).get(membershipId) ?? {
      heldTsh: 0,
      handedOutTsh: 0,
      waitingCostsTsh: 0,
    }
  );
}
