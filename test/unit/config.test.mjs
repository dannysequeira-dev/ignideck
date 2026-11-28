import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, loadLock, validateConfig, validateLock, resolvedProfiles, routedModelAllowlist, egressAllowlist, migrateConfig } from "../../src/core/config.mjs";

const cfg = loadConfig();
const lock = loadLock();
const clone = (o) => structuredClone(o);

test("manifest reproduces the seven validated routing profiles exactly", () => {
  const H = "gemini/gemini-4-hydrogen", F = "gemini/gemini-3.8-flash", L = "gemini/gemini-3.5-flash-lite";
  const U = "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free", N = "openrouter/nvidia/nemotron-3.5-lightning:free", E = "openrouter/baidu/ernie-5.5-flash-preview:free";
  assert.deepEqual(resolvedProfiles(cfg), {
    "coding-premium": [H, F, U], "coding-balanced": [F, H, U], "coding-fast": [L, N], "reasoning-deep": [H, U],
    "context-large": [H, F, U], "budget-conscious": [L, E], "high-availability": [F, U, E],
  });
  assert.equal(routedModelAllowlist(cfg).length, 6);
  assert.ok(routedModelAllowlist(cfg).every((m) => !m.startsWith("groq/") && !m.startsWith("auto/")));
});

test("egress allowlist: Gemini, Groq (connected), OpenRouter; Mistral excluded", () => {
  assert.deepEqual(egressAllowlist(cfg), ["generativelanguage.googleapis.com", "openrouter.ai", "api.groq.com"]);
});

test("validation rejects weakened security invariants", () => {
  const cases = [
    (c) => { c.providers.groq.routed = true; },
    (c) => { c.providers.mistral.egressHost = "api.mistral.ai"; },
    (c) => { c.routing.models.U = "openrouter/some/paid-model"; },
    (c) => { c.routing.models.H = "auto/best"; },
    (c) => { delete c.routing.profiles["coding-fast"]; },
    (c) => { c.routing.maxRetries = 2; },
    (c) => { c.routing.strategy = "round-robin"; },
    (c) => { c.omniroute.bind = "0.0.0.0"; },
    (c) => { c.omniroute.billing = "enabled"; },
    (c) => { c.claudeAuto.defaultPolicy = "public-fallback"; },
    (c) => { c.claudeAuto.protectedPatterns = [""]; },
    (c) => { c.claudeAuto.protectedPatterns = ["ab"]; },
    (c) => { c.claudeAuto.protectedPatterns = "acme"; },
    (c) => { c.routing.profiles["coding-fast"] = ["L", "Z"]; },
  ];
  for (const mutate of cases) {
    const c = clone(cfg);
    mutate(c);
    assert.throws(() => validateConfig(c), /ignideck.config.json/, mutate.toString());
  }
});

test("lock pins every dependency (commits, digests, exact versions)", () => {
  assert.ok(validateLock(lock));
  for (const bad of [(l) => { l.plugins.ponytail.commit = "main"; }, (l) => { l.images.omniroute.index = "latest"; }, (l) => { l.claudeCode.version = "latest"; }, (l) => { l.tools["task-observer"].commit = "v3"; }]) {
    const l = clone(lock); bad(l);
    assert.throws(() => validateLock(l));
  }
  assert.ok(lock.images.omniroute.platforms["linux/amd64"] && lock.images.omniroute.platforms["linux/arm64"]);
});

test("config migrations upgrade old schemas and refuse newer ones", () => {
  const old = clone(cfg); delete old.schemaVersion;
  assert.equal(migrateConfig(old).schemaVersion, 2);
  assert.throws(() => migrateConfig({ ...clone(cfg), schemaVersion: 99 }), /newer/);
});
