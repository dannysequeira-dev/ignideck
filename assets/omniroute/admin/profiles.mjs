// Routing profiles (idempotent), from the manifest: WS.profiles = { name: [model ids] }, priority strategy,
// maxRetries 0. Validates model availability first and never substitutes a model: a missing model fails the run.
const a = await session();
const P = WS.profiles;
const models = [...new Set(Object.values(P).flat())];

// 1. Availability: every model must be in the provider catalogue (no silent replacement, no paid substitute).
const missing = [];
const catalog = new Set();
for (const prov of [...new Set(models.map((m) => m.split("/")[0]))]) {
  const conns = ((await a("GET", "/api/providers")).d.connections ?? []).filter((c) => c.provider === prov && c.isActive);
  for (const c of conns) {
    const r = await a("GET", `/api/providers/${c.id}/models`);
    for (const m of (r.d?.models ?? r.d?.data ?? [])) catalog.add(`${prov}/${m.id ?? m.name ?? m}`);
  }
}
if (catalog.size === 0) console.error("AVAILABILITY_UNVERIFIED: the provider model catalogue could not be read; combos are applied unchanged (no substitution).");
else for (const m of models) if (!catalog.has(m)) missing.push(m);
if (missing.length && !WS.allowMissing) {
  console.error("MODELS_UNAVAILABLE " + missing.join(", "));
  console.error("No model was replaced. Re-evaluate and update routing.models in ignideck.config.json through a reviewed change.");
  process.exit(4);
}

// 2. Combos.
const have = new Map(((await a("GET", "/api/combos")).d.combos ?? []).map((c) => [c.name, c.id]));
for (const [name, chain] of Object.entries(P)) {
  const body = { name, strategy: "priority", models: chain, config: { maxRetries: 0, retryDelayMs: 0 } };
  const r = have.has(name) ? await a("PUT", "/api/combos/" + have.get(name), body) : await a("POST", "/api/combos", body);
  console.log(name, r.s, chain.join(" -> "), r.s < 300 ? "" : redact(r.d).slice(0, 300));
}

// 3. Explicit $0 prices (free tier / OpenRouter :free) so per-key usage limits are enforceable; the token cap is the real brake.
const zero = { input: 0, output: 0, cached: 0 }, price = {};
for (const m of models) { const [p, ...r] = m.split("/"); (price[p] ??= {})[r.join("/")] = zero; }
console.log("pricing", (await a("PATCH", "/api/pricing", price)).s);

// 4. Latest routed key gets the allowlist and the daily token cap; older routed keys are revoked.
const ks = ((await a("GET", "/api/keys")).d.keys ?? []).filter((x) => x.name.startsWith(WS.routedKey.namePrefix)).sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
const [cur, ...old] = ks;
if (!cur) { console.error("NO_ROUTED_KEY: run 'ignideck secrets rotate inference' first"); process.exit(5); }
console.log("key", cur.name, (await a("PATCH", "/api/keys/" + cur.id, { modelAccessMode: "restricted", allowedModels: models, allowedCombos: Object.keys(P), allowAutoCombos: false, catalogScope: "combos" })).s);
const tl = (await a("GET", "/api/usage/token-limits?apiKeyId=" + cur.id)).d;
if (!JSON.stringify(tl).includes(String(WS.routedKey.tokensPerDay))) console.log("token limit", (await a("POST", "/api/usage/token-limits", { apiKeyId: cur.id, scopeType: "global", tokenLimit: WS.routedKey.tokensPerDay, resetInterval: "daily", enabled: true })).s);
for (const o of old) console.log("revoke", o.name, (await a("DELETE", "/api/keys/" + o.id)).s);
