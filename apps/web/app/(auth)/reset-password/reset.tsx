"use client";

import { useEffect, useRef, useState } from "react";
import { AuthFrame } from "@/components/people/auth-frame";
import { ChoosePassword } from "@/components/people/choose-password";

/**
 * The page a reset link opens (prototype `reset`): its token and the address are in the fragment, read
 * once and then taken out of the address bar. Whether the token still works is the API's to say,
 * when the password is saved.
 */
export function ResetPassword() {
  const [link, setLink] = useState<{ token: string; email: string } | null>(null);
  const [broken, setBroken] = useState(false);

  // Read once: the token then leaves the address bar, so it isn't kept in history or shared by
  // mistake (and React may run this effect twice in development).
  const read = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    if (read.current === null) {
      read.current = new URLSearchParams(window.location.hash.slice(1));
      window.history.replaceState(null, "", window.location.pathname);
    }
    const token = read.current.get("token");
    const email = read.current.get("email");
    if (token && email) setLink({ token, email });
    else setBroken(true);
  }, []);

  if (broken) {
    return (
      <AuthFrame>
        <h1>This link can&apos;t be used</h1>
        <p className="lead">
          Open the link from the email again, or ask for a new one from the sign-in page.
        </p>
        <a className="btn primary big" href="/sign-in">
          Sign in
        </a>
      </AuthFrame>
    );
  }
  if (link === null) return <AuthFrame>{null}</AuthFrame>;
  return (
    <AuthFrame>
      <ChoosePassword
        token={link.token}
        email={link.email}
        title="Choose a new password"
        lead={
          <>
            For <b>{link.email}</b>.
          </>
        }
        after={null}
      />
    </AuthFrame>
  );
}
