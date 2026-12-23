/** The longest side a receipt photo is sent at: still readable, a few hundred KB instead of megabytes. */
const LONGEST_SIDE = 1600;

/**
 * A photo made small on the phone before it is uploaded, so it goes quickly over mobile data. The API
 * still checks and re-encodes what it gets. A photo the browser can't read (an unusual format) goes as it
 * is, for the API to accept or refuse with its own message.
 */
export async function shrinkPhoto(photo: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(photo, { imageOrientation: "from-image" });
  } catch {
    return photo;
  }
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const drawing = canvas.getContext("2d");
  if (drawing === null) {
    bitmap.close();
    return photo;
  }
  drawing.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.8));
  return small !== null && small.size < photo.size ? small : photo;
}
