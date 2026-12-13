/**
 * HashiNet's own emails a UTC day. Every Hashikome product and the sign-in service send through one
 * Resend account (100 a day on its free plan), each within its share, counted on the same UTC day so the
 * shares add up within the account's; HashiNet's is 10, so a burst here can never use up the sign-in codes
 * (workspace backlog/messaging-delivery.md).
 */
export const DAILY_PRODUCT_EMAILS = 10;

/**
 * Of the share, what invitations may use: the rest is kept for billing notices (invoices, reminders,
 * service access), which matter more, as ntumie keeps a reserve for support.
 */
export const DAILY_INVITATION_EMAILS = 6;

/** Invitations one business may send a day, so one business never uses up the day's invitations. */
export const DAILY_BUSINESS_INVITATIONS = 3;

/** The share in force: DAILY_PRODUCT_EMAILS through Resend; null when mail doesn't go through it. */
export const EMAIL_SHARE = Symbol("EMAIL_SHARE");
