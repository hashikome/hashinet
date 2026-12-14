/** Auth's bounds on a password (its policy: 12 characters or more, no character classes). */
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
export const PASSWORD_HINT = `At least ${PASSWORD_MIN} characters. A few words together is easiest to remember.`;

/** What's wrong with a new password before asking the API; null when it will do. */
export function newPasswordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  return null;
}
