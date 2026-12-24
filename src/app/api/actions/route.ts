import { confirmAction, prepareAction } from "@/lib/actions";
import { guard, json } from "@/lib/security/guard";
export const maxDuration = 60;
/** Two steps: { action, payload } returns a token, then { token } runs exactly what was prepared. */
export const POST = guard({ name: "actions", owner: true }, async (_req, { db, ip, body }) => {
  const r = typeof body.token === "string" ? await confirmAction(db, body.token, ip) : await prepareAction(db, body.action, body.payload ?? {}, ip);
  return json(r.body, r.status);
});
