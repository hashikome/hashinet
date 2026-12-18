"use client";

import { useState } from "react";
import { useToast } from "@/components/ui/ui";
import { ApiRequestError, messageOf } from "./api";

/** A field the form checks when its button is pressed: the input's id, and what to say when it's wrong, or null. */
export type FieldCheck = [id: string, wrong: string | null];

/**
 * A form's send: busy while it runs, the API's per-field messages kept for the fields, and any
 * other failure as a toast. `run` resolves true when the call went through.
 *
 * A form's button never greys to block it (workspace design-taste.md, 17 December 2026): `check`
 * runs when it's pressed, puts a message under every field that's missing or wrong at once
 * (`missing`, by input id) and focuses the first; `clear` drops one field's message as it's edited.
 * Only what the screen already shows is checked here (a field empty, a number short, an amount over
 * what the form says is owed); what's allowed is the API's to say, and its message shows the same way.
 */
export function useSubmit() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<Record<string, string>>({});
  const check = (fields: FieldCheck[]): boolean => {
    const failing = fields.flatMap(([id, wrong]) => (wrong === null ? [] : [[id, wrong] as const]));
    setMissing(Object.fromEntries(failing));
    const first = failing[0];
    if (first) requestAnimationFrame(() => document.getElementById(first[0])?.focus());
    return failing.length === 0;
  };
  const clear = (id: string) => {
    if (!(id in missing)) return;
    const { [id]: _gone, ...rest } = missing;
    setMissing(rest);
  };
  const run = async (send: () => Promise<unknown>, done: string | null): Promise<boolean> => {
    setBusy(true);
    setErrors({});
    setMissing({});
    try {
      await send();
      if (done) toast(done);
      return true;
    } catch (e) {
      // Confirm it's you is the caller's to ask, on top of its dialog (`useStepUp`), then it runs again.
      if (e instanceof ApiRequestError && e.code === "CONFIRM_REQUIRED") throw e;
      if (e instanceof ApiRequestError && e.details) setErrors(e.details);
      else toast(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, errors, setErrors, missing, check, clear, run };
}
