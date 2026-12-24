import { HttpException } from "@nestjs/common";
import type { SignInOutcome } from "../../generated/prisma/client.js";

/** The refusals Reliability names; every other refusal is `other`. */
const NAMED: Record<string, SignInOutcome> = {
  INVALID_VOUCHER: "wrong_code",
  PIN_WRONG: "wrong_pin",
  PIN_WAIT: "wrong_pin",
  PIN_LOCKED: "wrong_pin",
  VOUCHER_EXPIRED: "expired",
  VOUCHER_USED: "expired",
  ROUTER_NOT_CONFIRMED: "router_no_answer",
};

/**
 * How a code typed at the portal ended, from what refused it. Null for a request for the switch
 * PIN: the portal asks for it and the guest tries again, so it is a step, not a failure.
 */
export function signInOutcomeOf(err: unknown): SignInOutcome | null {
  const body = err instanceof HttpException ? err.getResponse() : null;
  const code =
    typeof body === "object" && body !== null && "code" in body && typeof body.code === "string"
      ? body.code
      : null;
  if (code === "PIN_REQUIRED") return null;
  return (code === null ? undefined : NAMED[code]) ?? "other";
}
