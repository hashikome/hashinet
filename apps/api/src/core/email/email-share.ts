/**
 * HashiNet's own emails a business day. Every Hashikome product and the sign-in service send through one
 * Resend account (100 a day on its free plan); HashiNet's share is 10, so a burst here can never use up
 * the sign-in codes (Paul, 13 December 2026; workspace backlog/messaging-delivery.md).
 */
export const DAILY_PRODUCT_EMAILS = 10;

/** The share in force: DAILY_PRODUCT_EMAILS through Resend; null when mail doesn't go through it. */
export const EMAIL_SHARE = Symbol("EMAIL_SHARE");
