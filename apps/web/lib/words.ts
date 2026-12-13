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
