// Public claude-auto commands (same names, flags and behaviour as the validated PowerShell module).
import path from "node:path";
import { ensureDir } from "../core/fsx.mjs";
import { redact } from "../core/redact.mjs";
import * as S from "./state.mjs";
import { getWorkspace, getPolicy, setPolicy, getGit, wsKey } from "./workspace.mjs";
import * as E from "./engine.mjs";
import { capacity } from "../components/omniroute-client.mjs";

// --model / --fallback-model would replace the validated routing profile (for example with a native alias).
const UNSAFE_ROUTED = /^(--model|--fallback-model|--add-dir|--dangerously-skip-permissions|--allow-dangerously-skip-permissions|--mcp-config|--strict-mcp-config|--settings|--setting-sources|--plugin-dir|--plugin-url|--tools|--allowed-?tools|--allowedTools|--disallowed-?tools|--agents?|--chrome|--ide|--file|--cloud|--remote-control.*|--bg|--background|--worktree|-w|--tmux|--system-prompt-file|--append-system-prompt-file|--permission-prompt-tool|--teleport|--from-pr|--desktop|--environment)(=.*)?$/;

function findRun(runId, any = false) {
  if (runId) { if (!S.readCheckpoint(runId)) throw new Error(`claude-auto: unknown run '${runId}'.`); return runId; }
  const key = wsKey(getWorkspace());
  const r = S.listRuns().find((d) => any || wsKey(String(S.readCheckpoint(d).workspace)) === key);
  if (!r) throw new Error("claude-auto: no run for this workspace (claude-auto-status --all lists every run).");
  return r;
}

export async function claudeAuto(ctx, argv) {
  const o = E.splitArgs(argv, ["--task", "--simulate-upstream"], ["--yes", "--apply"]);
  const ws = getWorkspace();
  const task = o.task || o.rest.filter((a) => !a.startsWith("-")).at(-1);
  const pol = getPolicy(ctx.cfg, ws);
  const id = S.newRun({ workspace: ws, task, origin: "claude-auto", policy: pol, git: getGit(ws) });
  const dir = S.runDir(id);
  let env = {};
  if (o["simulate-upstream"]) {
    // TEST ONLY: the native child talks to a local mock with a dummy key and its own config dir. The subscription is never touched.
    if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(o["simulate-upstream"])) throw new Error("--simulate-upstream accepts only a loopback URL.");
    env = { ANTHROPIC_BASE_URL: o["simulate-upstream"], ANTHROPIC_API_KEY: "sk-simulated-test", CLAUDE_CODE_OAUTH_TOKEN: null,
      CLAUDE_CONFIG_DIR: ensureDir(path.join(dir, "sim-config")), CLAUDE_CODE_MAX_RETRIES: "0", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
    S.update(id, (c) => { c.simulated = true; });
  }
  E.say(`run ${id} | workspace ${ws} | policy ${pol.policy} (${pol.source})${o["simulate-upstream"] ? " | SIMULATED upstream" : ""}`);
  const start = await E.invoke(id, "native", ws, env, ["--settings", E.hookSettings(dir), ...o.rest]);
  await E.afterNative(ctx, id, start, o, E.isPrint(o.rest));
  const c = S.readCheckpoint(id);
  E.say(`run ${id} status: ${c.status} / recovery: ${c.recovery.status}`);
  return c;
}

export async function claudeAutoStatus(ctx, argv) {
  const o = E.splitArgs(argv, ["--milestone", "--task"], ["--all", "--json"]);
  if (o.all) {
    const rows = S.listRuns().map((d) => { const c = S.readCheckpoint(d); return { run: c.runId, status: c.status, recovery: c.recovery.status, policy: c.policy, simulated: c.simulated, workspace: c.workspace }; });
    if (o.json) return console.log(JSON.stringify(rows, null, 2));
    for (const r of rows) console.log(`${r.run}  ${r.status.padEnd(24)} ${String(r.recovery).padEnd(22)} ${r.policy.padEnd(16)} ${r.simulated ? "SIM " : ""}${r.workspace}`);
    return rows;
  }
  const id = findRun(o.rest[0]);
  let c = S.sync(id);
  if (o.milestone) c = S.update(id, (c) => { c.milestones.push({ at: S.now(), by: "user", text: redact(o.milestone, 300) }); });
  if (o.task) c = S.update(id, (c) => { c.task = redact(o.task, 500); });
  if (o.json) { console.log(JSON.stringify(c, null, 2)); return c; }
  const rows = {
    Run: c.runId, Workspace: c.workspace, Policy: `${c.policy} (${c.policySource})`, Mode: c.mode, Status: c.status, Recovery: c.recovery.status,
    Simulated: c.simulated, Task: c.task, Milestones: c.milestones.length, ToolsConfirmed: c.toolCount, Pending: Object.keys(c.pending).length,
    Uncertain: c.uncertain.length, JournalFaults: (c.journalFaults ?? []).map((f) => `${f.id} (${f.reason})`).join("; "), ActiveChild: S.childAlive(c),
    LastFailure: c.lastFailure ? `${c.lastFailure.class} [${c.lastFailure.mode}] ${c.lastFailure.at}` : "",
    Patch: c.recovery.patch ? `${c.recovery.patch.stat} applied=${!!c.recovery.patch.applied}` : "",
    Sessions: c.sessions.map((s) => `${s.mode}:${s.id}`).join(" "), Checkpoint: path.join(S.runDir(id), "checkpoint.json"),
  };
  for (const [k, v] of Object.entries(rows)) console.log(`${k.padEnd(15)}: ${v}`);
  return c;
}

export async function claudeAutoResume(ctx, argv) {
  const o = E.splitArgs(argv, [], ["--yes", "--apply", "--revert", "--print"]);
  const id = findRun(o.rest[0]);
  const c = S.sync(id);
  if (S.childAlive(c)) { E.say("a child session is still running for this run.", E.RED); return; }
  if (o.revert) return E.applyPatch(id, true);
  if (o.apply && c.recovery.patch && !c.recovery.patch.applied) return E.applyPatch(id);
  const exhausted = c.lastFailure?.class === "subscription_exhausted" && c.lastFailure.mode === "native";
  if (exhausted && ["blocked-policy", "blocked-capacity", "blocked-platform", "awaiting-authorization", "evaluating", "none"].includes(c.recovery.status)) {
    return E.handoff(ctx, id, { userTriggered: true, yes: !!o.yes, apply: !!o.apply, printMode: !!o.print });
  }
  E.say(`nothing to resume for run ${id} (status ${c.status}, recovery ${c.recovery.status}). See claude-auto-status ${id}`);
}

export async function claudeAutoNative(ctx, argv) {
  const o = E.splitArgs(argv, [], ["--apply", "--fresh", "--discard-routed", "--yes"]);
  const first = o.rest[0];
  let id;
  // An argument shaped like a run id names that run: a mistyped id must fail, never fall back to the latest run.
  if (first && (S.RUN_ID.test(first) || (!first.startsWith("-") && S.readCheckpoint(first)))) { o.rest.shift(); id = findRun(first); } else id = findRun();
  let c = S.sync(id);
  if (S.childAlive(c)) { E.say("a child session is still running for this run; stop it first (no tool may be executing).", E.RED); return; }
  S.settlePending(id);
  c = S.readCheckpoint(id);
  const p = c.recovery.patch;
  if (p && p.files && !p.applied) {
    if (o.apply) { E.applyPatch(id); if (!S.readCheckpoint(id).recovery.patch.applied) return; }
    else if (!o["discard-routed"]) { E.say(`routed changes are not applied yet: claude-auto-native ${id} --apply   (or --discard-routed)`, E.YELLOW); return; }
  }
  S.update(id, (c) => { c.git = getGit(c.workspace); });
  const doc = E.handoffDoc(id, "native");
  const prompt = (await import("node:fs")).readFileSync(doc, "utf8");
  const native = c.sessions.filter((s) => s.mode === "native").at(-1);
  const args = ["--settings", E.hookSettings(S.runDir(id))];
  if (native && !o.fresh && !c.simulated) args.push("--resume", native.id);
  const print = E.isPrint(o.rest);
  args.push(...o.rest.filter((a) => a !== "-p" && a !== "--print"));
  args.push(...(print ? ["-p", prompt] : [prompt]));
  S.update(id, (c) => { c.recovery.status = "native-recovery"; });
  E.say(`returning to native Claude${args.includes("--resume") ? ` (resuming native session ${native.id})` : ""} with handoff ${doc}`);
  const start = await E.invoke(id, "native", c.workspace, {}, args);
  const f = S.failureSince(id, "native", start);
  if (f) {
    S.update(id, (c) => { c.recovery.status = `native-recovery-failed:${f.class}`; });
    E.say(`native still unavailable (${f.class}). No automatic switching; retry later with claude-auto-native ${id}`, E.YELLOW);
  } else {
    S.update(id, (c) => { c.recovery.status = "native-recovered"; c.status = "native-ended"; });
    E.say("native recovery complete.", E.GREEN);
  }
}

export async function claudeAutoPolicy(ctx, argv) {
  const { cfg } = ctx;
  const o = E.splitArgs(argv, ["--path", "--combo"], ["--auto-continue", "--no-auto-continue"]);
  const ws = getWorkspace(o.path || process.cwd());
  const next = o.rest[0];
  if (!next) {
    const eff = getPolicy(cfg, ws);
    E.say(`effective policy for ${ws}: ${eff.policy} (autoContinue=${!!eff.autoContinue}, combo=${eff.combo}; ${eff.source})`);
    return eff;
  }
  if (!cfg.claudeAuto.policies.includes(next)) throw new Error(`Policy must be one of: ${cfg.claudeAuto.policies.join(", ")}`);
  const cur = getPolicy(cfg, ws);
  if (cur.locked && next !== "native-only") throw new Error(`claude-auto: ${ws} is confidential (${cur.source}); it stays native-only.`);
  const combo = o.combo || cfg.routing.defaultProfile;
  if (!cfg.routing.profiles[combo]) throw new Error(`Combo must be one of: ${Object.keys(cfg.routing.profiles).join(", ")}`);
  if (o["auto-continue"] && next !== "public-fallback") throw new Error("--auto-continue is only allowed with public-fallback.");
  setPolicy(ws, { policy: next, autoContinue: !!o["auto-continue"], combo });
  E.say(`policy for ${ws}: ${next} (autoContinue=${!!o["auto-continue"]}, combo=${combo})`, E.GREEN);
  return getPolicy(cfg, ws);
}

// Direct routed invocation: same policy gate and isolation as claude-auto handoffs.
export async function claudeRouted(ctx, argv) {
  const { cfg } = ctx;
  const o = E.splitArgs(argv, [], ["--yes", "--apply"]);
  const model = o.rest[0];
  if (!model) throw new Error("Usage: claude-routed <combo> [--yes] [--apply] [claude arguments]. See omni-models.");
  if (!cfg.routing.profiles[model]) throw new Error(`claude-routed: '${model}' is not a validated routing profile (${Object.keys(cfg.routing.profiles).join(", ")}).`);
  const rest = o.rest.slice(1);
  const bad = rest.filter((a) => UNSAFE_ROUTED.test(a) || /^--permission-mode=?bypassPermissions$/.test(a) || a === "bypassPermissions");
  if (bad.length) throw new Error(`claude-routed refused: '${bad.join(" ")}' would bypass routed isolation.`);
  const ws = getWorkspace();
  const pol = getPolicy(cfg, ws);
  if (pol.policy === "native-only") throw new Error(`claude-routed refused: ${ws} is native-only (${pol.source}). Use claude / claude-native, or classify a public workspace with claude-auto-policy.`);
  const plat = E.routedPlatformCheck(cfg);
  if (!plat.ok) throw new Error(`claude-routed refused: ${plat.reason}`);
  const iso = E.claudeSupportsIsolation(cfg);
  if (!iso.ok) throw new Error(`claude-routed refused: ${iso.reason}`);
  const cap = await capacity(ctx, model);
  if (!cap.ok) throw new Error(`claude-routed: ${cap.reason}.`);
  if (pol.policy === "confirm-fallback" && !o.yes && !(await E.confirm(`Send sanitized files of ${ws} to ${model} (${cap.providers.join("/")})?`))) throw new Error("claude-routed: not authorized.");
  const id = S.newRun({ workspace: ws, task: rest.filter((a) => !a.startsWith("-")).at(-1), origin: "claude-routed", policy: pol, git: getGit(ws) });
  E.say(`run ${id} | direct routed | policy ${pol.policy}`);
  await E.startRouted(ctx, id, model, rest, !!o.apply);
  return S.readCheckpoint(id);
}
