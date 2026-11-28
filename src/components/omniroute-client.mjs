// OmniRoute runtime client: health, routed capacity and admin-script execution inside the container.
import fs from "node:fs";
import path from "node:path";
import { run } from "../core/proc.mjs";
import { repoRoot } from "../core/config.mjs";
import { redact } from "../core/redact.mjs";
import { envVar } from "../core/platform.mjs";

export const gatewayBase = (cfg) => envVar("OMNIROUTE_URL") || `http://${cfg.omniroute.bind}:${cfg.omniroute.port}`;

async function get(url, { token, timeout = 10000 } = {}) {
  const r = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(timeout) });
  let body = null;
  try { body = await r.json(); } catch {}
  return { status: r.status, body };
}

export async function healthy(cfg) {
  try { return (await get(`${gatewayBase(cfg)}/api/health`, { timeout: 5000 })).status === 200; } catch { return false; }
}

export async function anonymousRejected(cfg) {
  try { return (await get(`${gatewayBase(cfg)}/v1/models`, { timeout: 5000 })).status === 401; } catch { return null; }
}

// Capacity check without spending inference: gateway health, routed key catalogue, active routed provider.
export async function capacity(ctx, combo) {
  const { cfg } = ctx;
  const base = gatewayBase(cfg);
  if (!(await healthy(cfg))) return { ok: false, reason: "OmniRoute gateway unavailable" };
  let store;
  try { store = ctx.store(); } catch (e) { return { ok: false, reason: e.message.split("\n")[0] }; }
  const inference = store.get("omniroute.inference"), read = store.get("omniroute.read");
  if (!inference || !read) return { ok: false, reason: "OmniRoute credentials missing (ignideck secrets rotate inference|read, or omni-credential)" };
  let models;
  try { models = ((await get(`${base}/v1/models`, { token: inference })).body?.data ?? []).map((m) => m.id); }
  catch (e) { return { ok: false, reason: `routed catalogue unavailable: ${e.message}` }; }
  if (!models.includes(combo)) return { ok: false, reason: `combo '${combo}' not allowed for the routed key` };
  const routedProviders = Object.entries(cfg.providers).filter(([, p]) => p.routed).map(([k]) => k);
  let act;
  try {
    const p = (await get(`${base}/api/providers`, { token: read })).body;
    act = (p?.connections ?? []).filter((x) => routedProviders.includes(x.provider) && x.isActive && !/error|fail|unavail|expired|invalid/i.test(String(x.testStatus ?? "")));
  } catch { return { ok: false, reason: "provider status unavailable" }; }
  if (!act.length) return { ok: false, reason: "no routed provider connection is active" };
  return { ok: true, providers: [...new Set(act.map((x) => x.provider))] };
}

// Admin scripts run inside the container (docker exec -i, script on stdin). The payload (configuration and, for
// provider import, keys) is embedded in the stdin script: never in process arguments or environment listings.
export function adminScript(cfg, script, payload = {}) {
  const dir = path.join(repoRoot, "assets", "omniroute", "admin");
  const api = fs.readFileSync(path.join(dir, "api.mjs"), "utf8").replace(/^export /gm, "");
  const body = fs.readFileSync(path.join(dir, `${script}.mjs`), "utf8");
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64");
  const src = `const WS = JSON.parse(Buffer.from("${b64}", "base64").toString("utf8"));\n${api}\n${body}`;
  const r = run("docker", ["exec", "-i", cfg.omniroute.container, "node", "--input-type=module", "-"], { input: src, timeout: 180000 });
  return { status: r.status, stdout: r.stdout, stderr: redact(r.stderr) };
}
