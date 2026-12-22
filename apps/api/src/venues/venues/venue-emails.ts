import type { EmailMessage } from "../../core/email/email-sender.js";
import { BLANK, composeEmail, type Letterhead } from "../../core/email/layout.js";
import { businessDayOf, longDay } from "../../core/time/business-day.js";
import { VENUE_REMINDER_DAY, VENUE_WAIT_DAYS } from "./venue-removal-rules.js";

const ownerReason = (business: string) => `as the owner of ${business} on HashiNet.`;

/** To its owners on day 23: the venue is removed in a week unless its router is set up or scheduled. */
export function venueReminderEmail(
  to: string,
  venue: { name: string; business: string; removesAt: Date },
  letterhead: Letterhead,
): EmailMessage {
  const { name, business } = venue;
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `${name} is removed in ${VENUE_WAIT_DAYS - VENUE_REMINDER_DAY} days without a router`,
      preview: "Confirm how its router comes to keep it.",
      title: `${name} still has no router`,
      lead: [
        `${name} has waited ${VENUE_REMINDER_DAY} days for its router. If none is set up or scheduled by ${longDay(businessDayOf(venue.removesAt))}, it's removed from ${business}.`,
      ],
      paragraphs: [
        [
          "Confirm how its router comes and HashiNet's team schedules the setup, which keeps the venue. Reply to this email if you'd like a call.",
        ],
      ],
      action: { words: `Open ${name}`, link: "/" },
      reason: ownerReason(business),
    },
    letterhead,
  );
}

/** To its owners on day 30, once it is removed. */
export function venueRemovedEmail(
  to: string,
  venue: { name: string; business: string },
  letterhead: Letterhead,
): EmailMessage {
  const { name, business } = venue;
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `${name} is removed`,
      preview: `It waited ${VENUE_WAIT_DAYS} days without a router.`,
      title: `${name} is removed`,
      lead: [
        `${name} waited ${VENUE_WAIT_DAYS} days without a router, so it's removed from ${business}. Nothing was sold there, so nothing else changes.`,
      ],
      paragraphs: [["To sell WiFi there later, add it again from Venues."]],
      reason: ownerReason(business),
    },
    letterhead,
  );
}
