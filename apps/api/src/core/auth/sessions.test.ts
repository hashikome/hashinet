import { describe, expect, test } from "bun:test";
import type { Request } from "express";
import { visitorOf } from "./sessions.js";

const request = (ip: string | null, remote: string | null): Request =>
  ({
    ip,
    socket: { remoteAddress: remote },
    headers: { "user-agent": "Test" },
  }) as unknown as Request;

describe("visitorOf", () => {
  test("an empty address from the proxy is never sent: auth refuses an empty X-Visitor-IP", () => {
    expect(visitorOf(request("", "10.0.0.7")).ip).toBe("10.0.0.7");
    expect(visitorOf(request("", "")).ip).toBe("0.0.0.0");
  });
  test("the address the edge saw comes first", () => {
    expect(visitorOf(request("41.59.1.2", "10.0.0.7"))).toEqual({ ip: "41.59.1.2", agent: "Test" });
  });
});
