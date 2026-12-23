"use client";

import type {
  CashHolder,
  CostToApprove,
  ExpenseCategory,
  HandoverTarget,
  HandoverToCount,
  ReceiptUpload,
} from "@hashinet/types";
import { CATEGORY_NAME } from "@hashinet/types";
import { useRef, useState } from "react";
import { api, messageOf } from "@/lib/api";
import { tsh } from "@/lib/money";
import { shrinkPhoto } from "@/lib/photo";
import { useSubmit } from "@/lib/submit";
import { useVenues } from "@/lib/venues";
import { firstName } from "@/lib/words";
import { Dialog, DialogClose } from "../ui/dialog";
import { Button, Field, useToast } from "../ui/ui";

/** Whole shillings as typed: "6,000" or "6000"; `zero` allows 0 (a count can find nothing). */
const shillings = (typed: string, zero = false): number | null => {
  const s = typed.replace(/[\s,]/g, "");
  return /^\d+$/.test(s) && (zero || Number(s) > 0) ? Number(s) : null;
};
const said = (what: string, word: string | undefined) => (word ? `${what} ${word}.` : undefined);

/** Hand over cash (prototype `handoverDialog`): to the owner or a manager, or into an account. */
export function HandOver({
  me,
  targets,
  onClose,
  onDone,
}: {
  me: CashHolder;
  targets: HandoverTarget[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [to, setTo] = useState(targets[0] ? `${targets[0].kind}:${targets[0].id}` : "");
  const [amount, setAmount] = useState(me.freeTsh.toLocaleString("en-GB"));
  const target = targets.find((x) => `${x.kind}:${x.id}` === to) ?? null;
  return (
    <Dialog label="Hand over cash" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Hand over {tsh(me.freeTsh)}</h2>
      <p className="muted">
        The cash you hold. Whoever takes it holds it next; banked cash goes into the business's
        account.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(amount);
          if (
            !check([
              ["ht", target ? null : "Choose who takes it."],
              ["ha", amountTsh === null ? "Enter how much you hand over." : null],
              [
                "ha",
                amountTsh !== null && amountTsh > me.freeTsh
                  ? `You hold ${tsh(me.freeTsh)}: hand over that or less.`
                  : null,
              ],
            ]) ||
            target === null ||
            amountTsh === null
          )
            return;
          const person = target.kind === "person";
          const sent = await run(
            () =>
              api.post("/api/cash/handovers", {
                toId: person ? target.id : null,
                accountId: person ? null : target.id,
                amountTsh,
              }),
            person
              ? `${tsh(amountTsh)} handed to ${target.name}. It's yours until ${firstName(target.name)} counts it and confirms.`
              : `${tsh(amountTsh)} paid into ${target.name}.`,
          );
          if (sent) onDone();
        }}
      >
        <Field
          label="To"
          id="ht"
          error={missing.ht ?? said("Who", errors.toId ?? errors.accountId)}
        >
          <select
            id="ht"
            className="input"
            value={to}
            onChange={(e) => {
              clear("ht");
              setTo(e.target.value);
            }}
          >
            {targets.map((x) => (
              <option key={x.id} value={`${x.kind}:${x.id}`}>
                {x.kind === "account" ? `Into ${x.name}` : x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Amount (TSh)"
          id="ha"
          error={missing.ha ?? said("The amount", errors.amountTsh)}
        >
          <input
            id="ha"
            className="input num"
            inputMode="numeric"
            value={amount}
            onChange={(e) => {
              clear("ha");
              setAmount(e.target.value);
            }}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Hand over
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Count it (prototype `countDialog`): what arrived moves to the receiver; a short stays the giver's. */
export function CountCash({
  handover,
  forName = null,
  onClose,
  onDone,
}: {
  handover: HandoverToCount;
  /** Counted in this person's place, by a manager who holds it since. */
  forName?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [got, setGot] = useState("");
  return (
    <Dialog label="Count the cash" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>
        {handover.from} handed {forName === null ? "you" : firstName(forName)}{" "}
        {tsh(handover.amountTsh)}
      </h2>
      <p className="muted">
        {forName === null
          ? "Count it, then enter what you counted."
          : `Count it in ${firstName(forName)}'s place, then enter what you counted: you hold it once it's counted.`}{" "}
        If it is less, the shortfall goes to the owner to look into.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const gotTsh = shillings(got, true);
          if (
            !check([
              ["hc", gotTsh === null ? "Enter the amount you counted." : null],
              [
                "hc",
                gotTsh !== null && gotTsh > handover.amountTsh
                  ? `${firstName(handover.from)} handed over ${tsh(handover.amountTsh)}: count again.`
                  : null,
              ],
            ]) ||
            gotTsh === null
          )
            return;
          const short = handover.amountTsh - gotTsh;
          const sent = await run(
            () =>
              api.post(
                `/api/cash/handovers/${handover.id}/${forName === null ? "count" : "count-for"}`,
                { gotTsh },
              ),
            short > 0
              ? `${tsh(gotTsh)} received, ${tsh(short)} short; the owner looks into the difference.`
              : `${tsh(gotTsh)} received. It's yours now.`,
          );
          if (sent) onDone();
        }}
      >
        <Field
          label="You counted (TSh)"
          id="hc"
          error={missing.hc ?? said("The count", errors.gotTsh)}
        >
          <input
            id="hc"
            className="input num"
            inputMode="numeric"
            placeholder="What you counted"
            value={got}
            onChange={(e) => {
              clear("hc");
              setGot(e.target.value);
            }}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Confirm
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Decline a cost waiting for approval (prototype `declineDialog`): with why, which its payer sees; it
 * stays out of the books and their cash is free again.
 */
export function DeclineCost({
  cost,
  onClose,
  onDone,
}: {
  cost: CostToApprove;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [reason, setReason] = useState("");
  return (
    <Dialog label="Decline" onClose={onClose} alert>
      <DialogClose onClose={onClose} />
      <h2>Decline {cost.what}</h2>
      <p className="muted">
        {cost.from} asked to pay {tsh(cost.amountTsh)} from their cash. It stays out of the books,
        the cash is theirs to hand over again, and they see why.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!check([["dw", reason.trim() ? null : "Say why."]])) return;
          const sent = await run(
            () => api.post(`/api/cash/costs/${cost.id}/decline`, { reason }),
            `Declined: ${firstName(cost.from)} sees why.`,
          );
          if (sent) onDone();
        }}
      >
        <Field label="Why" id="dw" error={missing.dw ?? said("The reason", errors.reason)}>
          <input
            id="dw"
            className="input"
            value={reason}
            onChange={(e) => {
              clear("dw");
              setReason(e.target.value);
            }}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="danger" type="submit" busy={busy}>
            Decline
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const CASH_CATEGORIES: ExpenseCategory[] = ["transport", "utilities", "general"];

/**
 * Pay a cost from your cash (prototype `pettyDialog`): with a photo of the receipt; above the business's
 * limit, a manager approves it first.
 */
export function PayCost({
  me,
  limitTsh,
  onClose,
  onDone,
}: {
  me: CashHolder;
  limitTsh: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const { all, filter } = useVenues();
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const file = useRef<HTMLInputElement>(null);
  const [taking, setTaking] = useState(false);
  // Why the photo didn't upload, kept under the button until another is taken.
  const [photoFailed, setPhotoFailed] = useState<string | null>(null);
  const [d, setD] = useState({
    what: "",
    category: "" as ExpenseCategory | "",
    amount: "",
    venueId: filter !== "all" ? filter : (all[0]?.id ?? ""),
    receiptKey: "",
  });
  const set = (key: keyof typeof d, id: string) => (value: string) => {
    clear(id);
    setD((was) => ({ ...was, [key]: value }));
  };
  return (
    <Dialog label="Pay a cost from your cash" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Pay a cost from your cash</h2>
      <p className="muted">
        You hold {tsh(me.freeTsh)}. Up to {tsh(limitTsh)} you pay at once; above it, a manager
        approves first.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(d.amount);
          if (
            !check([
              ["pw", d.what.trim() ? null : "Say what it was for."],
              ["pc", d.category ? null : "Choose a category."],
              [
                "pa",
                amountTsh === null ? "Enter the amount in whole shillings, like 6,000." : null,
              ],
              [
                "pa",
                amountTsh !== null && amountTsh > me.freeTsh
                  ? `You hold ${tsh(me.freeTsh)}: pay it some other way.`
                  : null,
              ],
              ["pr", d.receiptKey ? null : "Add a photo of the receipt."],
            ]) ||
            amountTsh === null
          )
            return;
          let waiting = false;
          const sent = await run(async () => {
            waiting = (
              await api.post<{ waiting: boolean }>("/api/cash/costs", {
                what: d.what,
                category: d.category,
                venueId: d.venueId,
                amountTsh,
                receiptKey: d.receiptKey,
              })
            ).waiting;
          }, null);
          if (!sent) return;
          toast(
            waiting
              ? `Over ${tsh(limitTsh)}: a manager approves it before you pay.`
              : `${tsh(amountTsh)} paid from your cash.`,
          );
          onDone();
        }}
      >
        <Field label="What" id="pw" error={missing.pw ?? said("It", errors.what)}>
          <input
            id="pw"
            className="input"
            placeholder="Receipt printer paper"
            value={d.what}
            onChange={(e) => set("what", "pw")(e.target.value)}
          />
        </Field>
        <Field label="Category" id="pc" error={missing.pc ?? said("The category", errors.category)}>
          <select
            id="pc"
            className="input"
            value={d.category}
            onChange={(e) => set("category", "pc")(e.target.value)}
          >
            <option value="" disabled>
              Choose a category
            </option>
            {CASH_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_NAME[c]}
              </option>
            ))}
          </select>
        </Field>
        {filter === "all" && all.length > 1 ? (
          <Field label="At" id="pv" error={said("The venue", errors.venueId)}>
            <select
              id="pv"
              className="input"
              value={d.venueId}
              onChange={(e) => set("venueId", "pv")(e.target.value)}
            >
              {all.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field
          label="Amount (TSh)"
          id="pa"
          error={missing.pa ?? said("The amount", errors.amountTsh)}
        >
          <input
            id="pa"
            className="input num"
            inputMode="numeric"
            value={d.amount}
            onChange={(e) => set("amount", "pa")(e.target.value)}
          />
        </Field>
        <div className="field">
          <span className="lbl">Receipt</span>
          <input
            ref={file}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            hidden
            onChange={async (e) => {
              const chosen = e.target.files?.[0];
              e.target.value = "";
              if (!chosen) return;
              setTaking(true);
              clear("pr");
              setPhotoFailed(null);
              try {
                const { receiptKey } = await api.upload<ReceiptUpload>(
                  "/api/cash/receipts",
                  await shrinkPhoto(chosen),
                  "POST",
                );
                setD((was) => ({ ...was, receiptKey }));
              } catch (failed) {
                setPhotoFailed(messageOf(failed));
              }
              setTaking(false);
            }}
          />
          <Button
            id="pr"
            {...(d.receiptKey ? { icon: "check" as const } : {})}
            busy={taking}
            onClick={() => file.current?.click()}
          >
            {d.receiptKey ? "Photo added" : "Take a photo of the receipt"}
          </Button>
          {missing.pr ? (
            <div className="hint danger">{missing.pr}</div>
          ) : photoFailed ? (
            <div className="hint danger">{photoFailed}</div>
          ) : errors.receiptKey ? (
            <div className="hint danger">{said("The receipt", errors.receiptKey)}</div>
          ) : null}
        </div>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Pay from my cash
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
