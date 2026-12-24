import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { createSession, ownerState, passcodeMatches, sessionValid } from "@/lib/security/owner";
import { sameOrigin } from "@/lib/security/guard";
import { hit } from "@/lib/security/rate-limit";

const req = (headers: Record<string, string>) => new NextRequest("http://app.test/api/scan", { method: "POST", headers: { host: "app.test", ...headers } });
const env = process.env as Record<string, string | undefined>;
beforeAll(() => { env.OWNER_PASSCODE = "correct horse battery"; });
afterEach(() => { env.NODE_ENV = "test"; env.OWNER_PASSCODE = "correct horse battery"; });

describe("owner access", () => {
  it("accepts only the right passcode and untampered, unexpired sessions", () => {
    expect(passcodeMatches("correct horse battery")).toBe(true);
    expect(passcodeMatches("nope")).toBe(false);
    const { cookie } = createSession();
    expect(sessionValid(cookie)).toBe(true);
    expect(sessionValid(cookie.replace(/^\d/, "9"))).toBe(false);
    expect(sessionValid(cookie, Date.now() + 13 * 3_600_000)).toBe(false);
    env.OWNER_PASSCODE = "a different passcode";
    expect(sessionValid(cookie)).toBe(false);
  });
  it("locks production when no passcode is set", () => {
    env.OWNER_PASSCODE = ""; env.NODE_ENV = "production";
    expect(ownerState(req({}))).toBe("setup");
  });
});
describe("request checks", () => {
  it("accepts same-origin writes only", () => {
    expect(sameOrigin(req({ origin: "http://app.test" }))).toBe(true);
    expect(sameOrigin(req({ origin: "http://evil.test" }))).toBe(false);
    expect(sameOrigin(req({ origin: "null" }))).toBe(false);
    expect(sameOrigin(req({}))).toBe(false);
    expect(sameOrigin(req({ origin: "http://app.test", "sec-fetch-site": "cross-site" }))).toBe(false);
  });
  it("limits bursts and recovers after the window", () => {
    const go = (t: number) => hit("k", 2, 1000, t).ok;
    expect([go(0), go(1), go(2), go(1001)]).toEqual([true, true, false, true]);
  });
});
