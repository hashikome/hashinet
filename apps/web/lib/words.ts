/**
 * "Kona's router", or "the router for Juma's home" when the name already says whose it is, so a
 * title never reads "Juma's home's router".
 */
export const whose = (name: string, thing: string): string =>
  /'s\b/.test(name) ? `the ${thing} for ${name}` : `${name}'s ${thing}`;

/** The same, starting a sentence. */
export const Whose = (name: string, thing: string): string => {
  const text = whose(name, thing);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** A device as people read it: its name, never a bare MAC address. */
export const deviceOf = (d: { deviceName: string | null }): string => d.deviceName ?? "A device";

/** The name a person goes by in a sentence: "Grace", from "Grace Wambura". */
export const firstName = (name: string): string => name.split(/\s+/)[0] ?? name;

/** "3 venues", or "1 of 3 venues" while a filter hides some: a list's count, said under its page's heading. */
export const counted = (shown: number, total: number, one: string, many = `${one}s`): string =>
  `${shown === total ? "" : `${shown} of `}${total} ${total === 1 ? one : many}`;
