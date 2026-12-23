"use client";

import { type BusinessProfile, type CashView, REGIONS, type Region } from "@hashinet/types";
import { useState } from "react";
import { LogoPicker } from "@/components/guest/logo-picker";
import { useStepUp } from "@/components/people/confirm-its-you";
import { BusinessMark } from "@/components/ui/business-mark";
import { Dialog } from "@/components/ui/dialog";
import { Button, Field, Head, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { longDate } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useSubmit } from "@/lib/submit";

/**
 * Settings › General (prototype `settings`): the business profile. Its name and logo head HashiNet
 * for the team and its logo shows on the portal of any venue without its own; the address goes on
 * its invoices. The owner changes it; business managers read it.
 */
export default function GeneralSettingsPage() {
  const { me, refresh } = useSession();
  const can = useCan();
  const profile = useLoad("business-profile", () => api.get<BusinessProfile>("/api/business"), [
    me.active.id,
  ]);
  return (
    <>
      <Head title="General" sub={profile.data?.name ?? me.active.business?.name ?? ""} />
      {profile.error ? <LoadFailed error={profile.error} retry={profile.reload} /> : null}
      {profile.data ? (
        <Profile
          key={me.active.id}
          profile={profile.data}
          edit={can("business.profile.update")}
          onSaved={(next) => {
            profile.set(next);
            // The name and logo head the menu: it reads them again.
            void refresh();
          }}
        />
      ) : null}
      {can("cash.limit") ? <PettyCash /> : null}
      {can("business.close") ? <CloseBusiness name={me.active.business?.name ?? ""} /> : null}
    </>
  );
}

/**
 * Petty cash (prototype `settings`): the most whoever holds cash pays from it at once, with the receipt;
 * above it, a manager approves first. The owner's.
 */
function PettyCash() {
  const { me } = useSession();
  const cash = useLoad("cash", () => api.get<CashView>("/api/cash"), [me.active.id]);
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [typed, setTyped] = useState<string | null>(null);
  const limit = cash.data?.pettyLimitTsh ?? null;
  const value = typed ?? (limit === null ? "" : limit.toLocaleString("en-GB"));
  return (
    <section className="panel split" style={{ maxWidth: 1040 }}>
      <div className="split-head">
        <h2>Petty cash</h2>
        <p className="muted">
          Small costs whoever holds cash pays from it, with the receipt. Above this, a manager
          approves first.
        </p>
      </div>
      {cash.error ? <LoadFailed error={cash.error} retry={cash.reload} /> : null}
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const s = value.replace(/[\s,]/g, "");
          const amount = /^\d+$/.test(s) ? Number(s) : null;
          if (
            !check([
              [
                "gp-l",
                amount === null
                  ? "Enter the most someone may pay from their cash without approval."
                  : null,
              ],
            ]) ||
            amount === null
          )
            return;
          const ok = await run(
            () => api.put("/api/cash/limit", { pettyLimitTsh: amount }),
            `Costs up to ${tsh(amount)} are paid at once; above it, a manager approves first.`,
          );
          if (ok) {
            setTyped(null);
            void cash.reload();
          }
        }}
      >
        <Field
          label="Pay at once up to (TSh)"
          id="gp-l"
          error={
            missing["gp-l"] ??
            (errors.pettyLimitTsh ? `The limit ${errors.pettyLimitTsh}.` : undefined)
          }
        >
          <input
            id="gp-l"
            className="input num"
            inputMode="numeric"
            style={{ maxWidth: 200 }}
            value={value}
            onChange={(e) => {
              clear("gp-l");
              setTyped(e.target.value);
            }}
          />
        </Field>
        <div className="actions">
          <Button kind="primary" type="submit" busy={busy}>
            Save
          </Button>
        </div>
      </form>
    </section>
  );
}

/**
 * Close the business (ADR-0020, 4; prototype `bizCloseDialog`): only its owner. It reads as closed at
 * once, its hotspots off and its team shut out; HashiNet's team can restore it for its 30 days, then it's
 * deleted with its records. Typing its name confirms it; Confirm it's you opens on top when asked.
 */
function CloseBusiness({ name }: { name: string }) {
  const { me, refresh } = useSession();
  const { guard, overlay } = useStepUp();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = async () => {
    if (!typed.trim()) return setError(`Type ${name} to confirm.`);
    setBusy(true);
    setError("");
    await guard(
      async () => {
        await api.post("/api/business/close", { name: typed });
        // The session reads the business as closed: the workspace gives way to the closed page.
        await refresh();
      },
      (e) => setError(messageOf(e)),
    );
    setBusy(false);
  };
  return (
    <section className="panel split" style={{ maxWidth: 1040 }}>
      <div className="split-head">
        <h2>Close the business</h2>
        <p className="muted">
          Deleted with its records 30 days after you close it. To leave it running, ask
          HashiNet&apos;s team to hand it to another member instead.
        </p>
      </div>
      <div className="actions">
        <Button kind="danger" onClick={() => setOpen(true)}>
          Close the business
        </Button>
      </div>
      {open ? (
        <Dialog label={`Close ${name}`} onClose={() => setOpen(false)}>
          <h2>Close {name}</h2>
          <form
            className="form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void close();
            }}
          >
            <p className="muted">
              Its hotspots switch off and your team loses access. HashiNet&apos;s team can restore
              it until {longDate(me.businessDeletesIfNow)}; then it&apos;s deleted with its records,
              HashiNet&apos;s invoices to you kept as issued.
            </p>
            <Field id="bcn" label="Type the business's name to confirm" error={error}>
              <input
                id="bcn"
                className="input"
                autoComplete="off"
                placeholder={name}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </Field>
            <div className="dialog-actions">
              <Button kind="danger" type="submit" busy={busy}>
                Close the business
              </Button>
              <Button data-cancel onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      ) : null}
      {overlay}
    </section>
  );
}

function Profile({
  profile,
  edit,
  onSaved,
}: {
  profile: BusinessProfile;
  edit: boolean;
  onSaved: (next: BusinessProfile) => void;
}) {
  const _toast = useToast();
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [name, setName] = useState(profile.name);
  const [region, setRegion] = useState<Region>(profile.region);
  const [area, setArea] = useState(profile.area);
  return (
    <section className="panel split" style={{ maxWidth: 1040 }}>
      <div className="split-head">
        <h2>Business profile</h2>
        <p className="muted">
          Your name and logo show at the top of HashiNet for your team and on the portal of any
          venue without its own. The address goes on your invoices.
          {edit ? "" : " Only the owner changes them."}
        </p>
      </div>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !check([
              ["gb-n", name.trim() ? null : "Enter the business's name."],
              ["gb-a", area.trim() ? null : "Enter a street, or a landmark and area."],
            ])
          )
            return;
          let next: BusinessProfile | null = null;
          const ok = await run(async () => {
            next = await api.put<BusinessProfile>("/api/business", { name, region, area });
          }, "Saved.");
          if (ok && next) onSaved(next);
        }}
      >
        <div className="field">
          <span className="lbl">Logo</span>
          <div className="actions" style={{ gap: 14 }}>
            <BusinessMark name={name || profile.name} logoUrl={profile.logoUrl} size={56} />
            {edit ? (
              <LogoPicker
                has={profile.logoUrl !== null}
                upload={(f) => api.upload<BusinessProfile>("/api/business/logo", f)}
                remove={() => api.delete<BusinessProfile>("/api/business/logo")}
                onSaved={onSaved}
              />
            ) : null}
          </div>
        </div>
        {edit ? (
          <fieldset className="plain form">
            <Field
              label="Business name"
              id="gb-n"
              error={missing["gb-n"] ?? (errors.name ? `The name ${errors.name}.` : undefined)}
            >
              <input
                id="gb-n"
                className="input"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  clear("gb-n");
                }}
              />
            </Field>
            <div className="pair">
              <Field label="Region" id="gb-r" error={errors.region}>
                <select
                  id="gb-r"
                  className="input"
                  value={region}
                  onChange={(e) => setRegion(e.target.value as Region)}
                >
                  {REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Area or street"
                id="gb-a"
                hint="A street, or a landmark and area"
                error={missing["gb-a"] ?? (errors.area ? `The area ${errors.area}.` : undefined)}
              >
                <input
                  id="gb-a"
                  className="input"
                  type="text"
                  value={area}
                  onChange={(e) => {
                    setArea(e.target.value);
                    clear("gb-a");
                  }}
                />
              </Field>
            </div>
          </fieldset>
        ) : (
          <dl className="profile-list">
            <div>
              <dt>Business name</dt>
              <dd>{profile.name}</dd>
            </div>
            <div>
              <dt>Where it is</dt>
              <dd>
                {profile.area}, {profile.region}
              </dd>
            </div>
          </dl>
        )}
        {edit ? (
          <div className="form-save actions">
            <Button kind="primary" type="submit" busy={busy}>
              Save
            </Button>
          </div>
        ) : null}
      </form>
    </section>
  );
}
