import { ApiRequestError, api } from "./api";

/** The API's bounds on a password (ADR-0018, 3). */
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
export const PASSWORD_HINT = `At least ${PASSWORD_MIN} characters. A few words together is easiest to remember.`;

/** Signs in with a password; `twoFactorRedirect` means the authenticator's code comes next. */
export async function signInWithPassword(
  email: string,
  password: string,
): Promise<{ twoFactorRedirect: boolean }> {
  const result = await api.post<{ twoFactorRedirect?: boolean } | null>("/api/auth/sign-in/email", {
    email,
    password,
  });
  return { twoFactorRedirect: result?.twoFactorRedirect === true };
}

/**
 * Sets a password with a one-time token, from a reset link or an accepted invitation. The API signs
 * the person out everywhere, so signing in follows.
 */
async function setPassword(token: string, newPassword: string): Promise<void> {
  await api.post("/api/auth/reset-password", { token, newPassword });
}

/**
 * Saves a password with a one-time token, unless `saved` says it already was, then signs in with it.
 * Gives where to go next, or what went wrong; once saved, a failed sign-in never saves it again, as
 * the token is spent.
 */
export async function saveAndSignIn(
  token: string,
  email: string,
  password: string,
  saved: boolean,
  onSaved: () => void,
): Promise<{ to: string } | { problem: string }> {
  if (!saved) {
    try {
      await setPassword(token, password);
      onSaved();
    } catch (err) {
      return { problem: setPasswordRefusal(err) };
    }
  }
  try {
    const result = await signInWithPassword(email, password);
    return { to: result.twoFactorRedirect ? "/sign-in?confirm=1" : "/" };
  } catch (err) {
    return { problem: `Your password is saved. ${passwordRefusal(err)}` };
  }
}

/** What's wrong with a new password before asking the API; null when it will do. */
export function newPasswordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  return null;
}

/**
 * Why a password sign-in failed, in the person's words. A wrong password and an unknown address read
 * the same, so this never says which accounts exist.
 */
export function passwordRefusal(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === "ACCOUNT_INACTIVE") {
      return "This account can't sign in. Ask whoever invited you.";
    }
    if (error.status === 429) return "Too many tries. Wait a minute, then try again.";
  }
  return "That email and password don't match. Try again, or reset your password.";
}

/** Why setting a password with a token failed. */
export function setPasswordRefusal(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === "INVALID_TOKEN") {
      return "This link has expired or was already used. Ask for a new one.";
    }
    if (error.code === "PASSWORD_TOO_SHORT") return `Use at least ${PASSWORD_MIN} characters.`;
    if (error.code === "PASSWORD_TOO_LONG") return `Use at most ${PASSWORD_MAX} characters.`;
    if (error.status === 429) return "Too many tries. Wait a minute, then try again.";
  }
  return "That didn't work. Try again in a moment.";
}
