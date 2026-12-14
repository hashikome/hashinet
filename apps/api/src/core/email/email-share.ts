/**
 * HashiNet's own emails a UTC day. Every Hashikome product and the sign-in service send through one
 * Resend account (100 a day on its free plan), each within its share, counted on the same UTC day so the
 * shares add up within the account's; HashiNet's is 10, so a burst here can never use up the sign-in codes
 * (workspace backlog/messaging-delivery.md).
 */
export const DAILY_PRODUCT_EMAILS = 10;

/**
 * Invitations a day, which auth's mailer sends (ADR-0019) and HashiNet counts apart from its share, as
 * the limits Paul set for them on 13 December 2026.
 */
export const DAILY_INVITATION_EMAILS = 6;

/** Invitations one business may send a day, so one business never uses up the day's invitations. */
export const DAILY_BUSINESS_INVITATIONS = 3;

/** The share in force: DAILY_PRODUCT_EMAILS through Resend; null when mail doesn't go through it. */
export const EMAIL_SHARE = Symbol("EMAIL_SHARE");
