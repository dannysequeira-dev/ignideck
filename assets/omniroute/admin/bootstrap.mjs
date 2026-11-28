// Idempotent hardening (validated 2026-11-27). Prints old -> new per setting. WS.disabledFlags comes from the manifest.
const a = await session();
const put = async (m, p, want) => {
  const before = (await a("GET", p)).d, r = await a(m, p, want), after = (await a("GET", p)).d;
  const diff = (w, b, c, k = "") => Object.entries(w).filter(([n]) => n !== "currentPassword").flatMap(([n, v]) => v && typeof v === "object" ? diff(v, b?.[n], c?.[n], k + n + ".") : [`${k}${n}: ${b?.[n]} -> ${c?.[n]}${c?.[n] === v ? "" : "  MISMATCH"}`]);
  console.log(p, r.s, r.s < 300 ? "" : redact(r.d).slice(0, 400));
  diff(want, before, after).forEach((l) => console.log("   ", l));
};
await put("PATCH", "/api/settings", { maxRetryIntervalSec: 15, localOnlyManageScopeBypassEnabled: false, hideAutoCombos: true, wsAuth: true, currentPassword: process.env.INITIAL_PASSWORD });
await put("PUT", "/api/settings/memory", { enabled: false, skillsEnabled: false });
await put("PUT", "/api/settings/cache-config", { semanticCacheEnabled: false });
await put("PATCH", "/api/settings/combo-defaults", { comboDefaults: { strategy: "priority", maxRetries: 0, retryDelayMs: 0, fallbackDelayMs: 0, handoffThreshold: 0.85, handoffModel: "", maxMessagesForSummary: 30, maxComboDepth: 3, trackMetrics: true, reasoningTokenBufferEnabled: true, zeroLatencyOptimizationsEnabled: false } });
await put("PATCH", "/api/resilience", {
  waitForCooldown: { enabled: false, maxRetries: 0, maxRetryWaitSec: 0 }, comboCooldownWait: { enabled: false },
  providerBreaker: { oauth: { failureThreshold: 4, degradationThreshold: 2 }, apikey: { failureThreshold: 4, degradationThreshold: 2 } },
  providerCooldown: { enabled: true }, quotaPreflight: { enabled: true }, requestQueue: { concurrentRequests: 3 },
});
let mismatch = 0;
for (const key of WS.disabledFlags) {
  let r; for (const [m, b] of [["PUT", { key, value: "false" }], ["PATCH", { key, value: "false" }], ["POST", { key, value: "false" }]]) { r = await a(m, "/api/settings/feature-flags", b); if (r.s < 300) break; }
  const f = (await a("GET", "/api/settings/feature-flags")).d.flags?.find((x) => x.key === key);
  if (String(f?.effectiveValue) !== "false") mismatch++;
  console.log("flag", key, r.s, f?.effectiveValue, r.s < 300 ? "" : redact(r.d).slice(0, 200));
}
if (mismatch) { console.error(`bootstrap: ${mismatch} feature flag(s) not disabled`); process.exit(3); }
