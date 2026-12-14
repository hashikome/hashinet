"use client";

import type { SignInMethods } from "@hashinet/types";
import { useState } from "react";
import { useToast } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/load";
import { useSession } from "@/lib/session";
import { AccountFlow, type FlowKind } from "./account-flow";

const loadMethods = () => api.get<SignInMethods>("/api/me/sign-in");

/**
 * The person's account as auth holds it, and the one change open over the page: each Settings page
 * starts a change with `start`, and draws `dialog` above itself.
 */
export function useAccountFlow() {
  const { me, refresh } = useSession();
  const toast = useToast();
  const methods = useLoad("sign-in-methods", loadMethods, []);
  const [open, setOpen] = useState<{
    kind: FlowKind;
    passkey: { id: string; name: string } | null;
  } | null>(null);
  const fresh =
    me.protection.changesUntil !== null && new Date(me.protection.changesUntil) > new Date();
  const dialog = open ? (
    <AccountFlow
      kind={open.kind}
      passkey={open.passkey}
      email={me.email}
      fresh={fresh}
      onClose={() => setOpen(null)}
      onDone={async (said) => {
        setOpen(null);
        const [next] = await Promise.all([loadMethods(), refresh()]);
        methods.set(next);
        toast(said);
      }}
    />
  ) : null;
  return {
    methods: methods.data,
    dialog,
    start: (kind: FlowKind, passkey: { id: string; name: string } | null = null) =>
      setOpen({ kind, passkey }),
  };
}
