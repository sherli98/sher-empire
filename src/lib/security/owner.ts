import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export const SESSION_COOKIE = "sher_owner";
const SESSION_MS = 12 * 3_600_000;
const isProd = () => process.env.NODE_ENV === "production";
const passcode = () => process.env.OWNER_PASSCODE ?? "";
export const passcodeReady = () => passcode().length >= 10;

const digest = (s: string) => createHash("sha256").update(s).digest();
export const passcodeMatches = (given: string) => passcodeReady() && timingSafeEqual(digest(given), digest(passcode()));

// Keyed by the passcode, so changing it signs every device out.
const sign = (value: string) => createHmac("sha256", `sher-session:${process.env.SESSION_SECRET ?? ""}:${passcode()}`).update(value).digest("base64url");
export function createSession(nowMs = Date.now()) {
  const value = `${nowMs + SESSION_MS}.${randomBytes(12).toString("base64url")}`;
  return { cookie: `${value}.${sign(value)}`, maxAge: SESSION_MS / 1000 };
}
export function sessionValid(cookie: string | undefined, nowMs = Date.now()) {
  if (!cookie || !passcodeReady()) return false;
  const cut = cookie.lastIndexOf(".");
  if (cut < 0) return false;
  const value = cookie.slice(0, cut), given = digest(cookie.slice(cut + 1)), wanted = digest(sign(value));
  return timingSafeEqual(given, wanted) && Number(value.split(".")[0]) > nowMs;
}

export type OwnerState = "owner" | "locked" | "setup" | "github";
/** Local development is open without a passcode. Production never is. */
export function ownerState(req: NextRequest): OwnerState {
  if (!passcodeReady()) return isProd() ? "setup" : "owner";
  return sessionValid(req.cookies.get(SESSION_COOKIE)?.value) ? "owner" : "locked";
}
