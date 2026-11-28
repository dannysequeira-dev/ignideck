// claude-auto engine: native-first execution with checkpoints, policy-gated assisted handoff to an isolated
// OmniRoute session, patch review/apply/revert, and controlled return to native.
// Never reads, copies or proxies Claude subscription credentials. Environment changes apply to the child only.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { runInteractive, run, version } from "../core/proc.mjs";
import { envVar } from "../core/platform.mjs";
import { writeJson, ensureDir, readJson } from "../core/fsx.mjs";
import { redact } from "../core/redact.mjs";
import { loadLocal } from "../core/config.mjs";
import * as S from "./state.mjs";
import { git, getGit, getPolicy, sanitizedCopy, wsRoot, SECRET_PATH } from "./workspace.mjs";
import { capacity, gatewayBase } from "../components/omniroute-client.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "hook.mjs");

export const say = (m, tone = 36) => {
  const color = process.stderr.isTTY && !process.env.NO_COLOR;
  process.stderr.write(`${color ? `\x1b[${tone}m` : ""}[claude-auto]${color ? "\x1b[0m" : ""} ${redact(m)}\n`);
};
export const YELLOW = 33, RED = 31, GREEN = 32;

export function claudeCommand() {
  const o = envVar("CLAUDE_BIN");
  if (o) return /\.(m?js|cjs)$/.test(o) ? [process.execPath, o] : [o];
  return ["claude"];
}

export const interactive = () => !!process.stdin.isTTY && !process.env.CI;

export async function confirm(question) {
  if (!interactive()) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try { return /^(y|yes|s|si|sí)$/i.test((await rl.question(`[claude-auto] ${question} [y/N] `)).trim()); }
  finally { rl.close(); }
}

// Split our own flags from the arguments that go to Claude Code.
export function splitArgs(list, valued = [], switches = []) {
  const o = { rest: [] };
  for (let i = 0; i < list.length; i++) {
    const a = String(list[i]);
    if (valued.includes(a)) o[a.replace(/^--/, "")] = String(list[++i] ?? "");
    else if (switches.includes(a)) o[a.replace(/^--/, "")] = true;
    else o.rest.push(a);
  }
  return o;
}
export const isPrint = (list) => list.some((a) => a === "-p" || a === "--print");

// The installed version of the Claude Code that a routed session would run; null when it cannot be determined.
export function claudeVersion() {
  try { return version("claude"); } catch { return null; }
}

// The gate of every routed execution, on every platform: a passed isolation probe recorded for this OS, CPU
// architecture and installed Claude Code version. A platform that the manifest does not list as validated
// (<os>-<arch>) also needs the owner's explicit opt-in. Native execution does not depend on this.
// `host` exists for tests only.
export function routedPlatformCheck(cfg, host = {}) {
  const { platform = process.platform, arch = process.arch } = host;
  const key = `${platform}-${arch}`;
  const local = loadLocal();
  const probe = local.isolationProbe;
  const refuse = (why) => ({ ok: false, reason: `routed execution is disabled on ${key}: ${why} (docs/known-limitations.md).` });
  const rerun = "Run 'ignideck doctor --isolation-probe'";
  if (!probe) return refuse(`no isolation probe is recorded. ${rerun}`);
  if (probe.passed !== true) return refuse(`the last isolation probe did not pass. ${rerun}`);
  if (probe.platform !== platform || probe.arch !== arch) return refuse(`the isolation probe was recorded on ${probe.platform}-${probe.arch}. ${rerun}`);
  const installed = "claudeVersion" in host ? host.claudeVersion : claudeVersion();
  if (!installed) return refuse("the installed Claude Code version cannot be determined");
  if (probe.claudeVersion !== installed) return refuse(`the isolation probe covers Claude Code ${probe.claudeVersion}, but ${installed} is installed. ${rerun}`);
  const basis = `isolation probe ${probe.at}, Claude Code ${installed}`;
  if (cfg.claudeAuto.routed.validatedPlatforms.includes(key)) return { ok: true, basis: `validated platform; ${basis}` };
  if (local.allowUnvalidatedRoutedPlatform === true) return { ok: true, basis: `owner opt-in; ${basis}` };
  return refuse("this platform is not validated; routing needs the owner opt-in allowUnvalidatedRoutedPlatform=true in the local config");
}

let flagCache;
export function claudeSupportsIsolation(cfg) {
  if (flagCache) return flagCache;
  const [exe, ...pre] = claudeCommand();
  const r = run(exe, [...pre, "--help"], { timeout: 30000 });
  const missing = cfg.claudeAuto.routed.requiredClaudeFlags.filter((f) => !r.stdout.includes(f));
  return (flagCache = missing.length ? { ok: false, reason: `installed Claude Code lacks ${missing.join(", ")}` } : { ok: true });
}

// Variables that choose a model, a model provider or extra request headers, or change how tools are loaded. None is
// inherited by a routed session: a native alias or id set for the user's own sessions must never reach the gateway,
// and CLAUDE_CODE_USE_<provider> would send the session around it.
export const ROUTED_STRIPPED_ENV = /^(ANTHROPIC_(DEFAULT_\w+|MODEL|SMALL_FAST_MODEL\w*|CUSTOM_\w+|BEDROCK_\w+|VERTEX_\w+|FOUNDRY_\w+|AWS_\w+)|CLAUDE_CODE_\w*MODEL\w*|CLAUDE_CODE_USE_\w+|CLAUDE_CODE_EFFORT_LEVEL|ENABLE_TOOL_SEARCH)$/i;
// Every model alias Claude Code resolves through the environment. CLAUDE_CODE_SUBAGENT_MODEL alone is not enough:
// aliases, background tasks and the default model each resolve separately.
export const ROUTED_MODEL_ENV = ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_FABLE_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL"];

// Environment overrides for a routed child (null = remove from the inherited environment).
export function routedEnv(combo, { baseUrl, token, configDir }, parent = process.env) {
  const env = {};
  for (const k of Object.keys(parent)) if (ROUTED_STRIPPED_ENV.test(k)) env[k] = null;
  for (const k of ROUTED_MODEL_ENV) env[k] = combo;
  return {
    ...env, ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_API_KEY: null, CLAUDE_CODE_OAUTH_TOKEN: null,
    ENABLE_TOOL_SEARCH: "false", CLAUDE_CONFIG_DIR: configDir, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_MAX_RETRIES: "2", NO_PROXY: "127.0.0.1,localhost",
  };
}

// The isolation flags of a routed session, shared with the isolation probe so that it tests what really runs.
export function routedArgs(cfg, { mcp, settings, model }) {
  return ["--restricted", "--strict-mcp-config", "--mcp-config", mcp, "--disable-slash-commands", "--tools", cfg.claudeAuto.routed.tools.join(","),
    "--settings", settings, "--permission-mode", "acceptEdits", "--model", model];
}

export function hookSettings(dir, extra = null) {
  const cmd = `node "${HOOK.replace(/\\/g, "/")}"`;
  const h = { hooks: {}, ...(extra ?? {}) };
  for (const ev of ["SessionStart", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "StopFailure", "SessionEnd"]) {
    h.hooks[ev] = [{ hooks: [{ type: "command", command: cmd, timeout: 10 }] }];
  }
  const f = path.join(dir, `${extra ? "routed" : "native"}.settings.json`);
  writeJson(f, h);
  return f;
}

export async function invoke(id, mode, cwd, childEnv, args) {
  const vars = { CLAUDE_AUTO_RUN: id, CLAUDE_AUTO_MODE: mode, CLAUDE_AUTO_EVENTS: path.join(S.runDir(id), "events"), ...childEnv };
  const start = S.now();
  S.update(id, (c) => { c.activeChild = { mode, wrapperPid: process.pid, started: start }; c.mode = mode; c.status = `${mode}-running`; });
  const env = { ...process.env };
  for (const [k, v] of Object.entries(vars)) { if (v == null) delete env[k]; else env[k] = String(v); }
  let code = null;
  try {
    const r = await runInteractive(claudeCommand(), args, { env, cwd });
    code = r.code;
    if (r.error) say(`could not start Claude Code: ${r.error.message}`, RED);
  } finally {
    S.update(id, (c) => { c.activeChild = null; c.lastExit = { mode, code, at: S.now() }; });
    S.sync(id);
    S.settlePending(id);
    // Interrupted = no exit code, a non-zero exit without a StopFailure explaining it, or a session of this child
    // that never reached SessionEnd (killed).
    S.update(id, (c) => {
      const mine = c.sessions.filter((s) => s.mode === mode && S.ticks(s.lastSeen) >= S.ticks(start));
      const failed = c.failures.filter((f) => f.mode === mode && S.ticks(f.at) >= S.ticks(start));
      if (code == null || (code !== 0 && !failed.length) || mine.some((s) => !s.ended)) c.status = `${mode}-interrupted`;
    });
  }
  return start;
}

export async function startRouted(ctx, id, combo, claudeArgs, apply) {
  const { cfg } = ctx;
  // Checked again at the single launch point: an authorization prompt may have waited across a Claude Code upgrade.
  const gate = routedPlatformCheck(cfg);
  if (!gate.ok) {
    S.update(id, (c) => { c.recovery.status = "blocked-platform"; c.recovery.note = gate.reason; });
    throw new Error(`routed execution refused: ${gate.reason}`);
  }
  const c = S.readCheckpoint(id);
  const dir = S.runDir(id);
  const wsDir = path.join(wsRoot(), id);
  const sw = fs.existsSync(wsDir) ? { path: wsDir, files: "reused", skipped: [] } : sanitizedCopy(c.workspace, wsDir);
  const cfgDir = ensureDir(path.join(dir, "routed-config"));   // isolated: no CLAUDE.md, memory, transcripts, plugins or credentials
  const mcp = path.join(dir, "mcp-none.json");
  writeJson(mcp, { mcpServers: {} });
  const settings = hookSettings(dir, {
    permissions: { deny: cfg.claudeAuto.routed.deny, defaultMode: "acceptEdits" },
    attribution: { commit: "", pr: "" }, includeCoAuthoredBy: false, autoMemoryEnabled: false, cleanupPeriodDays: 30,
  });
  const args = [...routedArgs(cfg, { mcp, settings, model: combo }), ...claudeArgs];
  const env = routedEnv(combo, { baseUrl: gatewayBase(cfg), token: ctx.store().get("omniroute.inference"), configDir: cfgDir });
  say(`routed session: combo=${combo}, sanitized workspace=${sw.path} (${sw.files} files; ${sw.skipped.length} withheld), tools=${cfg.claudeAuto.routed.tools.join("/")}, --restricted`);
  S.update(id, (c) => { c.recovery.status = "routed-running"; c.recovery.combo = combo; c.recovery.sanitized = { path: sw.path, withheld: sw.skipped }; });
  const start = await invoke(id, "routed", sw.path, env, args);
  const f = S.failureSince(id, "routed", start);
  // Routed result -> patch against the sanitized baseline (never applied twice).
  git(sw.path, ["add", "-A"]);
  const patch = path.join(dir, "routed.patch");
  git(sw.path, ["diff", "--cached", "--binary", `--output=${patch}`, "HEAD"]);
  const stat = git(sw.path, ["diff", "--cached", "--stat", "HEAD"]).stdout.trim().split(/\r?\n/).filter(Boolean);
  const changed = git(sw.path, ["diff", "--cached", "--name-only", "HEAD"]).stdout.trim().split(/\r?\n/).filter(Boolean);
  const cp = S.update(id, (c) => {
    c.recovery.status = f ? "routed-failed" : c.status === "routed-interrupted" ? "routed-interrupted" : "routed-done";
    c.status = c.recovery.status;
    if (f) c.recovery.routedFailure = f.class;
    c.recovery.patch = { file: patch, files: changed.length, stat: stat.at(-1) ?? "", applied: null };
    if (changed.length) c.milestones.push({ at: S.now(), by: "routed", text: `routed session changed ${changed.length} file(s): ${changed.slice(0, 10).join(", ")}` });
  });
  if (f) say(`routed session ended with ${f.class} (${f.error}). No further provider switching. ${f.detail}`, YELLOW);
  if (!changed.length) { say("routed session made no file changes."); return; }
  say(`routed changes (${changed.length} file(s)): ${stat.at(-1)}`);
  if (cp.journalFaults?.length) { say("journal integrity is not established; routed changes are not applied automatically.", YELLOW); apply = false; }
  if (cp.uncertain.some((u) => u.mode === "routed")) { say("routed session left uncertain operations; review before applying.", YELLOW); apply = false; }
  if (f || cp.status === "routed-interrupted") { say("routed session did not finish cleanly; partial changes are never applied automatically.", YELLOW); apply = false; }
  if (changed.some((p) => SECRET_PATH.test(p))) { say("patch touches secret-like paths; not applied automatically.", YELLOW); apply = false; }
  if (apply || (await confirm(`Apply the routed changes to ${cp.workspace}?`))) applyPatch(id);
  else say(`patch kept, not applied: claude-auto-resume ${id} --apply   (review: git apply --stat "${patch}")`);
}

export function applyPatch(id, revert = false) {
  const c = S.readCheckpoint(id);
  const p = c.recovery.patch;
  if (!p || !fs.existsSync(p.file) || fs.statSync(p.file).size === 0) { say("no routed patch."); return false; }
  if (!revert && p.applied) { say(`already applied at ${p.applied}; not applying twice.`); return false; }
  if (revert && !p.applied) { say("patch was not applied; nothing to revert."); return false; }
  const r = revert ? ["-R"] : [];
  const chk = git(c.workspace, ["apply", "--check", ...r, "--whitespace=nowarn", p.file]);
  if (chk.status !== 0) {
    S.update(id, (c) => { c.recovery.status = "patch-conflict"; });
    say(`patch does not apply cleanly to the current working tree; nothing changed. Patch: ${p.file}\n${chk.stderr.trim()}`, RED);
    return false;
  }
  if (git(c.workspace, ["apply", ...r, "--whitespace=nowarn", p.file]).status !== 0) throw new Error("git apply failed after a successful check.");
  S.update(id, (c) => {
    c.recovery.patch.applied = revert ? null : S.now();
    c.recovery.status = revert ? "routed-reverted" : "routed-applied";
    c.milestones.push({ at: S.now(), by: "claude-auto", text: revert ? "routed changes reverted" : "routed changes applied to the workspace" });
    c.git = getGit(c.workspace);
  });
  say(revert ? "routed changes reverted." : "routed changes applied (working-tree only; nothing staged or committed).", GREEN);
  return true;
}

function rel(ws, s) {
  if (!s) return "";
  const n = s.replace(/\\/g, "/"), w = ws.replace(/\\/g, "/");
  if (n.toLowerCase().startsWith(w.toLowerCase())) return "." + n.slice(w.length);
  if (/^([A-Za-z]:|\/)/.test(n)) return "[path outside the workspace]";
  return n;
}

export function handoffDoc(id, target) {
  const c = S.readCheckpoint(id);
  const ws = c.workspace;
  const op = (o) => `- ${o.tool} (${/^(Bash|PowerShell)$/.test(o.tool) && target === "routed" ? "command withheld" : rel(ws, o.summary)}): ${o.reason}`;
  const L = [`# claude-auto handoff, run ${id}`, "", "Sanitized context: no previous conversation, no credentials, no private configuration.", "",
    "## Task", c.task || "(not recorded; ask the user)", "", "## Completed milestones"];
  L.push(...(c.milestones.length ? c.milestones.map((m) => `- [${m.by}] ${m.text}`) : ["- none recorded"]));
  L.push("", "## Repository state");
  if (c.git?.isRepo) {
    L.push(`- branch ${c.git.branch}, HEAD ${String(c.git.head).slice(0, 12)}`);
    L.push(...(c.git.tracked?.length ? ["- modified tracked files (already contain earlier work; read them before editing):", ...c.git.tracked.map((t) => `  - ${t}`)] : ["- no tracked changes"]));
  }
  if (c.lastConfirmed) L.push(`- last confirmed tool execution: ${c.lastConfirmed.tool} (${c.lastConfirmed.mode}, ok=${c.lastConfirmed.ok})`);
  if (target === "native" && c.recovery.patch) L.push(`- routed session result: ${c.recovery.patch.stat}; applied=${!!c.recovery.patch.applied}`);
  if (c.uncertain.length) {
    L.push("", "## Uncertain operations: DO NOT repeat them blindly", "They may or may not have taken effect. Inspect the files/state first; redo only what is verifiably missing.");
    L.push(...c.uncertain.map(op));
  }
  if (c.journalFaults?.length) {
    L.push("", "## Journal integrity is not established", "Operations may be missing from this document. Inspect the files/state before redoing any work.");
    L.push(...c.journalFaults.slice(0, 20).map((f) => `- ${f.id}: ${f.reason}`));
  }
  L.push("", "## Instructions", "Continue the task from the current state. Do not redo completed milestones. Verify file contents before editing.", "When the task is complete, summarise what changed.");
  const f = path.join(S.runDir(id), `handoff-${target}.md`);
  fs.writeFileSync(f, L.join("\n"), "utf8");
  return f;
}

// Handoff order: persist checkpoint -> live policy -> platform/isolation -> capacity -> authorization -> fresh
// isolated routed session with a sanitized handoff document -> patch.
export async function handoff(ctx, id, { userTriggered = false, yes = false, apply = false, printMode = false } = {}) {
  const { cfg } = ctx;
  let c = S.sync(id);
  if (S.childAlive(c)) { say("a claude-auto child process is still running for this run; not handing off.", RED); return; }
  S.settlePending(id);
  c = S.update(id, (c) => { c.git = getGit(c.workspace); c.status = "native-exhausted"; c.recovery.status = "evaluating"; });
  const block = (s, m) => { S.update(id, (c) => { c.recovery.status = s; c.recovery.note = m; }); say(m, YELLOW); };
  const pol = getPolicy(cfg, c.workspace);
  if (pol.policy === "native-only") return block("blocked-policy", `workspace is native-only (${pol.source}); no routed fallback. After the native limit resets: claude-auto-native ${id}`);
  const plat = routedPlatformCheck(cfg);
  if (!plat.ok) return block("blocked-platform", plat.reason);
  const iso = claudeSupportsIsolation(cfg);
  if (!iso.ok) return block("blocked-platform", `routed isolation unavailable: ${iso.reason}`);
  const combo = pol.combo || cfg.routing.defaultProfile;
  const cap = await capacity(ctx, combo);
  if (!cap.ok) return block("blocked-capacity", `routed fallback unavailable: ${cap.reason}. Retry later: claude-auto-resume ${id}   or wait and: claude-auto-native ${id}`);
  const doc = handoffDoc(id, "routed");
  const unc = S.unsettled(c);
  const auto = pol.policy === "public-fallback" && pol.autoContinue && unc === 0 && (c.recovery.autoHandoffs | 0) < cfg.claudeAuto.maxAutomaticHandoffsPerRun && !userTriggered;
  // confirm-fallback: explicit approval at handoff time (prompt, or claude-auto-resume --yes). public-fallback: also
  // a per-run pre-authorization (claude-auto --yes) or a user-triggered resume; never with uncertain operations.
  let authorized = auto || (yes && userTriggered) || (pol.policy === "public-fallback" && unc === 0 && (yes || userTriggered));
  if (!authorized) {
    say(`handoff document (sanitized, review it): ${doc}`);
    if (interactive()) for (const l of fs.readFileSync(doc, "utf8").split("\n")) process.stderr.write(`  | ${l}\n`);
    authorized = await confirm(`Start an isolated routed session (${combo} via ${cap.providers.join("/")}) with this handoff?`);
  }
  if (!authorized) return block("awaiting-authorization", `routed handoff not authorized. Resume when ready: claude-auto-resume ${id} --yes   (native later: claude-auto-native ${id})`);
  S.update(id, (c) => { if (auto) c.recovery.autoHandoffs = (c.recovery.autoHandoffs | 0) + 1; c.recovery.handoff = { at: S.now(), doc, combo, automatic: auto }; });
  say(`native session concluded; starting a fresh isolated routed session${auto ? " (pre-authorized automatic continuation)" : ""}.`);
  const prompt = fs.readFileSync(doc, "utf8");
  await startRouted(ctx, id, combo, printMode ? ["-p", prompt] : [prompt], apply || auto);
}

const HINTS = {
  rate_limited: "temporary rate limit: wait and retry natively", context_exhausted: "context exhausted: /compact or start a new session",
  max_output_tokens: "output limit: ask to continue", auth_failure: "authentication: run claude auth login", billing_error: "billing error: check the account",
};

export async function afterNative(ctx, id, start, o, printMode) {
  const f = S.failureSince(id, "native", start);
  if (!f) { S.update(id, (c) => { if (c.status === "native-running") c.status = "native-ended"; }); return; }
  S.update(id, (c) => { c.status = `native-${f.class}`; });
  if (f.class !== "subscription_exhausted") {
    say(`native session stopped: ${f.class} (${f.error}). Not a subscription exhaustion; no handoff. ${HINTS[f.class] ?? ""}`, YELLOW);
    return;
  }
  say(`confirmed native subscription limit: ${f.detail}`, YELLOW);
  await handoff(ctx, id, { yes: !!o.yes, apply: !!o.apply, printMode });
}

export { readJson };
