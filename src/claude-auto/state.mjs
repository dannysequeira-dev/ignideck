// claude-auto persistent state: run checkpoints, the hook journal, failure classification and locking.
// No secrets, transcripts or tool output are ever written here.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { paths } from "../core/platform.mjs";
import { ensureDir, readJson, writeJson, withLock } from "../core/fsx.mjs";
import { redact } from "../core/redact.mjs";

export const MUTATING = /^(Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell|mcp__.*)$/;
export const now = () => new Date().toISOString();
export const ticks = (t) => (t ? Date.parse(t) : 0);
export const RUN_ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;

export const stateRoot = () => paths.claudeAuto;
export const runsDir = () => path.join(stateRoot(), "runs");
export const runDir = (id) => path.join(runsDir(), id);
export const policyFile = () => path.join(stateRoot(), "policies.json");
const lockDir = () => path.join(stateRoot(), "locks");

export function init() {
  ensureDir(stateRoot(), { secure: true });
  ensureDir(runsDir());
}

export function lock(name, fn) {
  return withLock(name, fn, { dir: lockDir() });
}

export function readCheckpoint(id) {
  if (!/^[\w-]+$/.test(id ?? "")) return null;
  return readJson(path.join(runDir(id), "checkpoint.json"), null);
}

export function update(id, mutate) {
  return lock(`run-${id}`, () => {
    const file = path.join(runDir(id), "checkpoint.json");
    const c = readJson(file, null);
    if (!c) throw new Error(`claude-auto: no checkpoint for run ${id}`);
    mutate(c);
    c.updated = now();
    writeJson(file, c);
    return c;
  });
}

export function newRun({ workspace, task, origin, policy, git }) {
  init();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const id = `${stamp}-${crypto.randomBytes(3).toString("hex")}`;
  const d = ensureDir(runDir(id));
  ensureDir(path.join(d, "events"));
  // The creation time and sequence number are assigned and published under one lock, so concurrent processes get a
  // single creation order, also within the same millisecond.
  lock("run-create", () => {
    const counter = path.join(stateRoot(), "run-seq.json");
    const seq = (readJson(counter, null)?.seq ?? 0) + 1;
    writeJson(counter, { seq });
    const created = now();
    writeJson(path.join(d, "checkpoint.json"), {
      schema: 1, runId: id, seq, created, updated: created, origin, workspace, platform: process.platform,
      policy: policy.policy, policySource: policy.source, mode: "native", status: "created", simulated: false,
      task: redact(task ?? "", 500), milestones: [], sessions: [], pending: {}, confirmedIds: [], lastConfirmed: null,
      uncertain: [], failures: [], lastFailure: null, toolCount: 0, lastEvent: "", git,
      activeChild: null, recovery: { status: "none", autoHandoffs: 0 },
    });
  });
  return id;
}

// Failure classification. Only a rate_limit/billing error whose text names the subscription usage limit counts
// as exhaustion; a bare 429 / "Rate limit reached" is a temporary rate limit.
const USAGE = /usage limit|hit your (session |weekly |daily |opus |sonnet |fable |)limit|out of (extra )?usage|limit (will )?resets?|resets? (at|in|on) \S|5-hour limit|weekly limit/i;
export function classify(e) {
  const err = String(e.error ?? "");
  const txt = `${e.error_details ?? ""} ${e.last_assistant_message ?? ""}`;
  if (/^(rate_limit|billing_error)$/.test(err)) {
    if (USAGE.test(txt)) return "subscription_exhausted";
    return err === "billing_error" ? "billing_error" : "rate_limited";
  }
  if (err === "max_output_tokens") return "max_output_tokens";
  if (/^(authentication_failed|oauth_org_not_allowed|account_on_hold|cloud_credential_error)$/.test(err)) return "auth_failure";
  if (err === "invalid_request") {
    return /prompt is too long|context (window|length)|too many (input )?tokens|exceeds? .*context/i.test(txt) ? "context_exhausted" : "api_error";
  }
  if (err === "server_error") return "server_error";
  return "api_error";
}

// Fold the hook journal (runs/<id>/events/*.json) into checkpoint.json. Idempotent: lastEvent marks applied files.
export function sync(id) {
  const evDir = path.join(runDir(id), "events");
  update(id, (c) => {
    let files = [];
    try { files = fs.readdirSync(evDir).filter((f) => f.endsWith(".json")).sort(); } catch {}
    for (const f of files.filter((x) => x > (c.lastEvent ?? ""))) {
      let e;
      try { e = JSON.parse(fs.readFileSync(path.join(evDir, f), "utf8")); } catch { c.lastEvent = f; continue; }
      const sid = String(e.session_id ?? "");
      let s = c.sessions.find((x) => x.id === sid);
      if (!s && sid) { s = { id: sid, mode: e.mode, started: e.at }; c.sessions.push(s); }
      if (s) s.lastSeen = e.at;
      const tid = String(e.tool_use_id ?? "");
      switch (e.event) {
        case "SessionStart": if (s) { s.source = String(e.source ?? ""); delete s.ended; delete s.endReason; } break;
        case "PreToolUse":
          if (!c.confirmedIds.includes(tid)) {
            c.pending[tid] = { tool: String(e.tool_name), mutating: MUTATING.test(String(e.tool_name)), summary: String(e.summary ?? ""), at: e.at, session: sid, mode: e.mode };
          }
          break;
        case "PostToolUse":
        case "PostToolUseFailure": {
          const ok = e.event === "PostToolUse";
          c.lastConfirmed = { tool_use_id: tid, tool: String(e.tool_name), ok, at: e.at, mode: e.mode, interrupted: !!e.is_interrupt };
          if (!ok && e.is_interrupt && c.pending[tid]?.mutating) c.uncertain.push({ ...c.pending[tid], tool_use_id: tid, reason: "interrupted during execution" });
          delete c.pending[tid];
          c.confirmedIds = [...c.confirmedIds, tid].slice(-200);
          c.toolCount = (c.toolCount | 0) + 1;
          break;
        }
        case "Stop": if (s) s.lastTurnOk = e.at; break;
        case "StopFailure": {
          const fl = { at: e.at, session: sid, mode: e.mode, error: String(e.error ?? ""), class: classify(e), detail: redact(`${e.error_details ?? ""} | ${e.last_assistant_message ?? ""}`, 200) };
          c.failures.push(fl);
          c.lastFailure = fl;
          break;
        }
        case "SessionEnd": if (s) { s.ended = e.at; s.endReason = String(e.reason ?? ""); } break;
      }
      c.lastEvent = f;
    }
  });
  // Remove applied journal files only after the checkpoint holding them was written.
  const last = readCheckpoint(id).lastEvent;
  try { for (const f of fs.readdirSync(evDir)) if (f.endsWith(".json") && f <= last) fs.rmSync(path.join(evDir, f), { force: true }); } catch {}
  return readCheckpoint(id);
}

// Tool calls started but never confirmed once their process is gone are uncertain: reported, never repeated.
export function settlePending(id) {
  update(id, (c) => {
    for (const [k, op] of Object.entries(c.pending)) {
      if (op.mutating) c.uncertain.push({ ...op, tool_use_id: k, reason: "no completion event (session ended or was interrupted)" });
      delete c.pending[k];
    }
  });
}

export function failureSince(id, mode, start) {
  return (readCheckpoint(id).failures || []).filter((f) => f.mode === mode && ticks(f.at) >= ticks(start)).at(-1) ?? null;
}

export function childAlive(c) {
  const a = c.activeChild;
  if (!a || a.wrapperPid === process.pid) return false;
  try { process.kill(a.wrapperPid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

// Newest first. Run ids only have second resolution plus a random suffix, so they never decide which run is newer:
// the creation time does, then the sequence number. Checkpoints written before `seq` existed count as 0; the id is
// only a last resort that keeps the order stable.
export function newestFirst(a, b) {
  return (ticks(b.created) || 0) - (ticks(a.created) || 0) || (b.seq ?? 0) - (a.seq ?? 0) || String(b.runId).localeCompare(String(a.runId));
}

export function listRuns() {
  init();
  return fs.readdirSync(runsDir()).map((d) => { const c = readCheckpoint(d); return c && { ...c, runId: d }; }).filter(Boolean).sort(newestFirst).map((c) => c.runId);
}
