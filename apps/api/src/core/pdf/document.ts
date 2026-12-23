import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import PDFDocument from "pdfkit";

/**
 * HashiNet's PDFs (an invoice, a credit note, a business's statements for the bank): A4, black on
 * white, in Figtree, embedded, never a system font.
 */

const require = createRequire(import.meta.url);
// WOFF, not WOFF2: the PDF library's font subsetting breaks on WOFF2's composite glyphs (é).
const font = (weight: number) =>
  readFileSync(require.resolve(`@fontsource/figtree/files/figtree-latin-${weight}-normal.woff`));
const FONTS = { regular: font(400), medium: font(500), semibold: font(600), bold: font(700) };

export const INK = "#0d1b2a";
export const MUTED = "#5b6b7c";
export const LINE = "#d7dde4";
const EMBER = "#f59e2a";

/** A new A4 document with the fonts registered, and its bytes once it ends. */
export function a4(info: { Title: string; Author: string }) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 48, bottom: 40, left: 52, right: 52 },
    info,
  });
  for (const [name, data] of Object.entries(FONTS)) doc.registerFont(name, data);
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) =>
    doc.on("end", () => resolve(Buffer.concat(chunks))),
  );
  return { doc, done };
}

/** HashiNet's mark, its top left at (x, y). */
export function mark(doc: PDFKit.PDFDocument, x: number, y: number): void {
  doc.save().translate(x, y).scale(0.75);
  doc
    .path("M22.6 6.2A12 12 0 1 0 27.8 14")
    .lineWidth(2.4)
    .lineCap("round")
    .strokeColor(INK)
    .stroke();
  doc.circle(26.4, 8.4, 2).fillColor(EMBER).fill();
  doc.restore();
}
