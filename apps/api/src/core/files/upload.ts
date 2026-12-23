import { HttpException, HttpStatus } from "@nestjs/common";
import type { Request } from "express";
import { apiError } from "../http/error-envelope.js";

const tooLarge = (maxBytes: number) =>
  new HttpException(
    apiError(
      "IMAGE_TOO_LARGE",
      `That image is too large: ${Math.round(maxBytes / (1024 * 1024))} MB at most.`,
    ),
    HttpStatus.PAYLOAD_TOO_LARGE,
  );

/**
 * The image is the request's body, at most `maxBytes` (each kind of image has its own limit). Stops
 * reading at the limit, so a large one costs nothing.
 */
export async function readUpload(request: Request, maxBytes: number): Promise<Uint8Array> {
  if (Number(request.headers["content-length"] ?? 0) > maxBytes) throw tooLarge(maxBytes);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const piece = chunk as Buffer;
    size += piece.length;
    if (size > maxBytes) throw tooLarge(maxBytes);
    chunks.push(piece);
  }
  return Buffer.concat(chunks);
}
