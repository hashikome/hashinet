"use client";

import { type InvitationPreview, REGIONS, type Region } from "@hashinet/types";
import { type FormEvent, useState } from "react";
import { AuthFrame } from "@/components/people/auth-frame";
import { ChooseSignIn } from "@/components/people/choose-sign-in";
import { Icon } from "@/components/ui/icons";
import { ApiRequestError, messageOf } from "@/lib/api";
import { focusFirstProblem, NameFields, type Names, namesMissing } from "./names";

const TITLES = ["About you", "Your business", "Your first venue"];

interface Values extends Names {
  phone: string;
  business: string;
  businessRegion: Region | "";
  businessArea: string;
  venue: string;
  venueRegion: Region | "";
  venueArea: string;
  same: boolean;
}

/** Which step holds each field the API may refuse, so a refusal opens that step. */
const STEP_OF: Record<string, number> = {
  givenName: 0,
  familyName: 0,
  phone: 0,
  "business.name": 1,
  "business.region": 1,
  "business.area": 1,
  "venue.name": 2,
  "venue.region": 2,
  "venue.area": 2,
};

/**
 * Starting a business from an invitation (prototype `inviteAccept`): you, the business, its first
 * venue, then, for someone new, how they'll sign in. Nothing is created until they finish. Someone
 * with an account has a name and a way in already, so they give neither.
 */
export function StartBusiness({
  invite,
  account,
  foot,
  accept,
  closed,
}: {
  invite: InvitationPreview;
  /** Whether the person is signed in to an account of their own. */
  account: boolean;
  /** Under the first step: whose invitation this is, and what to do if it isn't theirs. */
  foot: React.ReactNode;
  /** Hands the answers to the API; throws its refusal. */
  accept: (answers: object) => Promise<void>;
  /** Takes a refusal that ends the invitation, to show its own page; false for any other. */
  closed: (error: unknown) => boolean;
}) {
  /** The steps are done: next, how the owner will sign in. */
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState(0);
  const [v, setV] = useState<Values>({
    givenName: "",
    familyName: "",
    phone: "",
    business: "",
    businessRegion: "",
    businessArea: "",
    venue: "",
    venueRegion: "",
    venueArea: "",
    same: false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  /** The answers to send, from what was typed. */
  const answers = () => ({
    ...(account ? {} : { givenName: v.givenName, familyName: v.familyName }),
    phone: v.phone,
    business: { name: v.business, region: v.businessRegion, area: v.businessArea },
    venue: {
      name: v.venue,
      region: v.same ? v.businessRegion : v.venueRegion,
      area: v.same ? v.businessArea : v.venueArea,
    },
  });

  /** Sends the answers; a refusal of one opens the step that holds the first field refused. */
  async function send(): Promise<boolean> {
    setErrors({});
    try {
      await accept(answers());
      return true;
    } catch (err) {
      if (closed(err)) return false;
      // Only a field's own refusal opens its step; other details (a wait after too many tries)
      // aren't fields, and the message says them.
      const fields = Object.entries(
        err instanceof ApiRequestError ? (err.details ?? {}) : {},
      ).filter(([k]) => k in STEP_OF);
      if (fields.length > 0) {
        setErrors(Object.fromEntries(fields.map(([k, m]) => [k, `This ${m}.`])));
        setReady(false);
        setStep(Math.min(...fields.map(([k]) => STEP_OF[k] ?? step)));
        focusFirstProblem();
      } else setErrors({ form: messageOf(err) });
      return false;
    }
  }

  const set = (key: keyof Values) => (e: { target: { value: string } }) =>
    setV((now) => ({ ...now, [key]: e.target.value }));

  /** What the person typed missing on this step, before asking the API. */
  const missing = (at: number): Record<string, string> => {
    const need: [string, string, string][] =
      at === 0
        ? [["phone", v.phone, "Your mobile number is required."]]
        : at === 1
          ? [
              ["business.name", v.business, "The business name is required."],
              ["business.region", v.businessRegion, "Choose a region."],
              ["business.area", v.businessArea, "The area or street is required."],
            ]
          : [
              ["venue.name", v.venue, "The venue name is required."],
              ["venue.region", v.same ? v.businessRegion : v.venueRegion, "Choose a region."],
              [
                "venue.area",
                v.same ? v.businessArea : v.venueArea,
                "The area or street is required.",
              ],
            ];
    return {
      ...(at === 0 && !account ? namesMissing(v) : {}),
      ...Object.fromEntries(need.filter(([, value]) => !value.trim()).map(([k, , m]) => [k, m])),
    };
  };

  /** Shows a step, with the cursor in its first field. */
  function openStep(to: number) {
    setStep(to);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".auth-form .input")?.focus());
  }

  async function next(e: FormEvent) {
    e.preventDefault();
    const problems = missing(step);
    setErrors(problems);
    if (Object.keys(problems).length) return focusFirstProblem();
    if (step < TITLES.length - 1) {
      if (step === 1 && !v.venue) setV((now) => ({ ...now, venue: now.business }));
      return openStep(step + 1);
    }
    if (!account) return setReady(true);
    setBusy(true);
    await send();
    setBusy(false);
  }

  if (ready) {
    return (
      <AuthFrame>
        <ChooseSignIn
          title="Choose how you'll sign in"
          lead={
            <>
              Last step: {v.business} is created once you&apos;re signed in, as{" "}
              <b>{invite.email}</b>.
            </>
          }
          email={invite.email}
          submitWords="Create business"
          filled={() => true}
          accept={send}
          closed={closed}
        >
          {null}
        </ChooseSignIn>
        {errors.form ? (
          <p className="danger" role="alert">
            {errors.form}
          </p>
        ) : null}
        <p className="auth-terms auth-rule">
          A passkey uses your device&apos;s fingerprint, face or screen lock, so there&apos;s
          nothing to remember.
        </p>
      </AuthFrame>
    );
  }

  const field = (
    id: string,
    label: string,
    key: keyof Values,
    error: string | undefined,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
    hint?: string,
  ) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input big"
        type="text"
        value={String(v[key])}
        onChange={set(key)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        {...extra}
      />
      {error ? (
        <div className="hint danger" id={`${id}-note`}>
          {error}
        </div>
      ) : hint ? (
        <div className="hint" id={`${id}-note`}>
          {hint}
        </div>
      ) : null}
    </div>
  );
  const place = (
    prefix: "business" | "venue",
    title: string,
    hint: string | null,
    disabled = false,
  ) => {
    const region = prefix === "business" ? "businessRegion" : "venueRegion";
    const area = prefix === "business" ? "businessArea" : "venueArea";
    const shownRegion = disabled ? v.businessRegion : v[region];
    const shownArea = disabled ? v.businessArea : v[area];
    return (
      <div className="group">
        <h3>{title}</h3>
        {hint ? <p className="hint">{hint}</p> : null}
        <div className="field">
          <label htmlFor={`${prefix}-r`}>Region</label>
          <select
            id={`${prefix}-r`}
            className="input big"
            value={shownRegion}
            disabled={disabled}
            onChange={set(region)}
            aria-invalid={errors[`${prefix}.region`] ? true : undefined}
          >
            <option value="" disabled>
              Choose a region
            </option>
            {REGIONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          {errors[`${prefix}.region`] ? (
            <div className="hint danger">{errors[`${prefix}.region`]}</div>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor={`${prefix}-a`}>Area or street</label>
          <input
            id={`${prefix}-a`}
            className="input big"
            type="text"
            value={shownArea}
            disabled={disabled}
            onChange={set(area)}
            aria-invalid={errors[`${prefix}.area`] ? true : undefined}
          />
          <div className={`hint${errors[`${prefix}.area`] ? " danger" : ""}`}>
            {errors[`${prefix}.area`] ??
              "A street, or a landmark and area, like Mjimwema, Kigamboni"}
          </div>
        </div>
      </div>
    );
  };

  return (
    <AuthFrame>
      {/* The steps view (every product's rule, 13 December 2026): the back arrow from the second
          step and "Step n of 3" above the title; the step's own button at the left under its fields, as in any form in a page. */}
      <div className="step-row">
        {step ? (
          <button
            className="icon-back"
            type="button"
            aria-label="Back"
            onClick={() => openStep(step - 1)}
          >
            <Icon name="back" size={16} />
          </button>
        ) : null}
        <span>
          Step {step + 1} of {TITLES.length}
        </span>
      </div>
      <h1>{TITLES[step]}</h1>
      {step === 0 ? (
        <p className="lead">
          {invite.inviter ? (
            <>
              {invite.inviter} invited <b>{invite.email}</b>
            </>
          ) : (
            <>
              <b>{invite.email}</b> is invited
            </>
          )}{" "}
          to run a business on HashiNet.
        </p>
      ) : null}
      <form className="form" noValidate onSubmit={next}>
        {step === 0 ? (
          <>
            {account ? null : <NameFields names={v} errors={errors} set={set} />}
            {field(
              "inv-m",
              "Mobile number",
              "phone",
              errors.phone,
              { type: "tel", autoComplete: "tel", inputMode: "tel" },
              "Like 0754 300 118. HashiNet's team calls you on this to plan your setup",
            )}
          </>
        ) : step === 1 ? (
          <>
            {field(
              "inv-b",
              "Business name",
              "business",
              errors["business.name"],
              { autoComplete: "organization" },
              "As your guests know it",
            )}
            {place(
              "business",
              "Business address",
              "Where the business is registered, for its bills",
            )}
          </>
        ) : (
          <>
            {field(
              "inv-v",
              "Venue name",
              "venue",
              errors["venue.name"],
              {},
              "Keep the business name if there is one place",
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={v.same}
                onChange={(e) => setV((now) => ({ ...now, same: e.target.checked }))}
              />{" "}
              <span>The venue is at the business address</span>
            </label>
            {place("venue", "Venue location", null, v.same)}
          </>
        )}
        {errors.form ? (
          <p className="danger" role="alert">
            {errors.form}
          </p>
        ) : null}
        <div className="inv-nav">
          <button className="btn primary" type="submit" disabled={busy}>
            {step === TITLES.length - 1 && account ? "Create business" : "Continue"}
          </button>
        </div>
      </form>
      {step === 0 ? <p className="auth-terms auth-rule">{foot}</p> : null}
    </AuthFrame>
  );
}
