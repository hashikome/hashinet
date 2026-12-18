"use client";

import type { BusinessDetail } from "@hashinet/types";
import { useState } from "react";
import { useStepUp } from "@/components/people/confirm-its-you";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Attention, Button, Field, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { longDate } from "@/lib/dates";
import { ROLE_NAME } from "@/lib/nav";
import { useSession } from "@/lib/session";

/**
 * Archive and Hand over, on a business's profile (ADR-0020, 4 and 5; prototype `business`): only HashiNet's
 * admin, and Hand over only while it is suspended. What the reader may do comes from the API.
 */
export function BusinessActions({
  b,
  onChanged,
}: {
  b: BusinessDetail;
  onChanged: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState<"archive" | "hand" | null>(null);
  if (!b.lifecycle.mayArchive && !b.lifecycle.mayHandOver) return null;
  return (
    <div className="profile-actions">
      {b.lifecycle.mayHandOver ? (
        <Button onClick={() => setOpen("hand")}>Hand to another member</Button>
      ) : null}
      {b.lifecycle.mayArchive ? (
        <Button kind="danger" onClick={() => setOpen("archive")}>
          Archive
        </Button>
      ) : null}
      {open === "archive" ? (
        <Archive b={b} onClose={() => setOpen(null)} onChanged={onChanged} />
      ) : null}
      {open === "hand" ? (
        <HandOver b={b} onClose={() => setOpen(null)} onChanged={onChanged} />
      ) : null}
    </div>
  );
}

/** A closed business: who closed it, when, its deletion day, and Restore for the admin. */
export function ClosedNotice({
  b,
  onChanged,
}: {
  b: BusinessDetail;
  onChanged: () => Promise<unknown>;
}) {
  const toast = useToast();
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const closed = b.closed;
  if (closed === null) return null;
  const restore = async () => {
    if (b.lifecycle.restoreRefused) return setRefused(true);
    setBusy(true);
    try {
      await api.post(`/api/businesses/${b.id}/restore`, {});
      await onChanged();
      toast(`${b.name} is restored, as it was.`);
    } catch (e) {
      toast(messageOf(e));
    }
    setBusy(false);
  };
  return (
    <>
      <Attention
        title={`Closed on ${longDate(closed.since)} by ${closed.by}`}
        bad
        action={
          b.lifecycle.mayRestore ? (
            <Button kind="primary" busy={busy} onClick={restore}>
              Restore
            </Button>
          ) : null
        }
      >
        Its hotspots are off and its team has no access.
        {closed.reason ? ` Why: ${closed.reason}.` : ""} On {longDate(closed.deletesAt)} it is
        deleted with its records; HashiNet&apos;s invoices and payments for it are kept as issued.
      </Attention>
      {refused ? (
        <Dialog label={`Restore ${b.name}`} onClose={() => setRefused(false)}>
          <DialogClose onClose={() => setRefused(false)} />
          <h2>Restore {b.name}</h2>
          <p className="muted">{b.lifecycle.restoreRefused}</p>
          <div className="dialog-actions">
            <Button kind="primary" onClick={() => setRefused(false)}>
              Close
            </Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function Archive({
  b,
  onClose,
  onChanged,
}: {
  b: BusinessDetail;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const toast = useToast();
  const { me } = useSession();
  const { guard, overlay } = useStepUp();
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [errors, setErrors] = useState<{ reason: string; name: string }>({ reason: "", name: "" });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const missing = {
      reason: reason.trim() ? "" : "Say why: it's kept in the audit log.",
      name: typed.trim() ? "" : `Type ${b.name} to confirm.`,
    };
    setErrors(missing);
    if (missing.reason || missing.name) return;
    setBusy(true);
    await guard(
      async () => {
        await api.post(`/api/businesses/${b.id}/archive`, { name: typed, reason: reason.trim() });
        onClose();
        await onChanged();
        toast(
          `${b.name} archived. Restore it from its page until ${longDate(me.businessDeletesIfNow)}.`,
        );
      },
      (e) => setErrors({ reason: "", name: messageOf(e) }),
    );
    setBusy(false);
  };
  return (
    <>
      <Dialog label={`Archive ${b.name}`} onClose={onClose}>
        <h2>Archive {b.name}</h2>
        <form
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="muted">
            It reads as closed and its hotspots let nobody in. You can restore it until{" "}
            {longDate(me.businessDeletesIfNow)}; then it&apos;s deleted with its records.
            HashiNet&apos;s invoices and payments for it are kept as issued.
          </p>
          <Field id="xr" label="Reason" hint="Kept in the audit log" error={errors.reason}>
            <input
              id="xr"
              className="input"
              autoComplete="off"
              placeholder="Contract ended"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <Field id="xn" label="Type the business's name to confirm" error={errors.name}>
            <input
              id="xn"
              className="input"
              autoComplete="off"
              placeholder={b.name}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </Field>
          <div className="dialog-actions">
            <Button kind="danger" type="submit" busy={busy}>
              Archive business
            </Button>
            <Button data-cancel onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      </Dialog>
      {overlay}
    </>
  );
}

/** A suspended business to another of its members: they become its owner, its owners business managers. */
function HandOver({
  b,
  onClose,
  onChanged,
}: {
  b: BusinessDetail;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const toast = useToast();
  const { guard, overlay } = useStepUp();
  const pool = b.lifecycle.handOverTo;
  const [to, setTo] = useState(pool[0]?.membershipId ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const owner = b.owner?.name ?? "Its owner";
  return (
    <>
      <Dialog label={`Hand ${b.name} to another member`} onClose={onClose}>
        <h2>Hand {b.name} to another member</h2>
        {pool.length ? (
          <form
            className="form"
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              const name = pool.find((m) => m.membershipId === to)?.name ?? "";
              setBusy(true);
              setError("");
              await guard(
                async () => {
                  await api.post(`/api/businesses/${b.id}/hand-over`, { membershipId: to });
                  onClose();
                  await onChanged();
                  toast(`${name} owns ${b.name} now. Change its service access when it's ready.`);
                },
                (err) => setError(messageOf(err)),
              );
              setBusy(false);
            }}
          >
            <p className="muted">
              They become its owner; {owner} becomes a business manager. It stays suspended until
              you change its service access.
            </p>
            <Field id="bh" label="New owner" error={error}>
              <select id="bh" className="input" value={to} onChange={(e) => setTo(e.target.value)}>
                {pool.map((m) => (
                  <option key={m.membershipId} value={m.membershipId}>
                    {m.name} · {ROLE_NAME[m.role]}
                  </option>
                ))}
              </select>
            </Field>
            <div className="dialog-actions">
              <Button kind="primary" type="submit" busy={busy}>
                Hand it over
              </Button>
              <Button data-cancel onClick={onClose}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <>
            <p className="muted">{b.name} has nobody else to hand it to. Archive it instead.</p>
            <div className="dialog-actions">
              <Button kind="primary" onClick={onClose}>
                Close
              </Button>
            </div>
          </>
        )}
      </Dialog>
      {overlay}
    </>
  );
}
