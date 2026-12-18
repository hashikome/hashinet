import { describe, expect, test } from "bun:test";
import { businessDeletesAt } from "./business-deletion.js";

describe("a closed business's deletion day", () => {
  test("30 days on, when its month is invoiced before then", () => {
    const closed = new Date("2027-01-15T07:00:00Z");
    expect(businessDeletesAt(closed)).toEqual(new Date("2027-02-14T07:00:00Z"));
  });

  test("closed on the 1st of a 31-day month, it waits for that month's invoice run", () => {
    // 10:00 in Dar es Salaam on 1 January: 30 days on is 31 January, before February begins there.
    const closed = new Date("2027-01-01T07:00:00Z");
    expect(businessDeletesAt(closed)).toEqual(new Date("2027-01-31T21:00:00Z"));
  });
});
