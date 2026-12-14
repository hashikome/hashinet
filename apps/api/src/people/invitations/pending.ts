/** An invitation that can still be accepted. */
export function pending(now = new Date()) {
  return { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } };
}
