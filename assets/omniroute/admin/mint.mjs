// WS.what = inference | read. The only stdout is the new secret; the host stores it in the OS secret store
// without printing it. Key policy comes from the manifest (omniroute.routedKey / omniroute.readToken).
const a = await session();
if (WS.what === "read") {
  const t = WS.readToken;
  const r = await a("POST", "/api/cli/tokens", { name: t.name, scope: t.scope, expiresInDays: t.expiresInDays });
  if (r.s >= 300) throw new Error("mint " + r.s);
  process.stdout.write(r.d.token);
} else {
  const k = WS.routedKey;
  const r = await a("POST", "/api/keys", { name: k.namePrefix + "-" + new Date().toISOString().slice(0, 10), noLog: k.noLog, modelAccessMode: "restricted", allowedModels: [], allowedCombos: [], usageLimitEnabled: true, dailyUsageLimitUsd: k.dailyBudgetUsd });
  if (r.s >= 300) throw new Error("mint " + r.s + " " + redact(r.d));
  const id = r.d.id ?? r.d.apiKey?.id;
  const p = await a("PATCH", "/api/keys/" + id, { allowAutoCombos: k.allowAutoCombos, cacheDefaultMode: "bypass", compressionEnabled: false, maxSessions: k.maxSessions, rateLimits: [{ limit: k.requestsPerMinute, window: 60 }], noLog: k.noLog });
  const b = await a("POST", "/api/usage/budget", { apiKeyId: id, dailyLimitUsd: k.dailyBudgetUsd, monthlyLimitUsd: k.monthlyBudgetUsd, warningThreshold: 0.5, resetInterval: "monthly" });
  process.stderr.write(`patch ${p.s} budget ${b.s} ${p.s < 300 && b.s < 300 ? "" : redact([p.d, b.d]).slice(0, 500)}\n`);
  if (p.s >= 300 || b.s >= 300) { await a("DELETE", "/api/keys/" + id); throw new Error("key policy could not be applied; key revoked"); }
  process.stdout.write(r.d.key);
}
