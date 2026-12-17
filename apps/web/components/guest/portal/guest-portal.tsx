"use client";

import {
  CODE_LENGTH,
  type GuestContext,
  type GuestPaymentStarted,
  type GuestPaymentStatus,
  groupedCode,
  type RedeemResult,
} from "@hashinet/types";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { ApiRequestError, errorFrom } from "@/lib/api";
import { clock, weekday } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { tsh } from "@/lib/money";
import { portalVars } from "@/lib/portal-colours";
import { CopyCode, Frame, KeepCode, PinEntry, Plan, Say, Shown } from "./portal-parts";
import { PREVIEW_PURCHASE, type Preview, previewState, SAMPLE_CODE } from "./portal-preview";

/** Proof this tab paid: kept here so a reload still finds the code, and nowhere else. */
const PAYMENT_KEY = "hashinet.payment";
const POLL_MS = 3_000;

const store = {
  get(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null): void {
    try {
      if (value === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, value);
    } catch {
      // Storage is refused in some browsers: the guest types the code, and a reload loses the screen.
    }
  },
};

interface FromRouter {
  router: string;
  mac: string;
  ip: string;
  linkOrig: string;
}

/** What the router's redirect says, after `#`, which the page never sends to a server. */
function fromRouter(): FromRouter | null {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const router = fragment.get("router");
  if (!router) return null;
  return {
    router,
    mac: fragment.get("mac") ?? "",
    ip: fragment.get("ip") ?? "",
    linkOrig: fragment.get("link-orig") ?? "",
  };
}

/** "0754 210 388", as a guest dials it, from "+255754210388". */
const dialed = (phone: string) =>
  `0${phone.replace(/^\+255/, "")}`.replace(/^(\d{4})(\d{3})(\d+)$/, "$1 $2 $3");

/**
 * Same-origin, as the router lets a guest reach only the portal's own address. A refusal is the
 * API's error: `code` says what happened, `message` is written for the guest.
 */
async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // A proxy in the way can answer with a page, not the API's JSON.
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok || data === null) throw errorFrom(response.status, data);
  return data as T;
}

/** "Friday 18:04": when a voucher ends, in Dar es Salaam time. */
const until = (iso: string) => `${weekday(iso)} ${clock(iso)}`;
/** "15 minutes" until `iso`, at least one. */
const minutesUntil = (iso: string) =>
  formatDuration(Math.max(1, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000)));
/** "23h 59m" left until `iso`. */
function left(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return days ? `${days}d ${hours}h` : `${hours}h ${minutes % 60}m`;
}

export type Stage =
  | { kind: "loading" }
  | { kind: "not-on-wifi" }
  | { kind: "unavailable"; message: string }
  | { kind: "voucher" }
  | { kind: "signing" }
  | { kind: "sign-failed" }
  | { kind: "run-out"; message: string }
  /** Online on another device: its switch PIN moves it here (ADR-0015, 4). */
  | { kind: "in-use"; error: string | null }
  | { kind: "pin-wait"; until: string }
  | { kind: "pin-locked" }
  /** `pin`: the switch PIN, made at this first sign-in and shown this once. */
  | { kind: "online"; expiresAt: string | null; givenBackMinutes: number; pin: string | null }
  | { kind: "terms"; back: "voucher" | "buy" }
  | { kind: "buy" };

/**
 * The guest portal (prototype portal.js): a voucher page, signing in and online, in the venue's
 * colours. Every guest sees the plans: bought here with mobile money where the venue sells online,
 * otherwise in person, where the page says and with a number to call. It never shows a number to
 * pay ahead: a sale is recorded as it happens (ADR-0017). Nothing says online until the router
 * confirms it.
 */
export function GuestPortal({ preview = null }: { preview?: Preview | null }) {
  const start = preview ? previewState(preview.page) : null;
  const [stage, setStage] = useState<Stage>(start?.stage ?? { kind: "loading" });
  const [loaded, setLoaded] = useState<GuestContext | null>(null);
  const [request, setRequest] = useState<FromRouter | null>(
    preview ? { router: "preview", mac: "", ip: "", linkOrig: "" } : null,
  );
  // The preview shows a code on every page past the empty voucher page, as a guest's would.
  const [digits, setDigits] = useState(
    start && (start.error || start.stage.kind !== "voucher") ? SAMPLE_CODE : "",
  );
  const [error, setError] = useState<string | null>(start?.error ?? null);
  // A press before a field is complete says so under that field only, so it never follows the guest to
  // another page; typing in the field clears it.
  const [short, setShort] = useState<{ field: "gcode" | "gmobile"; say: string } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page starts without the last one's message
  useEffect(() => setShort(null), [stage.kind]);
  const shortAt = (field: "gcode" | "gmobile", say: string) => {
    setShort({ field, say });
    document.getElementById(field)?.focus();
  };
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [phone, setPhone] = useState(preview ? "0712 345 678" : "");
  const [payment, setPayment] = useState<GuestPaymentStarted | null>(start?.payment ?? null);
  const [paid, setPaid] = useState<GuestPaymentStatus | null>(start?.paid ?? null);
  // One answer carries the switch PIN: it stays on screen after the next.
  const [paidPin, setPaidPin] = useState<string | null>(null);
  // The preview's context follows the editor's form as it changes.
  const context = preview?.context ?? loaded;

  useEffect(() => {
    if (preview) return;
    const held = store.get(PAYMENT_KEY);
    if (held) setPayment(JSON.parse(held) as GuestPaymentStarted);
  }, [preview]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page opens
  useEffect(() => {
    if (preview) return;
    // Opened anywhere but through the router, it has no device to sign in: join the WiFi first.
    const from = fromRouter();
    if (from === null) {
      setStage({ kind: "not-on-wifi" });
      return;
    }
    setRequest(from);
    post<GuestContext>("/api/guest/context", { router: from.router, mac: from.mac, ip: from.ip })
      .then((found) => {
        setLoaded(found);
        setStage({ kind: found.settings.opensOn });
      })
      .catch((err: unknown) =>
        setStage({
          kind: "unavailable",
          message: err instanceof Error ? err.message : "This page could not load.",
        }),
      );
  }, []);

  const redeem = useCallback(
    async (code: string, pin: string | null = null) => {
      if (!request) return;
      if (preview) {
        setStage({ kind: "signing" });
        return;
      }
      setDigits(code);
      setBusy(true);
      setError(null);
      setStage({ kind: "signing" });
      try {
        const { dst, expiresAt, givenBackMinutes, switchPin } = await post<RedeemResult>(
          "/api/guest/redeem",
          { ...request, code, pin },
        );
        setStage({ kind: "online", expiresAt, givenBackMinutes, pin: switchPin });
        // Not while the PIN is on the page: it is shown this once, and leaving loses it.
        if (dst !== null && switchPin === null) {
          window.setTimeout(() => window.location.replace(dst), 1800);
        }
      } catch (err) {
        const refused = err instanceof ApiRequestError ? err : errorFrom(0, null);
        if (refused.code === "ROUTER_NOT_CONFIRMED") setStage({ kind: "sign-failed" });
        else if (refused.code === "PIN_REQUIRED") setStage({ kind: "in-use", error: null });
        else if (refused.code === "PIN_WRONG") {
          setStage({ kind: "in-use", error: refused.message });
        } else if (refused.code === "PIN_WAIT") {
          setStage({ kind: "pin-wait", until: refused.details?.until ?? new Date().toISOString() });
        } else if (refused.code === "PIN_LOCKED") setStage({ kind: "pin-locked" });
        else if (["VOUCHER_USED", "VOUCHER_EXPIRED", "VOUCHER_REVOKED"].includes(refused.code)) {
          setStage({ kind: "run-out", message: refused.message });
        } else {
          setError(
            refused.code === "INVALID_VOUCHER"
              ? "That code isn't right. Check it against your voucher."
              : refused.message,
          );
          setStage({ kind: "voucher" });
        }
      } finally {
        setBusy(false);
      }
    },
    [request, preview],
  );

  // A paid purchase is polled until its device is online.
  const done = paid?.state === "failed" || (paid?.state === "paid" && paid.online);
  useEffect(() => {
    if (payment === null || done || preview) return;
    const ask = () =>
      post<GuestPaymentStatus>("/api/guest/payments/status", payment)
        .then((status) => {
          setPaid(status);
          if (status.switchPin !== null) setPaidPin(status.switchPin);
          if (status.ended) {
            store.set(PAYMENT_KEY, null);
            setPayment(null);
            setPaid(null);
          }
        })
        .catch(() => {
          // A dropped connection: the next poll asks again.
        });
    void ask();
    const timer = window.setInterval(ask, POLL_MS);
    return () => window.clearInterval(timer);
  }, [payment, done, preview]);

  async function pay(packageId: string) {
    if (!request) return;
    if (preview) {
      setPayment(PREVIEW_PURCHASE);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const started = await post<GuestPaymentStarted>("/api/guest/payments", {
        ...request,
        packageId,
        phone,
      });
      store.set(PAYMENT_KEY, JSON.stringify(started));
      setPaid(null);
      setPayment(started);
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.code === "VALIDATION_FAILED"
          ? "Enter a mobile number, like 0712 345 678."
          : err instanceof Error
            ? err.message
            : "Something went wrong. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const startOver = () => {
    if (!preview) store.set(PAYMENT_KEY, null);
    setPayment(null);
    setPaid(null);
    setError(null);
    setStage({ kind: "buy" });
  };

  // Before the router: the dark sign-in frame, no venue yet.
  if (!context) {
    return (
      <Frame vars={portalVars("#0d1b2a", "#f59e2a")}>
        <Say
          title={
            stage.kind === "unavailable"
              ? "This WiFi can't be reached"
              : stage.kind === "loading"
                ? "One moment"
                : "Join the WiFi"
          }
        >
          {stage.kind === "unavailable"
            ? stage.message
            : stage.kind === "loading"
              ? "Loading your venue's page."
              : "Join the venue's WiFi network, and this page opens by itself."}
        </Say>
      </Frame>
    );
  }

  const s = context.settings;
  const vars = portalVars(s.pageColor, s.buttonColor);
  const sells = context.sellsOnline;
  const welcome = s.welcome;
  const toPlans = () => setStage({ kind: "buy" });
  const terms = (back: "voucher" | "buy") =>
    s.requireTerms ? (
      <p className="g-note">
        By connecting, you accept{" "}
        <button className="g-link" type="button" onClick={() => setStage({ kind: "terms", back })}>
          <u>the venue&apos;s terms</u>.
        </button>
      </p>
    ) : null;
  // `middle`: a screen with no field to type in or list to choose from, its message in the middle
  // of the space below the venue's name; one with a field stays at the top, where the keyboard
  // can't push it about.
  const frame = (body: ReactNode, middle = false) => (
    <Frame vars={vars} venue={context.venueName} logo={s.logoUrl} inPhone={preview !== null}>
      {middle ? (
        <div className="g-mid">
          <div>{body}</div>
        </div>
      ) : (
        body
      )}
    </Frame>
  );

  // With no internet nothing would load: the page says so and takes no code, keeping the voucher.
  if (!context.internet && payment === null) {
    return frame(
      <Say title="This WiFi has no internet right now">
        The venue's internet line is down, so nothing would load. Your voucher keeps the time the
        outage takes: it's given back as soon as the internet returns.
      </Say>,
      true,
    );
  }

  // A purchase under way takes the page until it is online or has failed.
  if (payment !== null) {
    if (paid === null || paid.state === "pending") {
      return frame(
        <>
          <Say title="Approve on your phone">
            We sent a payment request to your phone. Enter your mobile money PIN there to pay.
          </Say>
          <button className="g-btn" type="button" aria-busy="true" disabled>
            Waiting for your approval…
          </button>
          <p className="g-say g-gap">
            Nothing came?{" "}
            <button className="g-link" type="button" onClick={startOver}>
              <u>Start again</u>.
            </button>
          </p>
        </>,
        true,
      );
    }
    if (paid.state === "failed") {
      return frame(
        <>
          <Say title="The payment didn't go through">
            No money left your account. Try again, or choose another package.
          </Say>
          <button className="g-btn" type="button" onClick={startOver}>
            Try again
          </button>
        </>,
        true,
      );
    }
    return frame(
      <>
        <Say title={paid.online ? "You're online" : "Payment received"}>
          {paid.online
            ? paid.expiresAt
              ? `Until ${until(paid.expiresAt)}. Keep this page to see your time.`
              : "Keep this page to see your time."
            : paid.owed
              ? "Your voucher is safe. HashiNet is still reaching the router; this page moves on by itself."
              : "Your voucher code is in. Signing you in now."}
        </Say>
        {paid.code ? <Shown code={paid.code} /> : null}
        {paid.online && paid.expiresAt ? (
          <ul className="g-facts">
            <li>
              <span>Time left</span>
              <b>{left(paid.expiresAt)}</b>
            </li>
          </ul>
        ) : null}
        {paid.code ? <KeepCode code={paid.code} pin={paidPin} /> : null}
        {paid.code && !paid.online ? (
          <button
            className="g-btn alt"
            type="button"
            disabled={busy}
            onClick={() => void redeem(paid.code ?? "")}
          >
            Sign in now
          </button>
        ) : null}
      </>,
      !paid.online,
    );
  }

  switch (stage.kind) {
    case "signing":
      return frame(
        <>
          <Say title="Signing you in">This takes a few seconds.</Say>
          <Shown code={digits} />
          <button className="g-btn" type="button" aria-busy="true" disabled>
            Signing you in…
          </button>
        </>,
        true,
      );
    case "sign-failed":
      return frame(
        <>
          <Say title="We couldn't sign you in">
            Your voucher is safe and its time hasn&apos;t started. Try again, or copy the code to
            use later.
          </Say>
          <Shown code={digits} />
          <button
            className="g-btn"
            type="button"
            disabled={busy}
            onClick={() => void redeem(digits)}
          >
            Try again
          </button>
          <CopyCode code={digits} pin={null} />
        </>,
        true,
      );
    case "run-out":
      return frame(
        <>
          <Say title="This voucher can't be used">
            {stage.message}{" "}
            {context.selling
              ? "Use another voucher, or buy more time."
              : "Vouchers aren't on sale here right now. If you have another, enter it."}
          </Say>
          <button
            className="g-btn"
            type="button"
            onClick={() => {
              setDigits("");
              setStage({ kind: "voucher" });
            }}
          >
            Enter another voucher
          </button>
          {/* A business that can't sell sells nowhere, the portal included (ADR-0014, 2). */}
          {context.selling ? (
            <button className="g-btn alt" type="button" onClick={toPlans}>
              {sells ? "Buy more time" : "See the plans"}
            </button>
          ) : null}
        </>,
        true,
      );
    case "in-use":
      return frame(
        <>
          <Say title="This voucher is in use">
            It&apos;s online on another device. Enter its switch PIN to move it to this phone.
          </Say>
          <PinEntry error={stage.error} busy={busy} onMove={(pin) => void redeem(digits, pin)} />
        </>,
      );
    case "pin-wait":
      return frame(
        <Say title="Too many wrong PINs">
          Try again in {minutesUntil(stage.until)}, at {clock(stage.until)}. Lost your PIN? Show
          your voucher at the counter.
        </Say>,
        true,
      );
    case "pin-locked":
      return frame(
        <Say title="This voucher is locked">
          Too many wrong PINs. Show your voucher at the counter: staff can release it, and its time
          keeps running.
        </Say>,
        true,
      );
    case "online":
      return frame(
        <>
          <Say title="You're online">
            {stage.expiresAt
              ? `Until ${until(stage.expiresAt)}. Keep this page to see your time.`
              : "Enjoy the WiFi."}
          </Say>
          {stage.expiresAt ? (
            <ul className="g-facts">
              <li>
                <span>Time left</span>
                <b>{left(stage.expiresAt)}</b>
              </li>
            </ul>
          ) : null}
          {stage.givenBackMinutes > 0 ? (
            <p className="g-note">
              The WiFi was down for part of your time. We've added{" "}
              {formatDuration(stage.givenBackMinutes)} back to your voucher.
            </p>
          ) : null}
          <Shown code={digits} />
          <KeepCode code={digits} pin={stage.pin} />
        </>,
      );
    case "terms":
      return frame(
        <>
          <Say title="Terms of use">{context.venueName}&apos;s terms for its WiFi.</Say>
          <p className="g-terms">{s.terms}</p>
          <button
            className="g-btn alt"
            type="button"
            onClick={() => setStage({ kind: stage.back })}
          >
            Back
          </button>
        </>,
      );
    case "buy": {
      if (!sells) {
        // Bought in person: the plans to read, where to buy, and the seller's number if given.
        return frame(
          <>
            <Say title={welcome}>Our plans. Buy a voucher in person, then enter its code here.</Say>
            <ul className="g-rows g-list" aria-label="Plans">
              {context.packages.map((p) => (
                <li className="g-row" key={p.id}>
                  <Plan name={p.name} minutes={p.durationMinutes} />
                  <b>{tsh(p.priceTsh)}</b>
                </li>
              ))}
            </ul>
            <h2 className="g-sub">Where to buy</h2>
            <p className="g-say">
              {s.whereToBuy || `Buy a voucher in person at ${context.venueName}.`}
            </p>
            {s.contactPhone ? (
              <a className="g-btn alt" href={`tel:${s.contactPhone}`}>
                Call {dialed(s.contactPhone)}
              </a>
            ) : null}
            <h2 className="g-sub">Have a voucher?</h2>
            <p className="g-say">
              <button
                className="g-link"
                type="button"
                onClick={() => setStage({ kind: "voucher" })}
              >
                <u>Enter its code</u>.
              </button>
            </p>
          </>,
        );
      }
      const payable = context.packages.filter((p) => p.payable);
      const pick = payable.find((p) => p.id === chosen) ?? payable[0];
      const ready = phone.replace(/\D/g, "").length >= 10;
      return frame(
        <>
          <Say title={welcome}>
            {s.buyText || "Choose your time and pay with mobile money. You're online in a moment."}
          </Say>
          <div className="g-rows" role="radiogroup" aria-label="Packages">
            {payable.map((p) => (
              <label className="g-row" key={p.id}>
                <input
                  type="radio"
                  name="gpk"
                  checked={p.id === pick?.id}
                  onChange={() => setChosen(p.id)}
                />
                <Plan name={p.name} minutes={p.durationMinutes} />
                <b>{tsh(p.priceTsh)}</b>
              </label>
            ))}
          </div>
          <label className="g-label" htmlFor="gmobile">
            Mobile number
          </label>
          <input
            className="g-input"
            id="gmobile"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setShort(null);
            }}
            aria-invalid={short?.field === "gmobile" ? true : undefined}
            aria-describedby={short?.field === "gmobile" ? "gmobile-error" : "gmobile-hint"}
          />
          <p className="g-hint" id="gmobile-hint">
            Like 0712 345 678
          </p>
          {short?.field === "gmobile" ? (
            <p className="g-bad" id="gmobile-error" role="alert">
              {short.say}
            </p>
          ) : null}
          {error ? (
            <p className="g-bad" role="alert">
              {error}
            </p>
          ) : null}
          <button
            className="g-btn g-pay"
            type="button"
            // Never greyed to wait for the number: pressed without it, it says what's missing.
            disabled={busy}
            onClick={() => {
              if (!ready) shortAt("gmobile", "Enter your mobile number, like 0712 345 678.");
              else if (pick) void pay(pick.id);
            }}
          >
            Pay {pick ? tsh(pick.priceTsh) : ""}
          </button>
          {terms("buy")}
          <h2 className="g-sub">Have a voucher?</h2>
          <p className="g-say">
            <button className="g-link" type="button" onClick={() => setStage({ kind: "voucher" })}>
              <u>Enter its code</u>.
            </button>
          </p>
        </>,
      );
    }
    default:
      return frame(
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (digits.length === CODE_LENGTH) void redeem(digits);
            else shortAt("gcode", `Enter the whole code: ${CODE_LENGTH} digits.`);
          }}
        >
          <Say title={welcome}>{s.voucherText || "Enter the code on your voucher."}</Say>
          <label className="g-label" htmlFor="gcode">
            Voucher code
          </label>
          <input
            className="g-input"
            id="gcode"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={groupedCode(digits)}
            onChange={(e) => {
              setError(null);
              setShort(null);
              setDigits(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH));
            }}
            aria-invalid={error || short?.field === "gcode" ? true : undefined}
            aria-describedby={error || short?.field === "gcode" ? "gcode-error" : "gcode-hint"}
          />
          {error || short?.field === "gcode" ? (
            <p className="g-bad" id="gcode-error" role="alert">
              {error ?? short?.say}
            </p>
          ) : (
            <p className="g-hint" id="gcode-hint">
              The 12 digits on your voucher
            </p>
          )}
          <button className="g-btn g-join" type="submit" disabled={busy}>
            Connect
          </button>
          {terms("voucher")}
          <h2 className="g-sub">No voucher?</h2>
          {context.selling ? (
            <p className="g-say">
              <button className="g-link" type="button" onClick={toPlans}>
                <u>
                  {sells
                    ? "See the plans and buy here with mobile money"
                    : "See the plans and where to buy"}
                </u>
                .
              </button>
            </p>
          ) : (
            <p className="g-say">Vouchers aren&apos;t on sale here right now.</p>
          )}
        </form>,
      );
  }
}
