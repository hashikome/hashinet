import { describe, expect, test } from "bun:test";
import { BadRequestException, HttpException, HttpStatus } from "@nestjs/common";
import { apiError } from "../../core/http/error-envelope.js";
import { signInOutcomeOf } from "./sign-in-outcome.js";

const refused = (code: string) => new BadRequestException(apiError(code, "x"));

describe("signInOutcomeOf", () => {
  test("names the refusals Reliability counts", () => {
    expect(signInOutcomeOf(refused("INVALID_VOUCHER"))).toBe("wrong_code");
    expect(signInOutcomeOf(refused("PIN_WRONG"))).toBe("wrong_pin");
    expect(signInOutcomeOf(new HttpException(apiError("PIN_LOCKED", "x"), HttpStatus.LOCKED))).toBe(
      "wrong_pin",
    );
    expect(signInOutcomeOf(refused("VOUCHER_EXPIRED"))).toBe("expired");
    expect(signInOutcomeOf(refused("VOUCHER_USED"))).toBe("expired");
    expect(signInOutcomeOf(refused("ROUTER_NOT_CONFIRMED"))).toBe("router_no_answer");
  });

  test("anything else refused, or broken, is other", () => {
    expect(signInOutcomeOf(refused("NO_INTERNET"))).toBe("other");
    expect(signInOutcomeOf(refused("DEVICE_NOT_ON_NETWORK"))).toBe("other");
    expect(signInOutcomeOf(new Error("boom"))).toBe("other");
  });

  test("asking for the switch PIN is a step, not a failure", () => {
    expect(signInOutcomeOf(refused("PIN_REQUIRED"))).toBeNull();
  });
});
