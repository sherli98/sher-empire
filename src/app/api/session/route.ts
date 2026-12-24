import { audit } from "@/lib/security/audit";
import { guard, json } from "@/lib/security/guard";
import { createSession, passcodeMatches, passcodeReady, SESSION_COOKIE } from "@/lib/security/owner";
import { hit } from "@/lib/security/rate-limit";

export const POST = guard({ name: "login", limit: 5, windowMs: 300_000 }, async (_req, { db, ip, body }) => {
  if (!passcodeReady()) return json({ error: "Set OWNER_PASSCODE (10 characters or more) on the server first." }, 403);
  // A second limit across all callers, since one attacker can use many addresses.
  if (!hit("login:all", 30, 300_000).ok) return json({ error: "Too many attempts. Try again in a few minutes." }, 429);
  if (typeof body.passcode !== "string" || !passcodeMatches(body.passcode)) {
    await audit(db, "owner_login", "blocked", ip);
    return json({ error: "That passcode is not right." }, 401);
  }
  await audit(db, "owner_login", "allowed", ip);
  const { cookie, maxAge } = createSession();
  const res = json({ ok: true });
  res.cookies.set(SESSION_COOKIE, cookie, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge });
  return res;
});
export const DELETE = guard({ name: "logout" }, async () => {
  const res = json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
});
