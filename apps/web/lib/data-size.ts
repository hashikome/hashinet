/** "820 MB", "1.4 GB", "2.4 TB": what was used, in the decimal units phone plans are sold in. */
export function dataSize(bytes: number): string {
  if (bytes < 1e6) return `${Math.round(bytes / 1e3)} KB`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes < 1e12) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${(bytes / 1e12).toFixed(1)} TB`;
}

/** A count as people read it, grouped: 1,326. */
export const count = (n: number): string => n.toLocaleString("en-US");
