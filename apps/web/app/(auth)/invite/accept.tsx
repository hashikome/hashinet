"use client";

import type { InvitationPreview, Me } from "@hashinet/types";
import { useEffect, useRef, useState } from "react";
import { AuthFrame } from "@/components/people/auth-frame";
import { ChooseSignIn } from "@/components/people/choose-sign-in";
import { ApiRequestError, api, messageOf } from "@/lib/api";
import { ROLE_NAME } from "@/lib/nav";
import { invitationClosed, refusalOf, signInStep } from "@/lib/sign-in";
import { focusFirstProblem, NameFields, type Names, namesMissing } from "./names";
import { StartBusiness } from "./start-business";

/** One of the signed-in person's invitations still waiting. */
type Waiting = InvitationPreview & { id: string };

type Page =
  | { kind: "loading" }
  /** The link can't go on: out of time, withdrawn or replaced; or its address has an account. */
  | { kind: "ended" }
  | { kind: "used" }
  /** HashiNet or auth couldn't be asked; nothing is known of the link. */
  | { kind: "unchecked"; problem: string }
  /** The link opened while someone else is signed in on this browser. */
  | { kind: "wrong"; token: string; invite: InvitationPreview; signedInAs: string }
  | { kind: "link"; token: string; invite: InvitationPreview }
  | { kind: "waiting"; invites: Waiting[] };

const teamOf = (invite: InvitationPreview) => invite.businessName ?? "HashiNet";

/** An invitation is one sentence: who invited them, as what, and where when it's some venues only. */
function Sentence({ invite, team }: { invite: InvitationPreview; team: string | null }) {
  const role = invite.role === null ? null : ROLE_NAME[invite.role].toLowerCase();
  const to = team === null ? "" : ` to ${team}'s team`;
  const as =
    role === null
      ? " to run a business on HashiNet"
      : `${to} as ${/^[aeio]/.test(role) ? "an" : "a"} ${role}`;
  const at = invite.venues.length > 0 ? ` at ${listOf(invite.venues)}` : "";
  return (
    <>
      {invite.inviter ? (
        <>
          <b>{invite.inviter}</b> invited you
        </>
      ) : (
        "You were invited"
      )}
      {as}
      {at}.
    </>
  );
}

const listOf = (names: string[]) => new Intl.ListFormat("en-GB").format(names);

/**
 * Accepting an invitation (prototype `teamJoin`, `inviteAccept`, `invitesWaiting`). The link's token
 * (`?token=`, as auth signs it) is read once, then taken out of the address; the API asks auth to
 * check it before the page says anything of who was invited. To join a team: first and last name,
 * then how the person will sign in, which makes their account. To start a business: three steps first.
 *
 * Someone who already has an account comes here signed in (from auth's sign-in link, or with no team
 * yet): their invitations waiting are theirs to accept in one press; a business's asks its steps.
 */
export function AcceptInvitation() {
  const [page, setPage] = useState<Page>({ kind: "loading" });

  // Read once: the token then leaves the address bar, so it isn't kept in history or shared by
  // mistake (and React may run this effect twice in development).
  const read = useRef<string | null | false>(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival
  useEffect(() => {
    if (read.current === false) {
      read.current = new URLSearchParams(window.location.search).get("token");
      window.history.replaceState(null, "", window.location.pathname);
    }
    void open();
  }, []);

  /** A refusal that ends the invitation shows its own page; false for any other. */
  function closed(err: unknown): boolean {
    const why = invitationClosed(err);
    if (why !== null) setPage({ kind: why });
    return why !== null;
  }

  async function open() {
    const token = read.current;
    setPage({ kind: "loading" });
    try {
      if (token) {
        const invite = await api.post<InvitationPreview>("/api/auth/invitation/open", { token });
        const signedInAs = await whoIsSignedIn();
        setPage(
          signedInAs !== null && signedInAs !== invite.email
            ? { kind: "wrong", token, invite, signedInAs }
            : { kind: "link", token, invite },
        );
      } else {
        const invites = await api.get<Waiting[]>("/api/invitations/mine");
        setPage({ kind: "waiting", invites });
      }
    } catch (err) {
      // No link and signed out: sign-in comes first.
      if (!token && err instanceof ApiRequestError && err.status === 401) {
        window.location.assign("/sign-in?next=%2Finvite");
      } else if (!closed(err)) setPage({ kind: "unchecked", problem: refusalOf(err) });
    }
  }

  if (page.kind === "loading") return <AuthFrame>{null}</AuthFrame>;
  if (page.kind === "ended") {
    return (
      <AuthFrame>
        <h1>This invitation has ended</h1>
        <p className="lead">
          It&apos;s more than 7 days old, or was withdrawn or replaced by a newer one. Ask whoever
          invited you to send it again.
        </p>
        <a className="btn secondary big" href="/sign-in">
          Go to sign in
        </a>
      </AuthFrame>
    );
  }
  if (page.kind === "used") {
    return (
      <AuthFrame>
        <h1>Sign in to accept</h1>
        <p className="lead">
          This email already has a HashiNet account. Sign in first, and the invitation is waiting
          for you there.
        </p>
        <a className="btn primary big" href="/sign-in">
          Sign in
        </a>
      </AuthFrame>
    );
  }
  if (page.kind === "unchecked") {
    return (
      <AuthFrame>
        <h1>Your invitation can&apos;t be opened</h1>
        <p className="lead">{page.problem}</p>
        <button className="btn primary big" type="button" onClick={() => void open()}>
          Try again
        </button>
      </AuthFrame>
    );
  }
  if (page.kind === "waiting") return <Invitations invites={page.invites} closed={closed} />;
  if (page.kind === "wrong") {
    const { token, invite, signedInAs } = page;
    return (
      <AuthFrame>
        <h1>You&apos;re signed in as someone else</h1>
        <p className="lead">
          This invitation is for <b>{invite.email}</b>, and you&apos;re signed in as{" "}
          <b>{signedInAs}</b>.
        </p>
        <button
          className="btn primary big"
          type="button"
          onClick={() =>
            void api
              .post("/api/auth/sign-out")
              .then(() => setPage({ kind: "link", token, invite }))
              .catch((err: unknown) => setPage({ kind: "unchecked", problem: messageOf(err) }))
          }
        >
          Sign out and continue
        </button>
      </AuthFrame>
    );
  }

  const { token, invite } = page;
  /** Opens the set-up with the answers. */
  const accept = async (answers: object) => {
    await signInStep("invitation/accept", { token, ...answers });
  };
  return invite.kind === "business_owner" ? (
    <StartBusiness
      invite={invite}
      account={false}
      foot="Not you, or not expecting this? Ignore it: nothing is created unless you finish."
      accept={accept}
      closed={closed}
    />
  ) : (
    <JoinTeam invite={invite} accept={accept} closed={closed} />
  );
}

/** Someone new joins a team, HashiNet's or a business's: their name, then how they'll sign in. */
function JoinTeam({
  invite,
  accept,
  closed,
}: {
  invite: InvitationPreview;
  accept: (answers: object) => Promise<void>;
  closed: (error: unknown) => boolean;
}) {
  const [names, setNames] = useState<Names>({ givenName: "", familyName: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  function filled(): boolean {
    const missing = namesMissing(names);
    setErrors(missing);
    if (Object.keys(missing).length === 0) return true;
    focusFirstProblem();
    return false;
  }

  return (
    <AuthFrame>
      <ChooseSignIn
        title={`Join ${teamOf(invite)}'s team`}
        lead={<Sentence invite={invite} team={null} />}
        email={invite.email}
        submitWords="Join the team"
        filled={filled}
        accept={async () => {
          try {
            await accept(names);
            return true;
          } catch (err) {
            if (!closed(err)) setErrors({ form: messageOf(err) });
            return false;
          }
        }}
        closed={closed}
      >
        <NameFields
          names={names}
          errors={errors}
          set={(key) => (e) => setNames((now) => ({ ...now, [key]: e.target.value }))}
        />
      </ChooseSignIn>
      {errors.form ? (
        <p className="danger" role="alert">
          {errors.form}
        </p>
      ) : null}
      <p className="auth-terms auth-rule">
        You&apos;ll sign in as <b>{invite.email}</b>. Not expecting this? Ignore it.
      </p>
    </AuthFrame>
  );
}

/** The invitations waiting for someone signed in: one is its own page; several are listed. */
function Invitations({
  invites,
  closed,
}: {
  invites: Waiting[];
  closed: (error: unknown) => boolean;
}) {
  const [only = null] = invites.length === 1 ? invites : [];
  /** The business's invitation being answered. */
  const [chosen, setChosen] = useState<Waiting | null>(
    only?.kind === "business_owner" ? only : null,
  );
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  /** Accepts one, then opens HashiNet. */
  const accept = async (id: string, answers: object) => {
    await api.post(`/api/invitations/${id}/accept`, answers);
    window.location.assign("/");
  };
  const join = async (id: string) => {
    setBusy(true);
    setProblem("");
    try {
      await accept(id, {});
    } catch (err) {
      if (!closed(err)) setProblem(messageOf(err));
      setBusy(false);
    }
  };
  const signOut = async () => {
    setBusy(true);
    try {
      await api.post("/api/auth/sign-out");
      window.location.assign("/sign-in");
    } catch (err) {
      setProblem(messageOf(err));
      setBusy(false);
    }
  };

  const [first = null] = invites;
  if (first === null) {
    return (
      <AuthFrame>
        <h1>No invitation is waiting</h1>
        <p className="lead">Ask whoever invited you to send it again.</p>
        <a className="btn primary big" href="/">
          Open HashiNet
        </a>
      </AuthFrame>
    );
  }
  const signedInAs = (
    <>
      Signed in as <b>{first.email}</b>. Not you?{" "}
      <button className="link" type="button" onClick={() => void signOut()} disabled={busy}>
        Sign out
      </button>
    </>
  );
  if (chosen) {
    return (
      <StartBusiness
        invite={chosen}
        account
        foot={signedInAs}
        accept={(answers) => accept(chosen.id, answers)}
        closed={closed}
      />
    );
  }
  return (
    <AuthFrame>
      <h1>{only ? `Join ${teamOf(only)}'s team` : "Your invitations"}</h1>
      {only ? (
        <>
          <p className="lead">
            <Sentence invite={only} team={null} />
          </p>
          <button
            className="btn primary big"
            type="button"
            disabled={busy}
            onClick={() => void join(only.id)}
          >
            Join the team
          </button>
        </>
      ) : (
        <ul className="invites">
          {invites.map((w) => (
            <li key={w.id}>
              <p className="lead">
                <Sentence invite={w} team={w.kind === "business_owner" ? null : teamOf(w)} />
              </p>
              <button
                className="btn secondary"
                type="button"
                disabled={busy}
                onClick={() => (w.kind === "business_owner" ? setChosen(w) : void join(w.id))}
              >
                {w.kind === "business_owner" ? "Set up the business" : `Join ${teamOf(w)}'s team`}
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem ? (
        <p className="danger" role="alert">
          {problem}
        </p>
      ) : null}
      <p className="auth-terms auth-rule">{signedInAs}</p>
    </AuthFrame>
  );
}

/** Who is signed in on this browser, if anyone: the address, or null when no one is. */
async function whoIsSignedIn(): Promise<string | null> {
  try {
    return (await api.get<Me>("/api/me")).email;
  } catch (err) {
    // Signed out, or signed in with no team here yet: no one whose account the link would mix up.
    if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) return null;
    throw err;
  }
}
