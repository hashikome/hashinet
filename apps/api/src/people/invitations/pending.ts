/** An invitation that can still be accepted: not used, withdrawn or lapsed, nor to a closed business. */
export function pending(now = new Date()) {
  return {
    acceptedAt: null,
    revokedAt: null,
    expiresAt: { gt: now },
    NOT: { business: { is: { status: "closed" as const } } },
  };
}
