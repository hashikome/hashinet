import sharp from "sharp";

/** A phone photo fits; anything larger is refused before it is read in full. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const ACCEPTED = new Set(["jpeg", "png", "webp"]);

/** Refused: not one of the accepted image types, or not an image at all. */
export class NotAnImageError extends Error {}

/** Decodes an accepted image and turns it upright, refusing anything else. */
async function decoded(input: Uint8Array) {
  const image = sharp(input, { failOn: "error", limitInputPixels: 50_000_000 });
  const { format } = await image.metadata();
  if (!ACCEPTED.has(format)) throw new NotAnImageError();
  return image.rotate();
}

/**
 * Turns an upload into what a guest's phone loads. Nothing arrives as it was sent: the file is
 * decoded (which refuses anything else, SVG with its scripts among it), turned upright, stripped
 * of its metadata (a phone photo's location among it), made small, and re-encoded as WebP, which
 * keeps a logo's transparency.
 */
export async function processLogo(input: Uint8Array): Promise<Uint8Array> {
  const size = 256;
  try {
    return await (await decoded(input))
      .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();
  } catch {
    throw new NotAnImageError();
  }
}

/**
 * Turns a photo of a receipt into what is kept: large enough to read every line, stripped of its
 * metadata (the phone's location among it), and re-encoded as WebP.
 */
export async function processReceipt(input: Uint8Array): Promise<Uint8Array> {
  const size = 1600;
  try {
    return await (await decoded(input))
      .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    throw new NotAnImageError();
  }
}
