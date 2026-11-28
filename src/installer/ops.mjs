// Operational commands: status, update, export, secrets, legacy migration.
import fs from "node:fs";
import path from "node:path";
import { paths, home, tildify, detect, isWindows } from "../core/platform.mjs";
import { readJson, writeJson, ensureDir, writeFileAtomic, Backup, withLockAsync } from "../core/fsx.mjs";
import { run, which, version } from "../core/proc.mjs";
import { redact, redactObject } from "../core/redact.mjs";
import { log, clean } from "../core/log.mjs";
import { saveState, saveLocal, loadLocal, CONFIG_SCHEMA, checkPatterns, legacyProtectedPatterns, legacyClaudeAutoModule } from "../core/config.mjs";
import { makeContext, install, VERSION } from "./engine.mjs";
import { readSecretsFile, importSecrets, copyToClipboard } from "../secrets/index.mjs";
import * as OR from "../components/omniroute.mjs";
import { healthy } from "../components/omniroute-client.mjs";
import { graphify, specKit, checkoutCommit } from "../components/tools.mjs";
import { taskObserverDir } from "../components/claude-code.mjs";
import { SECRET_TEXT } from "../claude-auto/workspace.mjs";
import { listRuns, readCheckpoint, policyFile, init as caInit } from "../claude-auto/state.mjs";

export function versionInfo() {
  const ctx = makeContext({ components: [] });
  // `workstation` is kept for scripts written before the rename.
  return { ignideck: VERSION, workstation: VERSION, configSchema: CONFIG_SCHEMA, lock: ctx.lock.generated, node: process.versions.node, platform: `${process.platform}/${process.arch}` };
}

export async function status(opts = {}) {
  const ctx = makeContext(opts);
  const s = ctx.state;
  const runs = (() => { try { return listRuns(); } catch { return []; } })();
  const active = runs.map(readCheckpoint).filter((c) => c?.activeChild).length;
  const info = {
    ignideck: VERSION, platform: `${process.platform}/${process.arch}`, dataDir: tildify(paths.data),
    lastRun: s.run ? `${s.run.id} (${s.run.status})` : "none", lockApplied: s.lockApplied ?? "never",
    components: Object.keys(s.components ?? {}), omniroute: (await healthy(ctx.cfg)) ? "running" : "stopped",
    legacyOmniroute: OR.legacyInstall() ? tildify(OR.legacyInstall()) : "none", claudeAutoRuns: runs.length, claudeAutoActive: active,
  };
  if (opts.json) console.log(JSON.stringify(info, null, 2));
  else for (const [k, v] of Object.entries(info)) console.log(`${k.padEnd(16)} ${Array.isArray(v) ? v.join(", ") || "none" : v}`);
  return info;
}

// Lock drift: what differs between the lock and this machine. Updates are explicit (--apply) and backed up.
export function drift(ctx) {
  const out = [];
  const cv = version("claude");
  if (cv && cv !== ctx.lock.claudeCode.version) out.push({ item: "claude-code", installed: cv, locked: ctx.lock.claudeCode.version, action: "manual (official installer/package manager)" });
  for (const t of [graphify, specKit]) { const d = t.drift(ctx); if (d) out.push({ item: t.name, ...d, action: "uv reinstall" }); }
  const to = ctx.lock.tools["task-observer"];
  if (fs.existsSync(path.join(taskObserverDir(), ".git"))) {
    const head = run("git", ["-C", taskObserverDir(), "rev-parse", "HEAD"]).stdout.trim();
    if (head !== to.commit) out.push({ item: "task-observer", installed: head.slice(0, 12), locked: to.commit.slice(0, 12), action: "checkout" });
  }
  for (const [name, mp] of Object.entries(ctx.lock.plugins)) {
    const d = path.join(paths.data, "marketplaces", name);
    if (!fs.existsSync(path.join(d, ".git"))) continue;
    const head = run("git", ["-C", d, "rev-parse", "HEAD"]).stdout.trim();
    if (head !== mp.commit) out.push({ item: `marketplace ${name}`, installed: head.slice(0, 12), locked: mp.commit.slice(0, 12), action: "checkout + claude plugin update" });
  }
  if (fs.existsSync(OR.composeFile()) && !fs.readFileSync(OR.composeFile(), "utf8").includes(ctx.lock.images.omniroute.index)) {
    out.push({ item: "omniroute image", installed: "other digest", locked: ctx.lock.images.omniroute.index.slice(0, 19), action: "re-render compose; restart with omni-stop/omni-start" });
  }
  return out;
}

export async function update(opts = {}) {
  const ctx = makeContext(opts);
  const d = drift(ctx);
  if (!d.length) { log.ok("Everything matches ignideck.lock.json."); return { changed: [] }; }
  for (const x of d) log.info(`  ${x.item.padEnd(28)} ${String(x.installed).padEnd(14)} -> ${String(x.locked).padEnd(20)} ${x.action}`);
  if (!opts.apply) { log.info("\nNothing changed. Review the lock diff (git log -p ignideck.lock.json), then: ignideck update --apply"); return { changed: [], pending: d }; }
  return withLockAsync("install", async () => {
    const changed = [];
    for (const x of d) {
      if (x.item === "claude-code") { log.warn(`Claude Code is not upgraded automatically. Use the official method: ${(ctx.lock.claudeCode.officialInstall[process.platform] ?? []).join(" | ")}`); continue; }
      if (x.item === "graphify") { await graphify.upgrade(ctx); changed.push(x.item); }
      if (x.item === "spec-kit") { await specKit.upgrade(ctx); changed.push(x.item); }
      if (x.item === "task-observer") { checkoutCommit(ctx.lock.tools["task-observer"].repo, ctx.lock.tools["task-observer"].commit, taskObserverDir()); changed.push(x.item); }
      if (x.item.startsWith("marketplace ")) {
        const name = x.item.split(" ")[1], mp = ctx.lock.plugins[name];
        checkoutCommit(mp.repo, mp.commit, path.join(paths.data, "marketplaces", name));
        for (const p of Object.values(ctx.cfg.plugins).filter((p) => p.marketplace === name)) run("claude", ["plugin", "update", p.plugin], { timeout: 600000 });
        changed.push(x.item);
      }
    }
    // Generated files (compose digest, profiles, shell) are re-rendered by an install pass with backups.
    const r = await install({ ...opts, restart: true, quiet: true });
    ctx.state.lockApplied = ctx.lock.generated;
    saveState({ ...r.ctx.state, lockApplied: ctx.lock.generated });
    log.ok(`Updated: ${changed.join(", ") || "generated files only"}. Revert: check out the previous lock and run ignideck update --apply.`);
    return { changed };
  }, { timeoutMs: 0 });
}

// Sanitized export of THIS machine's Claude Code configuration (for review / building a new manifest).
const SETTINGS_EXPORTABLE = ["env", "enabledPlugins", "extraKnownMarketplaces", "pluginConfigs", "theme", "model", "statusLine", "hooks", "outputStyle"];
export function exportConfig(opts = {}) {
  const claudeDir = paths.claude;
  const settings = readJson(path.join(claudeDir, "settings.json"), {});
  const portable = {}, excluded = [];
  for (const [k, v] of Object.entries(settings)) (SETTINGS_EXPORTABLE.includes(k) ? (portable[k] = v) : excluded.push(k));
  const tild = (o) => JSON.parse(clean(JSON.stringify(o)).replace(/C:\\\\Users\\\\[^\\"]+/gi, "~").replace(/\/(home|Users)\/[^/"]+/g, "~"));
  const plugins = Object.entries(readJson(path.join(claudeDir, "plugins", "installed_plugins.json"), { plugins: {} }).plugins ?? {})
    .map(([id, v]) => ({ id, version: v[0]?.version, commit: v[0]?.gitCommitSha, scope: v[0]?.scope }));
  const marketplaces = Object.entries(readJson(path.join(claudeDir, "plugins", "known_marketplaces.json"), {})).map(([n, m]) => ({ name: n, source: m.source }));
  const skillsDir = path.join(claudeDir, "skills");
  const skills = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== "synced").map((e) => {
    const f = path.join(skillsDir, e.name, "SKILL.md");
    const t = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
    return { name: e.name, license: (/^license:\s*(.+)$/m.exec(t) || [])[1] ?? "not declared", author: (/^\s*author:\s*(.+)$/m.exec(t) || [])[1] ?? "unknown", secretLike: SECRET_TEXT.test(t) };
  }) : [];
  const userJson = readJson(path.join(home(), ".claude.json"), {});
  const mcp = Object.entries(userJson.mcpServers ?? {}).map(([n, s]) => ({ name: n, command: s.command, args: s.args, envKeys: Object.keys(s.env ?? {}) }));
  const instr = path.join(claudeDir, "CLAUDE.md");
  const out = tild(redactObject({
    exported: new Date().toISOString(), platform: detect(), ignideck: VERSION,
    settings: portable, excludedSettingsKeys: excluded,
    plugins, marketplaces, skills, mcpServers: mcp,
    tools: { claude: version("claude"), graphify: version("graphify"), specify: version("specify"), uv: version("uv"), node: process.versions.node, git: version("git") },
    globalInstructions: fs.existsSync(instr) ? { present: true, secretLike: SECRET_TEXT.test(fs.readFileSync(instr, "utf8")), text: redact(fs.readFileSync(instr, "utf8")) } : { present: false },
    neverExported: ["credentials and OAuth tokens", "API keys", "DPAPI blobs", "transcripts/history/projects", "memory", "autoMode environment (project-specific)", "policies.json workspace paths", "Docker volumes", "checkpoint history", "synced skills"],
  }));
  const dir = opts.out ?? path.join(process.cwd(), `ignideck-export-${new Date().toISOString().slice(0, 10)}`);
  ensureDir(dir);
  writeJson(path.join(dir, "export.json"), out);
  log.ok(`Sanitized export written to ${tildify(dir)}/export.json (review before sharing; excluded settings keys: ${excluded.join(", ") || "none"}).`);
  return out;
}

// ---- secrets
export async function secretsCommand(sub, args, opts) {
  const ctx = makeContext({ ...opts, components: [] });
  const store = ctx.store();
  switch (sub) {
    case "import": {
      if (!opts.secretsFile) throw new Error("Usage: ignideck secrets import --secrets-file <path outside the repository>");
      const { vars, warnings } = readSecretsFile(opts.secretsFile);
      warnings.forEach((w) => log.warn(w));
      const r = importSecrets(store, ctx.cfg, vars);
      log.ok(`stored in ${store.backend}: ${r.imported.join(", ") || "nothing"}${r.skipped.length ? `; placeholders skipped: ${r.skipped.join(", ")}` : ""}`);
      if (await healthy(ctx.cfg)) {
        const imp = OR.importProviders(ctx, { only: r.imported });
        process.stdout.write(imp.stdout);
        for (const p of imp.manual) log.warn(`connect ${p} in the dashboard (omni-dashboard); copy its key with: ignideck secrets copy ${ctx.cfg.providers[p].secret}`);
      } else log.info("OmniRoute is not running: provider connections are created by `ignideck omniroute init` (or on the next import while it runs).");
      return r;
    }
    case "list": {
      const names = store.list();
      for (const n of names) console.log(n);
      return names;
    }
    case "copy": {
      const name = args[0];
      const v = name && store.get(name);
      if (!v) throw new Error(`No secret named '${name}'.`);
      if (!copyToClipboard(v)) throw new Error("No clipboard tool available (clip / pbcopy / wl-copy / xclip / xsel).");
      log.ok(`${name} copied to the clipboard. Paste it once, then clear the clipboard.`);
      return true;
    }
    case "delete": {
      if (!args[0]) throw new Error("Usage: ignideck secrets delete <name>");
      store.delete(args[0]);
      log.ok(`deleted ${args[0]}`);
      return true;
    }
    case "rotate": return rotate(ctx, args[0], opts);
    default: throw new Error("Usage: ignideck secrets <import|rotate|list|copy|delete>");
  }
}

async function rotate(ctx, what, opts) {
  const local = loadLocal();
  local.rotations ??= {};
  const last = local.rotations[what];
  const minMs = ctx.cfg.omniroute.rotation.minIntervalHours * 3600e3;
  if (last && Date.now() - Date.parse(last) < minMs && opts.reason !== "compromise") {
    throw new Error(`${what} was rotated at ${last}. Rotation is limited to once per ${ctx.cfg.omniroute.rotation.minIntervalHours}h so it cannot be used to reset usage limits; pass --reason compromise if the credential leaked.`);
  }
  if (what === "gateway" || what?.startsWith("omniroute.")) throw new Error("Gateway storage secrets are not rotatable in place (STORAGE_ENCRYPTION_KEY protects stored provider credentials). Reinstall OmniRoute with a fresh volume instead (docs/troubleshooting.md).");
  if (!(await healthy(ctx.cfg))) throw new Error("OmniRoute must be running (omni-start).");
  if (what === "inference") {
    OR.mintCredential(ctx, "inference", { replace: true });
    OR.omniAdmin(ctx, ["profiles"]);   // moves the allowlist and token cap to the new key, revokes older routed keys
    log.ok("Routed key rotated with the same policy (allowlist, req/min, sessions, token/day cap, budgets). Provider-side quotas are unaffected.");
  } else if (what === "read") {
    OR.mintCredential(ctx, "read", { replace: true });
    log.ok("Read token rotated. Revoke the previous one in the dashboard (Settings → CLI tokens).");
  } else if (Object.values(ctx.cfg.providers).some((p) => p.secret === what)) {
    if (!opts.secretsFile) throw new Error(`Provide the new key with --secrets-file (it is read from the file, never from arguments).`);
    const { vars } = readSecretsFile(opts.secretsFile);
    if (!vars[what]) throw new Error(`${what} not found in the secrets file.`);
    ctx.store().set(what, vars[what]);
    const r = OR.importProviders(ctx, { replace: true, only: [what] });
    process.stdout.write(r.stdout);
    if (r.manual.length) log.warn(`Update the key in the dashboard: ignideck secrets copy ${what}`);
  } else {
    throw new Error("Usage: ignideck secrets rotate <inference|read|GEMINI_API_KEY|GROQ_API_KEY|OPENROUTER_API_KEY> [--reason compromise]");
  }
  local.rotations[what] = new Date().toISOString();
  saveLocal(local);
}

// ---- protected-workspace patterns (machine-local; the versioned manifest ships none)
export function protectCommand(sub = "list", args = [], opts = {}) {
  const ctx = makeContext({ ...opts, components: [] });
  const local = loadLocal();
  const own = checkPatterns(local.protectedPatterns ?? []);
  const p = args[0]?.trim().toLowerCase();
  switch (sub) {
    case "list": {
      const legacy = legacyProtectedPatterns();
      const rows = [...ctx.cfg.claudeAuto.protectedPatterns.map((x) => [x, "manifest"]), ...own.map((x) => [x, "local"]), ...legacy.patterns.map((x) => [x, "legacy (read-only)"])];
      for (const [x, src] of rows) console.log(`${x.padEnd(32)} ${src}`);
      if (!rows.length) log.info("No protected-workspace patterns. Every unclassified workspace is still native-only by default.");
      if (legacy.error) log.warn(`legacy Claude Auto list unreadable (${legacy.error}): every workspace is treated as protected until it is fixed or removed.`);
      return rows;
    }
    case "add": {
      checkPatterns([p ?? ""]);
      if (!own.includes(p)) { local.protectedPatterns = [...own, p]; saveLocal(local); }
      log.ok(`protected: workspaces whose path or origin contains '${p}' are locked to native-only.`);
      return local.protectedPatterns;
    }
    case "remove": {
      if (!own.includes(p)) throw new Error(`'${p}' is not a local pattern (manifest and legacy patterns cannot be removed here).`);
      local.protectedPatterns = own.filter((x) => x !== p);
      saveLocal(local);
      log.ok(`removed '${p}'. Affected workspaces fall back to their policies.json entry or the native-only default.`);
      return local.protectedPatterns;
    }
    default: throw new Error("Usage: ignideck protect <list|add <pattern>|remove <pattern>>");
  }
}

// ---- migration from the validated legacy installation (~/.claude/tools/..., PowerShell modules) on this machine.
export async function migrateLegacy(opts = {}) {
  const legacy = OR.legacyInstall();
  const legacyAuto = path.join(home(), ".claude", "state", "claude-auto", "policies.json");
  const legacyProt = legacyProtectedPatterns();
  if (!legacy && !fs.existsSync(legacyAuto) && !fs.existsSync(legacyClaudeAutoModule())) { log.info("No legacy installation found."); return { migrated: [] }; }
  if (legacyProt.error) throw new Error(`The legacy Claude Auto protection list could not be read (${legacyProt.error}). Fix it or add the names with 'ignideck protect add', then retry.`);
  const ctx = makeContext({ ...opts, components: [] });
  const planned = [];
  if (legacy) planned.push("OmniRoute gateway secrets (omniroute.env) -> secret store", "OmniRoute credentials (keys/*.clixml) -> secret store", "compose project 'omniroute' adopted (same data volume)");
  if (fs.existsSync(legacyAuto)) planned.push("Claude Auto workspace policies -> Ignideck state (run history is not migrated)");
  if (legacyProt.patterns.length) planned.push(`Claude Auto protected-workspace patterns (${legacyProt.patterns.length}) -> local config (machine-local, never committed)`);
  planned.push("PowerShell profile: legacy line commented out, Ignideck block added");
  log.info("Migration plan:\n" + planned.map((p) => `  - ${p}`).join("\n"));
  log.info("Legacy files stay in place; rollback: ignideck rollback (restores the profile) and re-enable the legacy line.");
  if (opts.dryRun) return { planned };
  if (!opts.yes) throw new Error("Re-run with --yes to perform the migration.");
  const store = ctx.store();
  const migrated = [];
  if (legacy) {
    const env = fs.readFileSync(path.join(legacy, "omniroute.env"), "utf8");
    for (const [k, v] of Object.entries(Object.fromEntries(env.split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])))) {
      if (OR.ENV_KEYS.includes(k) && v) { store.set(`omniroute.${k}`, v); migrated.push(`omniroute.${k}`); }
    }
    for (const w of ["inference", "read"]) {
      const f = path.join(legacy, "keys", `${w}.clixml`);
      if (!fs.existsSync(f) || !isWindows) continue;
      const r = run("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::Out.Write([Net.NetworkCredential]::new('', (Import-Clixml -LiteralPath $env:WS_SECRET_FILE)).Password)"], { env: { WS_SECRET_FILE: f } });
      if (r.status === 0 && r.stdout) { store.set(`omniroute.${w}`, r.stdout); migrated.push(`omniroute.${w}`); }
    }
  }
  if (fs.existsSync(legacyAuto)) {
    caInit();
    const cur = readJson(policyFile(), { schema: 1, workspaces: {} });
    const old = readJson(legacyAuto, { workspaces: {} });
    for (const [k, v] of Object.entries(old.workspaces ?? {})) cur.workspaces[k] ??= v;
    writeJson(policyFile(), cur);
    migrated.push(`claude-auto policies (${Object.keys(old.workspaces ?? {}).length})`);
  }
  if (legacyProt.patterns.length) {
    const local = loadLocal();
    local.protectedPatterns = [...new Set([...checkPatterns(local.protectedPatterns ?? []), ...legacyProt.patterns])];
    saveLocal(local);
    migrated.push(`protected-workspace patterns (${legacyProt.patterns.length})`);
  }
  const r = await install({ ...opts, migrateLegacy: true, restart: true });
  return { migrated, ok: r.ok };
}

export { Backup, writeFileAtomic };
