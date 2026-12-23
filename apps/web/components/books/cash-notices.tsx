"use client";

import type { CashNotice } from "@hashinet/types";
import { useState } from "react";
import { api, messageOf } from "@/lib/api";
import { tsh } from "@/lib/money";
import { firstName } from "@/lib/words";
import { Attention, Button, useToast } from "../ui/ui";

/**
 * What came back to the reader (prototype `cashNotices`): a cost declined, with its reason, or a handover
 * returned because whoever it went to left before counting it. Shown where their cash is (Cash, and an
 * operator's Today), never by email; each stays until dismissed.
 */
export function CashNotices({
  notices,
  onDismissed,
}: {
  notices: CashNotice[];
  onDismissed: () => void;
}) {
  const toast = useToast();
  const [dismissing, setDismissing] = useState("");
  const dismiss = async (n: CashNotice) => {
    setDismissing(n.id);
    try {
      await api.post(`/api/cash/notices/${n.kind}/${n.id}/dismiss`);
      onDismissed();
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setDismissing("");
    }
  };
  return notices.map((n) => (
    <Attention
      key={n.id}
      title={
        n.kind === "declined"
          ? `${n.who === null ? "Your" : `${firstName(n.who)} declined your`} ${tsh(n.amountTsh)} cost${n.who === null ? " was declined" : ""}`
          : `${tsh(n.amountTsh)} came back to you`
      }
      action={
        <Button busy={dismissing === n.id} onClick={() => void dismiss(n)}>
          Dismiss
        </Button>
      }
    >
      {n.kind === "declined"
        ? `${n.what}: ${n.reason}. It isn't in the books, and the ${tsh(n.amountTsh)} is yours to hand over again.`
        : `${n.who ?? "Whoever you handed it to"} left before counting it. It's yours to hand over again.`}
    </Attention>
  ));
}
