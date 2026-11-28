// Installer engine: plan -> (dry run | apply with journal + backup) -> validate -> sanitized report.
// Idempotent: every step checks before acting. Resumable: completed steps are journaled after each step.
// Recoverable: every file is backed up before modification; a failed run is rolled back unless --no-rollback.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { paths, detect, tildify, envVar } from "../core/platform.mjs";
import { Backup, withLockAsync, ensureDir, writeFileAtomic } from "../core/fsx.mjs";
import { loadConfig, loadLock, loadLocal, loadState, saveState } from "../core/config.mjs";
import { log, setLogFile, clean } from "../core/log.mjs";
import { openStore } from "../secrets/index.mjs";
import { component as claudeCode } from "../components/claude-code.mjs";
import { plugins, graphify, specKit, taskObserver, userSkills } from "../components/tools.mjs";
import { prerequisites, secrets, omniroute, claudeAuto } from "../components/system.mjs";
import { shell } from "../components/shell.mjs";

export const REGISTRY = [prerequisites, secrets, claudeCode, plugins, graphify, specKit, taskObserver, userSkills, omniroute, claudeAuto, shell];
const byName = Object.fromEntries(REGISTRY.map((c) => [c.name, c]));
export const VERSION = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

export function makeContext(opts = {}) {
  const cfg = loadConfig(opts.configFile);
  const lock = loadLock(opts.lockFile);
  let store;
  const enabled = selectComponents(cfg, opts);
  return {
    cfg, lock, opts, enabled, local: loadLocal(), state: loadState(), facts: {},
    report: { notes: [], warnings: [], manual: [], steps: [] },
    store: () => (store ??= openStore(cfg, opts.secretBackend)),
  };
}

export function selectComponents(cfg, opts) {
  const names = REGISTRY.map((c) => c.name);
  for (const n of [...(opts.components ?? []), ...(opts.skip ?? [])]) if (!names.includes(n)) throw new Error(`Unknown component '${n}'. Known: ${names.join(", ")}`);
  let list = opts.components?.length ? opts.components : names.filter((n) => cfg.components[n]?.enabled);
  if (opts.skillsSource && !list.includes("user-skills")) list = [...list, "user-skills"];
  list = list.filter((n) => !(opts.skip ?? []).includes(n));
  for (const n of names) if (cfg.components[n]?.required && !list.includes(n) && !(opts.skip ?? []).includes(n)) list.unshift(n);
  return names.filter((n) => list.includes(n));
}

export function plan(ctx) {
  const out = [];
  for (const name of ctx.enabled) {
    for (const s of byName[name].plan(ctx)) {
      let c;
      try { c = s.check(); } catch (e) { c = { needed: false, blocker: `check failed: ${e.message}` }; }
      out.push({ component: name, step: s, ...c });
    }
  }
  return out;
}

function printPlan(entries, ctx) {
  log.info(`Plan (${ctx.opts.dryRun ? "dry run" : "apply"}${ctx.opts.offline ? ", offline" : ""}) for ${process.platform}/${process.arch}:`);
  for (const e of entries) {
    const mark = e.blocker ? "BLOCKED" : e.manual ? "MANUAL " : e.needed ? (ctx.opts.offline && e.step.network ? "DEFER  " : "APPLY  ") : "ok     ";
    log.info(`  ${mark} ${e.step.title}${e.detail ? ` — ${e.detail}` : ""}${e.blocker ? `\n          ${e.blocker}` : ""}`);
  }
}

const failAt = () => (process.env.NODE_ENV === "test" ? envVar("TEST_FAIL_AT") : undefined);

export async function install(opts = {}) {
  const ctx = makeContext(opts);
  if (!opts.dryRun) { ensureDir(paths.data, { secure: true }); setLogFile(path.join(paths.logs, "install.log")); }
  const entries = plan(ctx);
  printPlan(entries, ctx);
  const blockers = entries.filter((e) => e.blocker);
  for (const e of entries.filter((x) => x.manual)) ctx.report.manual.push(e.manual);
  if (opts.dryRun) { writeReport(ctx, "dry-run", entries); return { ok: blockers.length === 0, ctx, entries }; }
  if (blockers.length) {
    for (const b of blockers) log.error(b.blocker);
    writeReport(ctx, "blocked", entries);
    return { ok: false, ctx, entries };
  }
  return withLockAsync("install", () => applyPlan(ctx, entries), { timeoutMs: 0 }).catch((e) => {
    if (e.code === "ELOCKED") { log.error("Another Ignideck operation is running; try again when it finishes."); return { ok: false, ctx }; }
    throw e;
  });
}

async function applyPlan(ctx, entries) {
  const { opts, state } = ctx;
  const prev = state.run;
  if (prev && ["running", "failed"].includes(prev.status) && !opts.resume && !opts.restart) {
    log.error(`A previous installation (${prev.id}) did not finish (${prev.status}). Use --resume to continue it, --restart to start over, or 'ignideck rollback'.`);
    return { ok: false, ctx };
  }
  const resuming = opts.resume && prev && ["running", "failed"].includes(prev.status);
  const run = resuming ? prev : { id: `${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}-${crypto.randomBytes(3).toString("hex")}`, started: new Date().toISOString(), completed: [] };
  run.status = "running";
  // Ownership records as they were before this run, restored together with the files on rollback.
  run.managedBefore ??= structuredClone(state.managed);
  run.components = ctx.enabled;
  state.run = run;
  state.runs = [...(state.runs ?? []).filter((r) => r.id !== run.id), { id: run.id, started: run.started }].slice(-20);
  saveState(state);
  ctx.backup = new Backup(run.id);
  log.step(`${resuming ? "Resuming" : "Starting"} installation ${run.id}`);
  try {
    for (const e of entries) {
      const sid = e.step.id;
      if (run.completed.includes(sid)) { ctx.report.steps.push({ id: sid, result: "already done (resumed)" }); continue; }
      if (!e.needed || e.manual) { run.completed.push(sid); ctx.report.steps.push({ id: sid, result: e.detail ?? "ok" }); continue; }
      if (opts.offline && e.step.network) { ctx.report.manual.push(`deferred (offline): ${e.step.title}`); ctx.report.steps.push({ id: sid, result: "deferred (offline)" }); continue; }
      log.step(e.step.title);
      if (failAt() === sid) throw new Error(`simulated failure at ${sid}`);
      const res = await e.step.apply();
      run.completed.push(sid);
      ctx.report.steps.push({ id: sid, result: res ?? "done" });
      for (const c of new Set([e.component])) state.components[c] = { ...(state.components[c] ?? {}), installedAt: new Date().toISOString(), ignideck: VERSION };
      saveState(state);   // journal after each step (resume point)
      log.ok(`${sid}: ${res ?? "done"}`);
    }
    run.status = "completed";
    run.finished = new Date().toISOString();
    state.lockApplied = ctx.lock.generated;
    saveState(state);
  } catch (err) {
    log.error(`${err.message}`);
    run.status = "failed";
    run.error = clean(err.message);
    saveState(state);
    if (!opts.noRollback) {
      log.step("Rolling back this run's changes");
      for (const r of ctx.backup.restore()) log.info(`  ${r}`);
      run.status = "rolled-back";
      // Ownership records for files that were restored are no longer valid.
      state.managed = structuredClone(run.managedBefore);
      saveState(state);
    } else {
      log.warn(`Partial installation kept. Continue with: ignideck install --resume   (or: ignideck rollback)`);
    }
    writeReport(ctx, run.status, entries);
    return { ok: false, ctx, error: err };
  }
  const checks = await doctorChecks(ctx);
  ctx.report.validation = checks;
  writeReport(ctx, "completed", entries);
  const bad = checks.filter((c) => !c.ok && c.severity === "error");
  return { ok: bad.length === 0, ctx, checks };
}

export async function doctorChecks(ctx) {
  const out = [];
  for (const name of REGISTRY.map((c) => c.name)) {
    const c = byName[name];
    if (!c.doctor) continue;
    if (!ctx.enabled.includes(name) && !["prerequisites"].includes(name)) continue;
    try { out.push(...(await c.doctor(ctx))); } catch (e) { out.push({ check: `${name}.doctor`, ok: false, detail: e.message, severity: "warn" }); }
  }
  return out;
}

export function writeReport(ctx, status, entries = []) {
  const p = detect();
  const L = [`# Ignideck installation report`, "", `- status: ${status}`, `- ignideck: ${VERSION}`, `- platform: ${p.os}/${p.arch}${p.distro ? ` (${p.distro.id}, ${p.distro.family})` : ""}, shell ${p.shell}, node ${p.node}`,
    `- run: ${ctx.state.run?.id ?? "-"}`, `- components: ${ctx.enabled.join(", ")}`, "", "## Steps"];
  const res = new Map(ctx.report.steps.map((s) => [s.id, s.result]));
  for (const e of entries) L.push(`- ${e.step.id}: ${res.get(e.step.id) ?? (e.blocker ? `BLOCKED: ${e.blocker}` : e.detail ?? "")}`);
  if (ctx.report.validation) { L.push("", "## Validation"); for (const c of ctx.report.validation) L.push(`- [${c.ok ? "ok" : c.severity === "info" ? "info" : "FAIL"}] ${c.check}: ${c.detail}`); }
  if (ctx.report.warnings.length) { L.push("", "## Warnings"); L.push(...ctx.report.warnings.map((w) => `- ${w}`)); }
  if (ctx.report.manual.length) { L.push("", "## Manual steps"); L.push(...[...new Set(ctx.report.manual)].map((m) => `- ${m}`)); }
  if (ctx.report.notes.length) { L.push("", "## Notes"); L.push(...ctx.report.notes.map((n) => `- ${n}`)); }
  L.push("", "Claude subscription sign-in is independent: run `claude auth login` on this machine (never exported).");
  const text = clean(L.join("\n")) + "\n";
  if (!ctx.opts.dryRun || ctx.opts.reportFile) {
    const f = ctx.opts.reportFile ?? path.join(paths.logs, `install-${ctx.state.run?.id ?? "plan"}.md`);
    ensureDir(path.dirname(f));
    writeFileAtomic(f, text);
    log.info(`\nReport: ${tildify(f)}`);
  }
  if (!ctx.opts.quiet) process.stdout.write("\n" + text);
  return text;
}

export function rollback(opts = {}) {
  const ctx = makeContext({ ...opts, components: [] });
  const id = opts.run ?? ctx.state.run?.id;
  if (!id) throw new Error("No installation run to roll back.");
  const b = new Backup(id);
  if (!fs.existsSync(b.manifestFile)) throw new Error(`No backup for run ${id}.`);
  if (b.manifest.restored && !opts.force) throw new Error(`Run ${id} was already rolled back at ${b.manifest.restored}.`);
  const done = b.restore();
  for (const d of done) log.info(`  ${d}`);
  if (ctx.state.run?.id === id) {
    ctx.state.run.status = "rolled-back";
    if (ctx.state.run.managedBefore) ctx.state.managed = structuredClone(ctx.state.run.managedBefore);
    saveState(ctx.state);
  }
  log.ok(`Rolled back run ${id} (${done.length} change(s)).`);
  return done;
}

export async function uninstall(opts = {}) {
  const ctx = makeContext(opts);
  return withLockAsync("install", async () => {
    const id = `uninstall-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}`;
    ctx.backup = new Backup(id);
    const out = [];
    for (const c of [...REGISTRY].reverse()) {
      if (!c.uninstall || !ctx.enabled.includes(c.name)) continue;
      for (const r of await c.uninstall(ctx)) { out.push(`${c.name}: ${r}`); log.info(`  ${c.name}: ${r}`); }
    }
    if (opts.purge) {
      for (const d of [paths.tools, path.join(paths.data, "marketplaces"), path.join(paths.data, "claude")]) fs.rmSync(d, { recursive: true, force: true });
      out.push("generated tools removed (--purge); secrets, Claude Auto state and backups kept");
    }
    ctx.state.components = {};
    saveState(ctx.state);
    log.ok(`Uninstalled. Backup of modified files: ${tildify(ctx.backup.dir)}. Claude Code, its login and plugins' caches were not touched.`);
    return out;
  }, { timeoutMs: 0 });
}
