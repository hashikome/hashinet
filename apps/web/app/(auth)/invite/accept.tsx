"use client";

import { type InvitationPreview, REGIONS, type Region } from "@hashinet/types";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AuthFrame } from "@/components/people/auth-frame";
import { ChooseSignIn } from "@/components/people/choose-sign-in";
import { Icon } from "@/components/ui/icons";
import { ApiRequestError, api, messageOf } from "@/lib/api";
import { ROLE_NAME } from "@/lib/nav";

const STEPS = ["You", "Business", "Venue"] as const;
const TITLES = ["About you", "Your business", "Your first venue"];

interface Values {
  name: string;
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
  "person.name": 0,
  "person.phone": 0,
  "business.name": 1,
  "business.region": 1,
  "business.area": 1,
  "venue.name": 2,
  "venue.region": 2,
  "venue.area": 2,
};

/** One of the signed-in person's invitations still waiting. */
type Waiting = InvitationPreview & { id: string };

/**
 * Accepting an invitation (prototype `inviteAccept`, `teamJoin`). To start a business: you, the
 * business and its first venue. To join a team: the name. Then how the person will sign in, a passkey
 * first or a password instead, set up through auth's sign-in service (ADR-0019); the answers are
 * applied once they are signed in. The link's token (`?token=`, as auth writes it) is read once, then
 * taken out of the address, and goes to the API in a request body.
 *
 * Someone who already has an account comes here signed in (from auth's sign-in link, or with no team
 * yet): their invitations waiting are listed to accept, and a business's still asks its three steps.
 */
export function AcceptInvitation() {
  const [token, setToken] = useState<string | null>(null);
  const [invite, setInvite] = useState<InvitationPreview | null>(null);
  /** Signed in: the invitations waiting, and the one being accepted. */
  const [waiting, setWaiting] = useState<Waiting[] | null>(null);
  const [chosen, setChosen] = useState<Waiting | null>(null);
  /** The business's steps are done: next, how the owner will sign in. */
  const [ready, setReady] = useState(false);
  const [gone, setGone] = useState(false);
  const [step, setStep] = useState(0);
  const [v, setV] = useState<Values>({
    name: "",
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

  // Read once: the token then leaves the address bar, so it isn't kept in history or shared by
  // mistake (and React may run this effect twice in development).
  const read = useRef<string | null | false>(false);
  useEffect(() => {
    if (read.current === false) {
      read.current = new URLSearchParams(window.location.search).get("token");
      window.history.replaceState(null, "", window.location.pathname);
    }
    const found = read.current;
    if (!found) {
      // No link: someone signed in, with invitations waiting; signed out, sign-in comes first.
      api
        .get<Waiting[]>("/api/invitations/mine")
        .then(setWaiting)
        .catch((err) => {
          if (err instanceof ApiRequestError && err.status === 401) {
            window.location.assign("/sign-in?next=%2Finvite");
          } else setGone(true);
        });
      return;
    }
    setToken(found);
    api
      .post<InvitationPreview>("/api/auth/invitation/preview", { token: found })
      .then(setInvite)
      .catch(() => setGone(true));
  }, []);

  /** The answers to send, from what was typed. */
  const businessAnswers = () => ({
    person: { name: v.name, phone: v.phone },
    business: { name: v.business, region: v.businessRegion as Region, area: v.businessArea },
    venue: {
      name: v.venue,
      region: (v.same ? v.businessRegion : v.venueRegion) as Region,
      area: v.same ? v.businessArea : v.venueArea,
    },
  });

  /** A refusal of the answers opens the step that holds the first field refused. */
  function refused(err: unknown) {
    // Only a field's own refusal opens its step; other details (a wait after too many tries) aren't
    // fields, and the message says them.
    const fields = Object.entries(err instanceof ApiRequestError ? (err.details ?? {}) : {}).filter(
      ([k]) => k in STEP_OF,
    );
    if (fields.length > 0) {
      const found = Object.fromEntries(fields.map(([k, m]) => [k, `This ${m}.`]));
      setErrors(found);
      setReady(false);
      setStep(Math.min(...Object.keys(found).map((k) => STEP_OF[k] ?? step)));
    } else if (err instanceof ApiRequestError && err.status === 404) {
      setGone(true);
    } else setErrors({ form: messageOf(err) });
  }

  /** Hands the link and the answers to the API, which asks auth to accept the invitation. */
  async function acceptLink(answers: object): Promise<boolean> {
    try {
      await api.post("/api/auth/invitation/accept", { token, ...answers });
      return true;
    } catch (err) {
      refused(err);
      return false;
    }
  }

  /** Signed in: accepts one invitation waiting, then opens HashiNet. */
  async function acceptWaiting(id: string, answers: object) {
    setBusy(true);
    try {
      await api.post(`/api/invitations/${id}/accept`, answers);
      window.location.assign("/");
    } catch (err) {
      refused(err);
    } finally {
      setBusy(false);
    }
  }

  const set = (key: keyof Values) => (e: { target: { value: string } }) =>
    setV((now) => ({ ...now, [key]: e.target.value }));

  /** What the person typed missing on this step, before asking the API. */
  const missing = (at: number): Record<string, string> => {
    const need: [string, string, string][] =
      at === 0
        ? [
            ["person.name", v.name, "Your name is required."],
            ["person.phone", v.phone, "Your mobile number is required."],
          ]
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
    return Object.fromEntries(need.filter(([, value]) => !value.trim()).map(([k, , m]) => [k, m]));
  };

  async function next(e: FormEvent) {
    e.preventDefault();
    const problems = missing(step);
    setErrors(problems);
    if (Object.keys(problems).length) return;
    if (step < STEPS.length - 1) {
      if (step === 1 && !v.venue) setV((now) => ({ ...now, venue: now.business }));
      return setStep(step + 1);
    }
    if (chosen) return acceptWaiting(chosen.id, businessAnswers());
    setReady(true);
  }

  if (gone) {
    return (
      <AuthFrame>
        <h1>This invitation can&apos;t be used</h1>
        <p className="lead">
          It has expired, been used, or was replaced by a newer one. Ask whoever invited you to send
          it again. If you already accepted it, sign in.
        </p>
        <a className="btn primary big" href="/sign-in">
          Sign in
        </a>
      </AuthFrame>
    );
  }
  if (waiting !== null && chosen === null) {
    return (
      <AuthFrame>
        <h1>Your invitations</h1>
        {waiting.length === 0 ? (
          <>
            <p className="lead">
              There&apos;s no invitation waiting for you. Ask whoever invited you to send it again.
            </p>
            <a className="btn primary big" href="/">
              Open HashiNet
            </a>
          </>
        ) : (
          <ul className="invites">
            {waiting.map((w) => {
              const role = w.role === null ? "" : ROLE_NAME[w.role].toLowerCase();
              const team =
                w.kind === "platform_member" ? "HashiNet" : (w.businessName ?? "a business");
              return (
                <li key={w.id}>
                  <p className="lead">
                    {w.kind === "business_owner"
                      ? "HashiNet invited you to run a business on HashiNet."
                      : `${team}'s team, as ${/^[aeio]/.test(role) ? "an" : "a"} ${role}.`}
                  </p>
                  <button
                    className="btn primary big"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (w.kind !== "business_owner") return void acceptWaiting(w.id, {});
                      setChosen(w);
                      setInvite(w);
                    }}
                  >
                    {w.kind === "business_owner" ? "Set up the business" : `Join ${team}'s team`}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {errors.form ? (
          <p className="danger" role="alert">
            {errors.form}
          </p>
        ) : null}
      </AuthFrame>
    );
  }
  if (!invite) return <AuthFrame>{null}</AuthFrame>;

  const member = invite.kind === "platform_member" || invite.kind === "business_member";
  const team =
    invite.kind === "platform_member" ? "HashiNet" : (invite.businessName ?? "the business");

  // Joining a team, HashiNet's or a business's, is one screen: the name, then how to sign in.
  if (member && token) {
    const role = invite.role === null ? "" : ROLE_NAME[invite.role].toLowerCase();
    return (
      <AuthFrame>
        <ChooseSignIn
          title={`Join ${team}'s team`}
          lead={
            <>
              You were invited as {/^[aeio]/.test(role) ? "an" : "a"} {role}.
            </>
          }
          email={invite.email}
          submitWords="Join the team"
          accept={async () => {
            if (!v.name.trim()) {
              setErrors({ "person.name": "Your name is required." });
              return false;
            }
            setErrors({});
            return acceptLink({ person: { name: v.name } });
          }}
        >
          <div className="field">
            <label htmlFor="inv-n">Your full name</label>
            <input
              id="inv-n"
              className="input"
              autoComplete="name"
              value={v.name}
              onChange={(e) => setV((now) => ({ ...now, name: e.target.value }))}
              aria-invalid={errors["person.name"] ? true : undefined}
              aria-describedby={errors["person.name"] ? "inv-n-note" : undefined}
            />
            {errors["person.name"] ? (
              <div className="hint danger" id="inv-n-note">
                {errors["person.name"]}
              </div>
            ) : null}
          </div>
        </ChooseSignIn>
        {errors.form ? (
          <p className="danger" role="alert">
            {errors.form}
          </p>
        ) : null}
        <p className="auth-terms auth-rule">
          Not you, or not expecting this? Ignore it: nothing changes unless you join.
        </p>
      </AuthFrame>
    );
  }

  // A business's invitation ends, once its steps are done, with how its owner will sign in; the
  // business is created when they are signed in.
  if (ready && token) {
    return (
      <AuthFrame>
        <ChooseSignIn
          title="Choose how you'll sign in"
          lead={<>Last step: {v.business} is created once you&apos;re signed in.</>}
          email={invite.email}
          submitWords="Create business and sign in"
          accept={() => acceptLink(businessAnswers())}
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
        className="input"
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
            className="input"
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
            className="input"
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
          step and "Step n of 3" above the title; the step's own button at the bottom right. */}
      <div className="step-row">
        {step ? (
          <button
            className="icon-back"
            type="button"
            aria-label="Back"
            onClick={() => setStep(step - 1)}
          >
            <Icon name="back" size={16} />
          </button>
        ) : null}
        <span>
          Step {step + 1} of {STEPS.length}
        </span>
      </div>
      <h1>{TITLES[step]}</h1>
      {step === 0 ? (
        <p className="lead">
          HashiNet invited {invite.email ? <b>{invite.email}</b> : "you"} to run a business on
          HashiNet.
        </p>
      ) : null}
      <form className="form" noValidate onSubmit={next}>
        {step === 0 ? (
          <>
            {field("inv-n", "Your full name", "name", errors["person.name"], {
              autoComplete: "name",
            })}
            {field(
              "inv-m",
              "Mobile number",
              "phone",
              errors["person.phone"],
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
            {step === STEPS.length - 1 && chosen ? "Create business" : "Continue"}
          </button>
        </div>
      </form>
      {step === 0 ? (
        <p className="auth-terms auth-rule">
          Not you, or not expecting this? Ignore it: nothing is created unless you finish.
        </p>
      ) : null}
    </AuthFrame>
  );
}
