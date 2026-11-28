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
      uncertain: [], failures: [], lastFailure: null, toolCount: 0, lastEvent: "", acked: [], confirmedAts: [], journalFaults: [], git,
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

// The hook journal (runs/<id>/events/*.json) is folded into checkpoint.json. A file is identified by its name and
// acknowledged one by one: its name is written to `acked` in the same atomic checkpoint write as its effects, and only
// acknowledged files are deleted. Filename order is never used to decide what was processed, so events may arrive late
// and in any order; applyEvent compares event times so that an older event does not replace newer state.
const COMPLETED_HISTORY = 200;
const EVENTS = new Set(["SessionStart", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "StopFailure", "SessionEnd"]);
// NO_COMPLETION and UNKNOWN_COMPLETION are settled by a completion event that arrives late.
const NO_COMPLETION = "no completion event (session ended or was interrupted)";
const UNKNOWN_COMPLETION = "started before the remembered completion history (completion unknown)";
const INTERRUPTED = "interrupted during execution";

const newer = (a, b) => ticks(a) >= ticks(b);
const latest = (a, b) => (!a || newer(b, a) ? b : a);

function readEvent(file) {
  const e = JSON.parse(fs.readFileSync(file, "utf8"));
  const tool = /ToolUse/.test(e?.event);
  if (!EVENTS.has(e?.event) || !ticks(e.at) || (tool && !(e.tool_use_id && e.tool_name))) throw new Error("not a journal event");
  return e;
}

function applyEvent(c, e) {
  const sid = String(e.session_id ?? "");
  let s = c.sessions.find((x) => x.id === sid);
  if (!s && sid) { s = { id: sid, mode: e.mode, started: e.at }; c.sessions.push(s); }
  if (s) {
    if (!newer(e.at, s.started)) s.started = e.at;
    s.lastSeen = latest(s.lastSeen, e.at);
  }
  const tid = String(e.tool_use_id ?? "");
  const tool = String(e.tool_name);
  const operation = () => ({ tool, mutating: MUTATING.test(tool), summary: String(e.summary ?? ""), at: e.at, session: sid, mode: e.mode });
  switch (e.event) {
    case "SessionStart":
      if (s && newer(e.at, s.lastStart)) {
        s.lastStart = e.at;
        s.source = String(e.source ?? "");
        if (s.ended && newer(e.at, s.ended)) { delete s.ended; delete s.endReason; }
      }
      break;
    case "PreToolUse": {
      const known = c.uncertain.find((u) => u.tool_use_id === tid);
      if (known) { known.summary ||= String(e.summary ?? ""); break; }
      if (c.confirmedIds.includes(tid)) break;
      // Not newer than a forgotten completion: it may be that completed operation, so it never becomes pending again.
      if (c.confirmedFloor && newer(c.confirmedFloor, e.at)) {
        if (MUTATING.test(tool)) c.uncertain.push({ ...operation(), tool_use_id: tid, reason: UNKNOWN_COMPLETION });
        break;
      }
      c.pending[tid] = operation();
      break;
    }
    case "PostToolUse":
    case "PostToolUseFailure": {
      const ok = e.event === "PostToolUse";
      if (!c.lastConfirmed || newer(e.at, c.lastConfirmed.at)) c.lastConfirmed = { tool_use_id: tid, tool, ok, at: e.at, mode: e.mode, interrupted: !!e.is_interrupt };
      if (c.confirmedIds.includes(tid)) break;
      c.uncertain = c.uncertain.filter((u) => !(u.tool_use_id === tid && (u.reason === NO_COMPLETION || u.reason === UNKNOWN_COMPLETION)));
      // The completion alone names the tool, so this holds even when the start has not been processed yet.
      if (!ok && e.is_interrupt && MUTATING.test(tool) && !c.uncertain.some((u) => u.tool_use_id === tid)) {
        c.uncertain.push({ ...(c.pending[tid] ?? { ...operation(), summary: "" }), tool_use_id: tid, reason: INTERRUPTED });
      }
      delete c.pending[tid];
      c.confirmedIds.push(tid);
      c.confirmedAts.push(e.at);
      while (c.confirmedIds.length > COMPLETED_HISTORY) {
        c.confirmedIds.shift();
        c.confirmedFloor = latest(c.confirmedFloor, c.confirmedAts.shift());
      }
      c.toolCount = (c.toolCount | 0) + 1;
      break;
    }
    case "Stop": if (s) s.lastTurnOk = latest(s.lastTurnOk, e.at); break;
    case "StopFailure": {
      const fl = { at: e.at, session: sid, mode: e.mode, error: String(e.error ?? ""), class: classify(e), detail: redact(`${e.error_details ?? ""} | ${e.last_assistant_message ?? ""}`, 200) };
      if (c.failures.some((f) => ["at", "session", "mode", "error", "detail"].every((k) => f[k] === fl[k]))) break;
      c.failures.push(fl);
      c.failures.sort((a, b) => ticks(a.at) - ticks(b.at));
      c.lastFailure = c.failures.at(-1);
      break;
    }
    case "SessionEnd":
      if (s && newer(e.at, s.lastStart) && newer(e.at, s.ended)) { s.ended = e.at; s.endReason = String(e.reason ?? ""); }
      break;
  }
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

// An unpublished record (*.tmp) is expected only while its writer runs inside an active child. The writer pid is part
// of the name; earlier hook versions used names ending in -<pid>.tmp.
function inFlight(c, name) {
  const pid = Number(/(?:\.(\d+)\.[0-9a-f]{8}|-(\d+))\.tmp$/.exec(name)?.slice(1).find(Boolean));
  return !!c.activeChild && !!pid && processAlive(c.activeChild.wrapperPid) && processAlive(pid);
}

// Safe to repeat and to run concurrently: one run lock covers the read, the write and the cleanup. A crash before the
// write leaves every file unacknowledged; a crash after it leaves acknowledged files that only get deleted.
// `journalFaults` lists what currently prevents the journal from being trusted. It is recomputed on every call, and
// the records concerned are never deleted.
export function sync(id) {
  return lock(`run-${id}`, () => {
    const file = path.join(runDir(id), "checkpoint.json");
    const c = readJson(file, null);
    if (!c) throw new Error(`claude-auto: no checkpoint for run ${id}`);
    const evDir = path.join(runDir(id), "events");
    const faults = [];
    const fault = (name, reason) => faults.push({ id: name, reason });
    let names = null;
    try { names = fs.readdirSync(evDir).sort(); } catch (e) { fault("events", `journal directory unreadable (${e.code})`); }
    // Checkpoints written before per-file acknowledgement have only the `lastEvent` high-water mark. A file at or below
    // it may have been applied or skipped, so it is applied again: applyEvent tolerates replays.
    if (!c.confirmedAts) {
      c.confirmedAts = c.confirmedIds.map(() => c.updated);
      // A full history may already have been truncated, at a point the old format did not record.
      if (c.confirmedIds.length >= COMPLETED_HISTORY) c.confirmedFloor = c.updated;
    }
    // Compaction: names are never reused, so an acknowledgement is only needed while its file exists.
    const present = names && new Set(names);
    const acked = new Set((c.acked ?? []).filter((f) => !present || present.has(f)));
    for (const f of names ?? []) {
      if (f.endsWith(".tmp")) { if (!inFlight(c, f)) fault(f, "event record was never published"); continue; }
      if (!f.endsWith(".json") || acked.has(f)) continue;
      let e;
      try { e = readEvent(path.join(evDir, f)); } catch (err) { fault(f, err.code ? `unreadable event record (${err.code})` : "malformed event record"); continue; }
      applyEvent(c, e);
      acked.add(f);
      if (f > (c.lastEvent ?? "")) c.lastEvent = f;
    }
    if (fs.existsSync(path.join(runDir(id), "hook-errors.log"))) fault("hook-errors.log", "the hook failed to journal at least one event");
    c.acked = [...acked];
    c.journalFaults = faults;
    c.updated = now();
    writeJson(file, c);
    // Only now that effects and acknowledgements are persisted. A file that cannot be deleted stays acknowledged.
    if (names) for (const f of c.acked) { try { fs.rmSync(path.join(evDir, f), { force: true }); } catch {} }
    return c;
  });
}

// What forbids continuing automatically: operations with an unknown outcome, and journal records that may hide one.
export const unsettled = (c) => c.uncertain.length + (c.journalFaults?.length ?? 0);

// Tool calls started but never confirmed once their process is gone are uncertain: reported, never repeated.
export function settlePending(id) {
  update(id, (c) => {
    for (const [k, op] of Object.entries(c.pending)) {
      if (op.mutating) c.uncertain.push({ ...op, tool_use_id: k, reason: NO_COMPLETION });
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
  return processAlive(a.wrapperPid);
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
