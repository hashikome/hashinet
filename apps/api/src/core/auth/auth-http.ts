import { toNodeHandler } from "better-auth/node";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { apiError } from "../http/error-envelope.js";
import { AUTH_BASE_PATH, type Auth } from "./create-auth.js";

/**
 * The Better Auth routes HashiNet uses, by method and path under `/api/auth`. Everything else
 * the library offers (sign-up, account and email changes, email verification, sign-in links and
 * codes, the reset link's redirect, disabling the second factor, renaming a passkey) is refused:
 * each is a way in, or a change, that ADR-0018 and ADR-0011 did not choose.
 */
const ALLOWED = new Set([
  "POST /sign-in/email",
  "POST /request-password-reset",
  "POST /reset-password",
  "POST /invitation/sign-in",
  "POST /change-password",
  "GET /get-session",
  "POST /sign-out",
  "POST /two-factor/enable",
  "POST /two-factor/verify-totp",
  "POST /two-factor/verify-backup-code",
  "POST /two-factor/generate-backup-codes",
  "GET /passkey/generate-register-options",
  "POST /passkey/verify-registration",
  "GET /passkey/generate-authenticate-options",
  "POST /passkey/verify-authentication",
  "POST /passkey/delete-passkey",
]);

/** Express middleware placed before Nest's body parser: Better Auth reads the raw request. */
export function authHttpMiddleware(auth: Auth): RequestHandler {
  const handler = toNodeHandler(auth);
  return (request: Request, response: Response, next: NextFunction) => {
    const path = new URL(request.originalUrl, "http://api").pathname.replace(/\/+$/, "");
    if (path !== AUTH_BASE_PATH && !path.startsWith(`${AUTH_BASE_PATH}/`)) {
      next();
      return;
    }
    const route = `${request.method} ${path.slice(AUTH_BASE_PATH.length)}`;
    if (!ALLOWED.has(route)) {
      response.status(404).json(apiError("NOT_FOUND", "Not found."));
      return;
    }
    // A token goes in the request body, never in an address that proxies and logs keep: Better Auth
    // would also take a reset token from the query, past the hooks that read the body.
    if (new URL(request.originalUrl, "http://api").searchParams.has("token")) {
      response.status(400).json(apiError("BAD_REQUEST", "Send the token in the request body."));
      return;
    }
    void handler(request, response);
  };
}
