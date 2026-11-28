// Declarative configuration: the versioned manifest (ignideck.config.json), the lock (ignideck.lock.json),
// and the machine-local overrides (<data>/config/local.json, never committed).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, writeJson } from "./fsx.mjs";
import { paths, home, envVar } from "./platform.mjs";
import { checkModels } from "./models.mjs";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CONFIG_SCHEMA = 2;
export const STATE_SCHEMA = 3;

// The pre-rename file names are still read when the current file is absent.
function repoFile(name, legacy) {
  const f = path.join(repoRoot, name);
  const old = path.join(repoRoot, legacy);
  return !fs.existsSync(f) && fs.existsSync(old) ? old : f;
}

export function loadConfig(file = envVar("CONFIG_FILE") || repoFile("ignideck.config.json", "workstation.config.json")) {
  const cfg = migrateConfig(readJson(file));
  validateConfig(cfg);
  return cfg;
}

export function loadLock(file = repoFile("ignideck.lock.json", "workstation.lock.json")) {
  const lock = readJson(file);
  validateLock(lock);
  return lock;
}

export function loadLocal() {
  return readJson(paths.localConfig, { schemaVersion: 1 });
}

export function saveLocal(local) {
  writeJson(paths.localConfig, local);
}

// Config migrations between Ignideck releases: each entry upgrades one schemaVersion.
const configMigrations = {
  // 0 -> 1: early drafts had routing.profiles as model id arrays; nothing else changed.
  0: (c) => ({ ...c, schemaVersion: 1 }),
  // 1 -> 2: Ignideck rename and the native model strategy. A manifest written before the strategy existed keeps it
  // off. Only the old default name and shell markers are renamed; customised values are kept.
  1: (c) => {
    const swap = (v, from, to) => (v === from ? to : v);
    return {
      ...c, schemaVersion: 2, name: swap(c.name, "claude-workstation", "ignideck"),
      claude: { ...c.claude, models: c.claude?.models ?? { enabled: false, default: "opusplan", exploration: "haiku", implementation: "sonnet", architecture: "opus" } },
      shell: c.shell && { ...c.shell, markerBegin: swap(c.shell.markerBegin, LEGACY_MARKERS.begin, "# >>> ignideck >>>"), markerEnd: swap(c.shell.markerEnd, LEGACY_MARKERS.end, "# <<< ignideck <<<") },
    };
  },
};

export const LEGACY_MARKERS = { begin: "# >>> claude-workstation >>>", end: "# <<< claude-workstation <<<" };

export function migrateConfig(cfg) {
  let c = { ...cfg, schemaVersion: cfg.schemaVersion ?? 0 };
  while (c.schemaVersion < CONFIG_SCHEMA) {
    const m = configMigrations[c.schemaVersion];
    if (!m) throw new Error(`No migration from config schema ${c.schemaVersion}.`);
    c = m(c);
  }
  if (c.schemaVersion > CONFIG_SCHEMA) throw new Error(`Config schema ${c.schemaVersion} is newer than this Ignideck (${CONFIG_SCHEMA}). Update the repository.`);
  return c;
}

// Install-state migrations (machine-local).
const stateMigrations = {
  1: (s) => ({ ...s, schemaVersion: 2, managed: s.managed ?? { settings: {}, files: {} } }),
  // 2 -> 3: the native model strategy is on by default only for fresh installations. A machine that installed the
  // Claude Code component earlier must opt in (local config: claude.models.enabled = true).
  2: (s) => ({ ...s, schemaVersion: 3, modelStrategyOptIn: !!s.components?.["claude-code"] }),
};

export function migrateState(s) {
  let x = s ?? { schemaVersion: STATE_SCHEMA, components: {}, runs: [], managed: { settings: {}, files: {} }, modelStrategyOptIn: false };
  while ((x.schemaVersion ?? 1) < STATE_SCHEMA) x = stateMigrations[x.schemaVersion ?? 1](x);
  return x;
}

export function loadState() {
  return migrateState(readJson(paths.installState, null));
}

export function saveState(s) {
  writeJson(paths.installState, s);
}

const fail = (m) => { throw new Error(`ignideck.config.json: ${m}`); };

export function validateConfig(c) {
  if (!c.components?.["claude-code"]) fail("components.claude-code is required");
  try { checkModels(c.claude?.models); } catch (e) { fail(e.message); }
  const models = c.routing?.models ?? {};
  const profiles = c.routing?.profiles ?? {};
  if (Object.keys(profiles).length !== 7) fail(`expected the 7 validated routing profiles, found ${Object.keys(profiles).length}`);
  for (const [name, chain] of Object.entries(profiles)) {
    if (!Array.isArray(chain) || chain.length === 0) fail(`routing profile ${name} is empty`);
    for (const k of chain) if (!models[k]) fail(`routing profile ${name} references unknown model ${k}`);
  }
  for (const [k, id] of Object.entries(models)) {
    const provider = id.split("/")[0];
    const p = c.providers?.[provider];
    if (!p || !p.routed) fail(`model ${k} (${id}) uses provider '${provider}', which is not routed`);
    if (p.freeModelsOnly && !id.endsWith(":free")) fail(`model ${id} must be a :free model`);
    if (/^auto\//.test(id)) fail(`auto/* models are not allowed (${id})`);
  }
  if (c.routing.strategy !== "priority") fail("routing.strategy must be priority");
  if (c.routing.maxRetries !== 0) fail("routing.maxRetries must stay 0 (bounded retries are applied per account by OmniRoute)");
  if (c.omniroute?.bind !== "127.0.0.1") fail("omniroute.bind must be 127.0.0.1 (localhost-only exposure)");
  if (c.omniroute?.billing !== "disabled") fail("omniroute.billing must be disabled");
  if (c.claudeAuto?.defaultPolicy !== "native-only") fail("claudeAuto.defaultPolicy must be native-only");
  try { checkPatterns(c.claudeAuto.protectedPatterns); } catch (e) { fail(`claudeAuto.protectedPatterns: ${e.message}`); }
  if (c.providers?.mistral?.routed || c.providers?.mistral?.egressHost) fail("mistral must stay excluded");
  if (c.providers?.groq?.routed) fail("groq must stay excluded from routing");
  return true;
}

export function validateLock(l) {
  const bad = (m) => { throw new Error(`ignideck.lock.json: ${m}`); };
  if (l.lockVersion !== 1) bad("unsupported lockVersion");
  for (const [n, p] of Object.entries(l.plugins ?? {})) if (!/^[0-9a-f]{40}$/.test(p.commit)) bad(`plugin ${n} must be pinned to a full commit`);
  const to = l.tools?.["task-observer"];
  if (!/^[0-9a-f]{40}$/.test(to?.commit ?? "")) bad("task-observer must be pinned to a full commit");
  const img = l.images?.omniroute;
  if (!/^sha256:[0-9a-f]{64}$/.test(img?.index ?? "")) bad("omniroute image must be pinned by digest");
  for (const [pl, d] of Object.entries(img.platforms ?? {})) if (!/^sha256:[0-9a-f]{64}$/.test(d)) bad(`omniroute ${pl} digest invalid`);
  if (!/^\d+\.\d+\.\d+$/.test(l.claudeCode?.version ?? "")) bad("claudeCode.version must be exact");
  return true;
}

// The native model strategy in effect: manifest, then machine-local overrides (<data>/config/local.json: claude.models).
export function effectiveModels(cfg, state, local = loadLocal()) {
  const override = local.claude?.models ?? {};
  const models = checkModels({ ...cfg.claude.models, ...override });
  const pending = !!state?.modelStrategyOptIn && override.enabled !== true;
  return { ...models, enabled: models.enabled && !pending, optInPending: models.enabled && pending };
}

// Routing profiles resolved to model ids (what OmniRoute receives).
export function resolvedProfiles(cfg) {
  return Object.fromEntries(Object.entries(cfg.routing.profiles).map(([n, ks]) => [n, ks.map((k) => cfg.routing.models[k])]));
}

export function routedModelAllowlist(cfg) {
  return [...new Set(Object.values(resolvedProfiles(cfg)).flat())];
}

export function egressAllowlist(cfg) {
  return Object.values(cfg.providers).map((p) => p.egressHost).filter(Boolean);
}

// Protected-workspace patterns: case-insensitive literal substrings matched against a workspace's path and origin
// URL. A match locks the workspace to native-only. The versioned manifest ships none; real names belong in the
// machine-local config (`ignideck protect add <pattern>`), which is never committed.
export function checkPatterns(list) {
  if (!Array.isArray(list)) throw new Error("must be an array of strings");
  for (const p of list) if (typeof p !== "string" || p.trim().length < 3) throw new Error(`invalid pattern ${JSON.stringify(p)} (at least 3 characters)`);
  return list;
}

// Read-only view of the legacy PowerShell Claude Auto's protected names (`$script:Protected = '(?i)a|b'`), so a
// machine that still has the legacy module keeps its restrictions before and after migration. The legacy file is
// never modified. An unparseable value fails closed (see getPolicy).
export const legacyClaudeAutoModule = () => path.join(home(), ".claude", "tools", "claude-auto", "ClaudeAuto.psm1");
export function legacyProtectedPatterns(file = legacyClaudeAutoModule()) {
  if (!fs.existsSync(file)) return { patterns: [] };
  const m = /^\s*\$script:Protected\s*=\s*'([^']*)'/m.exec(fs.readFileSync(file, "utf8"));
  if (!m) return { patterns: [], error: "no $script:Protected assignment found" };
  const parts = m[1].replace(/^\(\?i\)/, "").split("|").map((s) => s.trim());
  if (!parts.length || parts.some((s) => !/^[A-Za-z0-9 _.-]{3,}$/.test(s))) return { patterns: [], error: "pattern is not a plain alternation of names" };
  return { patterns: parts.map((s) => s.toLowerCase()) };
}

export function protectedPatterns(cfg, local = loadLocal()) {
  const own = checkPatterns(local.protectedPatterns ?? []);
  return [...new Set([...cfg.claudeAuto.protectedPatterns, ...own, ...legacyProtectedPatterns().patterns].map((p) => p.toLowerCase()))];
}
