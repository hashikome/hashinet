"use client";

import type { LeavingState } from "@hashinet/types";
import { useEffect, useState } from "react";
import { AuthFrame } from "@/components/people/auth-frame";
import { ApiRequestError, api } from "@/lib/api";
import { longDate } from "@/lib/dates";
import { refusalOf } from "@/lib/sign-in";

const DAY_MS = 86_400_000;

/**
 * The one page someone leaving HashiNet reaches when they sign in again (ADR-0020, 1; prototype
 * `leavingPage`, as Ntumie's): the day they're deleted and how far off it is, Cancel deletion, then
 * Sign out. It sits outside the workspace, whose session reads refuse a leaving person.
 */
export function Leaving() {
  const [state, setState] = useState<LeavingState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<LeavingState>("/api/me/leaving")
      .then((s) => {
        // Someone not leaving has nothing to do here.
        if (s.state !== "leaving") window.location.replace("/");
        else setState(s);
      })
      .catch((e: unknown) => {
        if (e instanceof ApiRequestError && e.status === 401) window.location.replace("/sign-in");
        else setError(refusalOf(e));
      });
  }, []);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(refusalOf(e));
      setBusy(false);
    }
  };

  const on = state?.deletesAt ?? null;
  const days = on ? Math.max(1, Math.ceil((new Date(on).getTime() - Date.now()) / DAY_MS)) : 0;
  return (
    <AuthFrame>
      <h1>Your account is scheduled for deletion</h1>
      {on ? (
        <p className="lead">
          <b>
            Deleted on {longDate(on)}, in {days} {days === 1 ? "day" : "days"}.
          </b>{" "}
          Then your account and your details go. What you recorded stays in{" "}
          {state?.books.length ? state.books.map((b) => `${b}'s`).join(" and ") : "the"} books,
          under your name.
        </p>
      ) : null}
      {error ? (
        <p className="danger" role="alert">
          {error}
        </p>
      ) : null}
      <button
        className="btn primary big"
        type="button"
        disabled={busy || state === null}
        onClick={() =>
          act(async () => {
            await api.post("/api/me/leaving/cancel");
            window.location.assign("/");
          })
        }
      >
        Cancel deletion
      </button>
      <button
        className="btn secondary big"
        type="button"
        disabled={busy}
        onClick={() =>
          act(async () => {
            await api.post("/api/auth/sign-out");
            window.location.assign("/sign-in");
          })
        }
      >
        Sign out
      </button>
    </AuthFrame>
  );
}
