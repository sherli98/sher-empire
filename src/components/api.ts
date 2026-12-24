"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** On GitHub Pages there is no server: reads come from files that each scan publishes, and there are no writes. */
export const STATIC_SITE = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
async function fromFiles(path: string) {
  const [route, query] = path.replace("/api/", "").split("?");
  const file = route === "candles" ? `candles-${new URLSearchParams(query).get("symbol")}` : route;
  let res: Response;
  try { res = await fetch(`./data/${file}.json?t=${Math.floor(Date.now() / 15_000)}`, { cache: "no-store" }); }
  catch { throw new ApiError("Cannot reach the site. Check your connection.", 0); }
  if (!res.ok) throw new ApiError("The first scan has not been published yet. Try again in a few minutes.", res.status);
  const data = await res.json();
  if (data.error) throw new ApiError(data.error, 502);
  return route === "state" ? { ...data, now: Date.now() } : data;
}

export async function api<T = any>(path: string, body?: object, method = body ? "POST" : "GET"): Promise<T> {
  if (STATIC_SITE) return fromFiles(path);
  let res: Response;
  try { res = await fetch(path, { method, cache: "no-store", ...(method !== "GET" && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }) }); }
  catch { throw new ApiError("Cannot reach the server. Check your connection.", 0); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `The server answered with an error (${res.status}).`, res.status);
  return data;
}

export function usePoll<T>(path: string, everyMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const refresh = useCallback(async () => {
    try { const d = await api<T>(path); if (alive.current) { setData(d); setError(null); } }
    catch (e) { if (alive.current) setError((e as Error).message); }
  }, [path]);
  useEffect(() => {
    alive.current = true;
    refresh();
    const run = () => { if (!document.hidden) refresh(); };
    const id = setInterval(run, everyMs);
    document.addEventListener("visibilitychange", run);
    return () => { alive.current = false; clearInterval(id); document.removeEventListener("visibilitychange", run); };
  }, [refresh, everyMs]);
  return { data, error, refresh };
}
