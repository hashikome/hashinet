/** Dates as HashiNet's pages say them, in the business's time zone (Africa/Dar_es_Salaam). */
const ZONE = "Africa/Dar_es_Salaam";

/** "Friday 13 November". */
export const dayName = (d: Date | string) =>
  new Date(d).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: ZONE,
  });

/** "13 November 2026". */
export const longDate = (d: Date | string) =>
  new Date(d).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: ZONE,
  });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "13 Nov 2026". */
export const shortDate = (d: Date | string) => {
  // Three letters for every month: en-GB writes September "Sept".
  const [year, month, day] = new Date(d).toLocaleDateString("en-CA", { timeZone: ZONE }).split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
};

/** "18:04". */
export const clock = (d: Date | string) =>
  new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: ZONE });

/** "13 Nov, 18:04". */
export const when = (d: Date | string) =>
  `${new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: ZONE })}, ${clock(d)}`;

/** "Friday", the weekday a week ago today. */
export const weekday = (d: Date | string) =>
  new Date(d).toLocaleDateString("en-GB", { weekday: "long", timeZone: ZONE });

/** A business day (YYYY-MM-DD) as an instant at its noon, for the formatters above. */
export const calendarDay = (date: string) => `${date}T12:00:00+03:00`;

/**
 * A date field's day, written out under it: "Wednesday 9 December 2026". The browser's own field reads
 * mm/dd/yyyy in an English (US) locale, and people in Tanzania write the day first (walkthrough
 * finding 9). Empty for an empty field.
 */
export const writtenDay = (date: string) =>
  date ? `${dayName(calendarDay(date))} ${date.slice(0, 4)}` : "";

/** Today's business day, YYYY-MM-DD (en-CA formats dates that way). */
export const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date());

/** The last day of last month, YYYY-MM-DD, in Dar es Salaam: where a month's statement ends. */
export const lastMonthEnd = () => {
  const [y, m] = todayIso().split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
};

/** "November 2026" from YYYY-MM. */
export const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
