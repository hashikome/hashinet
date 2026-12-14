/**
 * How wide a page runs (walkthrough finding 8; DESIGN.md, Layout), judged by what it holds. A page of
 * one column of things (a form, a short table, a list of rows, one issue's steps, Account and security)
 * sits centred at one measure; a page with things side by side (a record's card beside its chart and
 * tables) or many-column tables takes the content column's full width.
 */
const CENTRED: readonly RegExp[] = [
  /^\/issues\/[^/]+$/,
  /^\/packages$/,
  /^\/fees$/,
  /^\/accounts(\/[^/]+)?$/,
  /^\/audit(\/[^/]+)?$/,
  /^\/settings\/(general|payments)$/,
  /^\/team$/,
  /^\/account(\/.*)?$/,
];

/** Whether the page at `path` is centred at the measure rather than full width. */
export const centredPage = (path: string) => CENTRED.some((pattern) => pattern.test(path));
