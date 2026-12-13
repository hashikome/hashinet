import { describe, expect, test } from "bun:test";
import { monthDueOn } from "./invoices.js";

describe("when a month's invoice falls due", () => {
  test("on the 7th when it goes out on time", () => {
    expect(monthDueOn("2026-11-01", new Date("2026-12-01T03:00:00Z"))).toBe("2026-12-07");
  });
  test("a week after it goes out, whenever after the 1st", () => {
    expect(monthDueOn("2026-11-01", new Date("2026-12-03T09:00:00Z"))).toBe("2026-12-10");
    expect(monthDueOn("2026-11-01", new Date("2026-12-07T09:00:00Z"))).toBe("2026-12-14");
  });
  test("by the Dar es Salaam day: 22:00 UTC on 30 November is already 1 December", () => {
    expect(monthDueOn("2026-11-01", new Date("2026-11-30T22:00:00Z"))).toBe("2026-12-07");
  });
});
