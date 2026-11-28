// Runs inside the omniroute container (docker exec -i). Password comes from the container environment only.
const B = "http://127.0.0.1:20128";
export async function session() {
  const l = await fetch(B + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", origin: B }, body: JSON.stringify({ password: process.env.INITIAL_PASSWORD }) });
  if (!l.ok) throw new Error("login " + l.status);
  let cookie = l.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
  const c = await fetch(B + "/api/auth/csrf", { headers: { cookie, origin: B } });
  const j = await c.json().catch(() => ({}));
  const extra = c.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
  if (extra) cookie += "; " + extra;
  return async (m, p, body) => {
    const r = await fetch(B + p, { method: m, headers: { cookie, origin: B, "x-csrf-token": j.csrfToken ?? j.token ?? "", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
    const t = await r.text();
    let d; try { d = JSON.parse(t); } catch { d = t; }
    return { s: r.status, d };
  };
}
export const redact = (x) => JSON.stringify(x, (k, v) => (/key$|secret|token$|password|apikey|hash/i.test(k) && typeof v === "string" ? "<r>" : v));
