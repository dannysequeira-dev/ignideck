// Hook journal durability: events are acknowledged one by one, never by filename order. Interleavings and crashes are
// injected at exact filesystem calls; no test depends on timing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { sandbox, useSandbox, repo } from "../helpers.mjs";
import * as S from "../../src/claude-auto/state.mjs";
import { handoffDoc } from "../../src/claude-auto/engine.mjs";

const HOOK = path.join(repo, "src", "claude-auto", "hook.mjs");
const STATE = pathToFileURL(path.join(repo, "src", "claude-auto", "state.mjs")).href;

function withRun(fn) {
  return async (t) => {
    const sb = sandbox("journal"); const restore = useSandbox(sb);
    try {
      const id = S.newRun({ workspace: sb.root, task: "t", origin: "test", policy: { policy: "native-only", source: "default" }, git: { isRepo: false } });
      await fn({ t, sb, id, dir: S.runDir(id), events: path.join(S.runDir(id), "events") });
    } finally { restore(); sb.cleanup(); }
  };
}

const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
// The filename carries `n`, so a smaller `n` is an older event that sorts first.
const nameOf = (n, tag = "a") => `${String(n).padStart(15, "0")}-${tag}.json`;
function publish(run, n, event, extra = {}, tag = event) {
  const f = path.join(run.events, nameOf(n, tag));
  fs.writeFileSync(f, JSON.stringify({ at: at(n), mode: "native", event, session_id: "s1", ...extra }));
  return f;
}
const pre = (run, n, tid, tool = "Bash") => publish(run, n, "PreToolUse", { tool_use_id: tid, tool_name: tool, summary: `cmd ${tid}` }, `pre-${tid}`);
const post = (run, n, tid, tool = "Bash") => publish(run, n, "PostToolUse", { tool_use_id: tid, tool_name: tool }, `post-${tid}`);
const fail = (run, n, tid, extra = {}) => publish(run, n, "PostToolUseFailure", { tool_use_id: tid, tool_name: "Bash", ...extra }, `fail-${tid}`);
const journal = (run) => fs.readdirSync(run.events).sort();
const stable = (c) => { const { updated, acked, ...rest } = c; return rest; };

function node(sb, script, { input, env = {} } = {}) {
  return new Promise((resolve) => {
    // Not run from inside the sandbox: Windows can hold a just-exited process's working directory and block cleanup.
    const p = spawn(process.execPath, script, { cwd: repo, env: { ...sb.env, ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, out }));
    p.stdin.end(input ?? "");
  });
}
const evaluate = (sb, body) => node(sb, ["--input-type=module", "-e", `import fs from "node:fs"; const S = await import(${JSON.stringify(STATE)});\n${body}`]);

test("an older event published after a newer one was processed is applied, not deleted", withRun((run) => {
  pre(run, 20, "b", "Write");
  S.sync(run.id);
  pre(run, 10, "a");
  const c = S.sync(run.id);
  assert.deepEqual(Object.keys(c.pending).sort(), ["a", "b"]);
  assert.deepEqual(journal(run), []);
}));

test("an event published between checkpoint persistence and cleanup survives and is applied", withRun((run) => {
  pre(run, 20, "b");
  const rename = fs.renameSync;
  let injected = false;
  run.t.mock.method(fs, "renameSync", (from, to) => {
    rename(from, to);
    if (!injected && path.basename(to) === "checkpoint.json") { injected = true; pre(run, 10, "a"); }
  });
  S.sync(run.id);
  run.t.mock.restoreAll();
  assert.ok(injected);
  assert.deepEqual(journal(run), [nameOf(10, "pre-a")], "only the acknowledged file was deleted");
  assert.deepEqual(Object.keys(S.sync(run.id).pending).sort(), ["a", "b"]);
}));

test("a crash before checkpoint persistence loses nothing", withRun(async (run) => {
  pre(run, 1, "a"); post(run, 2, "a"); pre(run, 3, "b");
  const before = journal(run);
  const r = await evaluate(run.sb, `const rename = fs.renameSync;
    fs.renameSync = (a, b) => { if (String(b).endsWith("checkpoint.json")) process.exit(9); return rename(a, b); };
    S.sync(${JSON.stringify(run.id)});`);
  assert.equal(r.code, 9, r.out);
  assert.deepEqual(journal(run), before);
  assert.equal(S.readCheckpoint(run.id).toolCount, 0);
  const c = S.sync(run.id); // also breaks the lock the dead process left behind
  assert.equal(c.toolCount, 1);
  assert.deepEqual(Object.keys(c.pending), ["b"]);
}));

test("a crash after checkpoint persistence and before cleanup applies nothing twice", withRun(async (run) => {
  pre(run, 1, "a"); post(run, 2, "a");
  publish(run, 3, "StopFailure", { error: "server_error" });
  fail(run, 4, "b", { is_interrupt: true });
  const before = journal(run);
  const r = await evaluate(run.sb, `const rm = fs.rmSync;
    fs.rmSync = (p, o) => { if (String(p).endsWith(".json")) process.exit(9); return rm(p, o); };
    S.sync(${JSON.stringify(run.id)});`);
  assert.equal(r.code, 9, r.out);
  assert.deepEqual(journal(run), before);
  const persisted = S.readCheckpoint(run.id);
  assert.deepEqual([...persisted.acked].sort(), before, "acknowledgement is persisted together with the state");
  const c = S.sync(run.id);
  assert.deepEqual(stable(c), stable(persisted));
  assert.deepEqual(journal(run), []);
}));

test("a journal file that cannot be deleted stays acknowledged; metadata is compacted once it is gone", withRun((run) => {
  for (let i = 0; i < 300; i++) { pre(run, 2 * i + 1, `t${i}`); post(run, 2 * i + 2, `t${i}`); }
  run.t.mock.method(fs, "rmSync", () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); });
  const first = S.sync(run.id);
  assert.equal(S.sync(run.id).toolCount, 300);
  assert.equal(S.sync(run.id).acked.length, 600);
  run.t.mock.restoreAll();
  S.sync(run.id);
  const c = S.sync(run.id);
  assert.deepEqual(journal(run), []);
  assert.deepEqual(c.acked, []);
  assert.deepEqual(stable(c), stable(first));
  assert.equal(c.confirmedIds.length, 200);
  assert.equal(c.confirmedAts.length, 200);
}));

test("late PreToolUse and PostToolUse events never resurrect a completed operation", withRun((run) => {
  post(run, 11, "a");
  S.sync(run.id);
  pre(run, 10, "a");
  let c = S.sync(run.id);
  assert.deepEqual(c.pending, {});
  assert.deepEqual(c.uncertain, []);
  // A completion that arrives after its operation was settled as uncertain resolves it.
  pre(run, 12, "b");
  S.sync(run.id);
  S.settlePending(run.id);
  assert.equal(S.readCheckpoint(run.id).uncertain.length, 1);
  post(run, 13, "b");
  c = S.sync(run.id);
  assert.deepEqual(c.uncertain, []);
  assert.equal(c.toolCount, 2);
  assert.equal(c.lastConfirmed.tool_use_id, "b");
  post(run, 5, "older");
  assert.equal(S.sync(run.id).lastConfirmed.tool_use_id, "b", "an older completion does not replace a newer one");
}));

test("a PreToolUse older than the compacted completion history is reported as uncertain, never pending", withRun((run) => {
  for (let i = 0; i < 205; i++) post(run, 100 + i, `t${i}`);
  S.sync(run.id);
  pre(run, 99, "t0"); // completed, but its id is no longer remembered
  const c = S.sync(run.id);
  assert.deepEqual(c.pending, {});
  assert.deepEqual(c.uncertain.map((u) => u.tool_use_id), ["t0"]);
}));

test("an interrupted mutation is uncertain even when its failure is processed before its start", withRun((run) => {
  fail(run, 11, "a", { is_interrupt: true });
  S.sync(run.id);
  pre(run, 10, "a");
  const c = S.sync(run.id);
  assert.deepEqual(c.pending, {});
  assert.equal(c.uncertain.length, 1);
  assert.equal(c.uncertain[0].summary, "cmd a");
  S.settlePending(run.id);
  assert.equal(S.readCheckpoint(run.id).uncertain.length, 1);
}));

test("late failure and session lifecycle events do not replace newer state", withRun((run) => {
  publish(run, 20, "StopFailure", { error: "rate_limit", last_assistant_message: "Claude AI usage limit reached" });
  publish(run, 30, "SessionStart", { source: "resume" });
  publish(run, 40, "SessionEnd", { reason: "exit" });
  publish(run, 41, "Stop");
  S.sync(run.id);
  publish(run, 5, "StopFailure", { error: "server_error" });
  publish(run, 6, "SessionStart", { source: "startup" });
  publish(run, 7, "SessionEnd", { reason: "old" });
  publish(run, 8, "Stop");
  let c = S.sync(run.id);
  assert.equal(c.lastFailure.class, "subscription_exhausted");
  assert.deepEqual(c.failures.map((f) => f.class), ["server_error", "subscription_exhausted"]);
  assert.equal(S.failureSince(run.id, "native", at(0)).class, "subscription_exhausted");
  const s = c.sessions[0];
  assert.deepEqual([s.source, s.ended, s.endReason, s.lastTurnOk, s.lastSeen, s.started], ["resume", at(40), "exit", at(41), at(41), at(5)]);
  // A resumed session is open again, also when the earlier end is processed after the later start.
  publish(run, 60, "SessionStart", { source: "resume" });
  S.sync(run.id);
  publish(run, 50, "SessionEnd", { reason: "between" });
  c = S.sync(run.id);
  assert.equal(c.sessions[0].ended, undefined);
}));

test("existing checkpoints: leftover and late files at or below the old high-water mark are replayed safely", withRun((run) => {
  // The exact pre-acknowledgement shape after a crash between persistence and cleanup, plus one skipped late event.
  pre(run, 1, "a"); post(run, 2, "a"); pre(run, 3, "b");
  publish(run, 4, "StopFailure", { error: "server_error" });
  S.sync(run.id);
  S.settlePending(run.id);
  const c0 = S.readCheckpoint(run.id);
  delete c0.acked; delete c0.confirmedAts; delete c0.confirmedFloor; delete c0.journalFaults;
  c0.lastEvent = nameOf(4, "StopFailure");
  fs.writeFileSync(path.join(run.dir, "checkpoint.json"), JSON.stringify(c0));
  pre(run, 1, "a"); post(run, 2, "a"); pre(run, 3, "b");
  publish(run, 4, "StopFailure", { error: "server_error" });
  pre(run, 0, "lost"); // never applied by the old code
  const c = S.sync(run.id);
  assert.equal(c.schema, 1);
  assert.equal(c.toolCount, c0.toolCount);
  assert.deepEqual(c.failures, c0.failures);
  assert.deepEqual(c.uncertain, c0.uncertain);
  assert.deepEqual(Object.keys(c.pending), ["lost"]);
  assert.equal(c.lastEvent, c0.lastEvent);
}));

test("existing checkpoints with a truncated completion history never resurrect a forgotten operation", withRun((run) => {
  S.update(run.id, (c) => { c.confirmedIds = Array.from({ length: 200 }, (_, i) => `old${i}`); delete c.confirmedAts; });
  pre(run, 1, "forgotten");
  const c = S.sync(run.id);
  assert.deepEqual(c.pending, {});
  assert.deepEqual(c.uncertain.map((u) => u.tool_use_id), ["forgotten"]);
}));

test("malformed and unreadable records are kept, reported once, and cleared only when resolved", withRun((run) => {
  const bad = { "1-torn.json": "{\"at\":", "2-empty.json": "", "3-null.json": "null", "4-unknown.json": JSON.stringify({ at: at(1), event: "Other" }),
    "5-noid.json": JSON.stringify({ at: at(1), event: "PreToolUse", tool_name: "Bash" }) };
  for (const [f, text] of Object.entries(bad)) fs.writeFileSync(path.join(run.events, f), text);
  fs.mkdirSync(path.join(run.events, "6-unreadable.json"));
  post(run, 7, "ok");
  let c = S.sync(run.id);
  c = S.sync(run.id);
  assert.equal(c.toolCount, 1, "valid events are still applied");
  assert.deepEqual(journal(run), [...Object.keys(bad), "6-unreadable.json"].sort());
  assert.deepEqual(c.journalFaults.map((f) => f.id).sort(), journal(run));
  assert.match(fs.readFileSync(handoffDoc(run.id, "routed"), "utf8"), /Journal integrity is not established/);
  // A record that becomes readable is applied; a record the owner removes stops being reported.
  fs.writeFileSync(path.join(run.events, "1-torn.json"), JSON.stringify({ at: at(8), mode: "native", event: "PostToolUse", tool_use_id: "late", tool_name: "Read" }));
  for (const f of journal(run).filter((f) => f !== "1-torn.json")) fs.rmSync(path.join(run.events, f), { recursive: true });
  c = S.sync(run.id);
  assert.equal(c.toolCount, 2);
  assert.deepEqual(c.journalFaults, []);
}));

test("unpublished records and hook errors break integrity; an in-flight write of a running child does not", withRun((run) => {
  const tmp = path.join(run.events, `${nameOf(1)}.${process.pid}.0123abcd.tmp`);
  fs.writeFileSync(tmp, "{");
  S.update(run.id, (c) => { c.activeChild = { mode: "native", wrapperPid: process.pid }; });
  assert.deepEqual(S.sync(run.id).journalFaults, []);
  S.update(run.id, (c) => { c.activeChild = null; });
  assert.equal(S.sync(run.id).journalFaults.length, 1);
  assert.ok(fs.existsSync(tmp));
  fs.rmSync(tmp);
  fs.writeFileSync(path.join(run.dir, "hook-errors.log"), "x\n");
  assert.deepEqual(S.sync(run.id).journalFaults.map((f) => f.id), ["hook-errors.log"]);
}));

test("a missing journal directory is an integrity fault", withRun((run) => {
  fs.rmSync(run.events, { recursive: true });
  assert.deepEqual(S.sync(run.id).journalFaults.map((f) => f.id), ["events"]);
}));

test("concurrent hook writers and concurrent synchronizers apply every event exactly as many times as published", withRun(async (run) => {
  const env = { CLAUDE_AUTO_RUN: run.id, CLAUDE_AUTO_MODE: "native", CLAUDE_AUTO_EVENTS: run.events };
  const writers = 24;
  const hooks = Array.from({ length: writers }, (_, i) => node(run.sb, [HOOK], { env, input: JSON.stringify({ hook_event_name: "PostToolUse", session_id: "s1", tool_name: "Read", tool_use_id: `w${i}` }) }));
  let writing = true;
  const done = Promise.all(hooks).finally(() => (writing = false));
  const syncers = Array.from({ length: 3 }, () => evaluate(run.sb, `for (let i = 0; i < 25; i++) S.sync(${JSON.stringify(run.id)});`));
  while (writing) { S.sync(run.id); await new Promise((r) => setImmediate(r)); }
  for (const r of [...(await done), ...(await Promise.all(syncers))]) assert.equal(r.code, 0, r.out);
  const c = S.sync(run.id);
  assert.equal(c.toolCount, writers);
  assert.deepEqual([...c.confirmedIds].sort(), Array.from({ length: writers }, (_, i) => `w${i}`).sort());
  assert.deepEqual(c.journalFaults, []);
  assert.deepEqual(journal(run), []);
}));

test("concurrent synchronization of one backlog and repeated synchronization never duplicate state", withRun(async (run) => {
  for (let i = 0; i < 40; i++) { pre(run, 2 * i + 1, `t${i}`); post(run, 2 * i + 2, `t${i}`); }
  publish(run, 100, "StopFailure", { error: "server_error" });
  fail(run, 101, "x", { is_interrupt: true });
  const results = await Promise.all(Array.from({ length: 6 }, () => evaluate(run.sb, `S.sync(${JSON.stringify(run.id)});`)));
  for (const r of results) assert.equal(r.code, 0, r.out);
  const c = S.sync(run.id);
  assert.deepEqual([c.toolCount, c.failures.length, c.uncertain.length], [41, 1, 1]);
  assert.deepEqual(stable(S.sync(run.id)), stable(c));
  assert.deepEqual(journal(run), []);
}));
