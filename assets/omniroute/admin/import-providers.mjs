// Provider credential import through OmniRoute's documented management API (docs/openapi.yaml:
// POST /api/providers, ProviderConnectionCreate; POST /api/providers/{id}/test). WS.providers = [{provider, name, apiKey}].
// Existing connections are kept unless WS.replace (rotation), which updates the key in place (PATCH).
// Prints one status line per provider; never prints keys. "DASHBOARD_STEP" marks a provider that needs the manual step.
const a = await session();
const conns = (await a("GET", "/api/providers")).d.connections ?? [];
let manual = 0;
for (const p of WS.providers) {
  const existing = conns.find((c) => c.provider === p.provider);
  let r, id;
  if (existing && !WS.replace) { console.log(p.provider, "exists", existing.name, "(kept; use rotation to replace)"); continue; }
  if (existing) { id = existing.id; r = await a("PATCH", "/api/providers/" + id, { provider: p.provider, name: existing.name, apiKey: p.apiKey }); }
  else { r = await a("POST", "/api/providers", { provider: p.provider, name: p.name, apiKey: p.apiKey, isActive: true }); id = r.d?.id ?? r.d?.connection?.id; }
  if (r.s >= 300 || !id) { manual++; console.log(p.provider, "DASHBOARD_STEP", r.s, redact(r.d).slice(0, 200)); continue; }
  const t = await a("POST", `/api/providers/${id}/test`);
  console.log(p.provider, existing ? "updated" : "created", r.s, "test", t.s, redact(t.d?.status ?? t.d?.testStatus ?? "").slice(0, 80));
}
if (manual) process.exit(6);
