import { NextResponse, type NextRequest } from "next/server";
import { getDb, type Db } from "../db/client";
import { audit } from "./audit";
import { ownerState } from "./owner";
import { hit } from "./rate-limit";

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** The last hop is written by our own proxy. Earlier entries are whatever the client sent. */
export const clientIp = (req: NextRequest) => req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";

export function sameOrigin(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  const host = req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host");
  return new URL(origin).host === host;
}

interface Options { name: string; owner?: boolean; limit?: number; windowMs?: number }
type Handler = (req: NextRequest, ctx: { db: Db; ip: string; body: any }) => Promise<Response>;

/** Every route goes through here: rate limit, same-origin for writes, owner check, and an audit row for each block. */
export function guard(opts: Options, handler: Handler) {
  return async (req: NextRequest): Promise<Response> => {
    const ip = clientIp(req);
    const write = req.method !== "GET";
    const limit = opts.limit ?? (write ? 20 : 120), windowMs = opts.windowMs ?? 60_000;
    const rate = hit(`${opts.name}:${ip}`, limit, windowMs);
    try {
      const block = async (event: string, status: number, message: string, headers?: Record<string, string>) => {
        // One audit row per minute per caller and cause, so a flood cannot fill the log.
        if (hit(`audit:${event}:${ip}`, 1, 60_000).ok) await audit(await getDb(), event, "blocked", ip, { route: opts.name });
        return json({ error: message }, status, headers);
      };
      if (!rate.ok) return await block("rate_limited", 429, `Too many requests. Try again in ${rate.retryAfter} seconds.`, { "Retry-After": String(rate.retryAfter) });
      let body: any = null;
      if (write) {
        if (!sameOrigin(req)) return await block("cross_origin_blocked", 403, "This request did not come from the app.");
        if (!req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Send JSON." }, 415);
        const text = await req.text();
        if (text.length > 10_000) return json({ error: "Request is too large." }, 413);
        try { body = JSON.parse(text || "{}"); } catch { return json({ error: "That is not valid JSON." }, 400); }
        if (typeof body !== "object" || body === null) return json({ error: "Send a JSON object." }, 400);
      }
      if (opts.owner) {
        const state = ownerState(req);
        if (state === "setup") return await block("owner_not_configured", 403, "Set OWNER_PASSCODE (10 characters or more) on the server to use controls.");
        if (state === "locked") return await block("owner_required", 401, "Unlock owner controls in Settings first.");
      }
      return await handler(req, { db: await getDb(), ip, body });
    } catch (e) {
      console.error(`[${opts.name}]`, e);
      return json({ error: "The server could not finish this. Check the server log." }, 500);
    }
  };
}
