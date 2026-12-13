"use client";

import { type FormEvent, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button, Field, useToast } from "@/components/ui/ui";
import { ApiRequestError, api, messageOf } from "@/lib/api";

/** Invite a business (prototype `bizinvite`): from Businesses and the platform's Overview. */
export function InviteBusinessDialog({
  onClose,
  onSent,
}: {
  onClose: () => void;
  onSent: () => Promise<void>;
}) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post("/api/invitations/businesses", { email });
      await onSent();
      onClose();
      toast("Invitation sent");
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.details?.email
          ? `The email ${err.details.email}.`
          : messageOf(err),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog label="Invite a business" onClose={onClose}>
      <h2>Invite a business</h2>
      <p className="muted">
        Its owner opens the invitation, gives their details and the first venue, then creates a
        passkey or a password. Nothing is created until they do.
      </p>
      <form className="form" onSubmit={send} noValidate>
        <Field
          label="Owner's email"
          id="inv-email"
          error={error}
          hint="Bound to this address, for 72 hours. If they already use HashiNet, the business joins their account menu."
        >
          <input
            id="inv-email"
            className="input"
            type="email"
            autoComplete="off"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby="inv-email-error"
          />
        </Field>
        <div className="callout">It starts with the default packages.</div>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Send invitation
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
