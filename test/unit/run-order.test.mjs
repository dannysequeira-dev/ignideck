// "Latest run" selection follows creation order, never the run id: ids have second resolution plus a random suffix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { sandbox, useSandbox, ws, wsAsync, syntheticRepo, lastRun, runOf, checkpoint, readJson, repo } from "../helpers.mjs";
import * as S from "../../src/claude-auto/state.mjs";
import { getWorkspace } from "../../src/claude-auto/workspace.mjs";

const create = (workspace, task) => S.newRun({ workspace, task, origin: "test", policy: { policy: "native-only", source: "default" }, git: { isRepo: false } });
const file = (id) => path.join(S.runDir(id), "checkpoint.json");

// Runs `fn` with the clock stopped (one second, one millisecond) and run-id suffixes handed out in descending order:
// the worst case for any ordering derived from the id.
function sameInstant(t, fn) {
  const RealDate = Date, at = RealDate.parse("2026-01-02T03:04:05.678Z");
  const random = crypto.randomBytes;
  let next = 0xffffff;
  t.mock.method(crypto, "randomBytes", (n, ...rest) => (n === 3 ? Buffer.from((next--).toString(16), "hex") : random(n, ...rest)));
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [at])); }
    static now() { return at; }
  };
  try { return fn(); } finally { globalThis.Date = RealDate; t.mock.restoreAll(); }
}

test("runs created in the same millisecond: status, resume and native all select the one created last", (t) => {
  const sb = sandbox("order-same"); const restore = useSandbox(sb);
  try {
    const r = syntheticRepo(sb);
    const wsPath = getWorkspace(r);
    const ids = sameInstant(t, () => ["one", "two", "three"].map((task) => create(wsPath, task)));
    assert.equal(new Set(ids.map((id) => id.slice(0, 15))).size, 1, "same second");
    assert.equal(new Set(ids.map((id) => S.readCheckpoint(id).created)).size, 1, "same millisecond");
    assert.deepEqual([...ids].sort().reverse(), ids, "id order is the reverse of creation order");
    assert.deepEqual(S.listRuns(), [...ids].reverse());
    assert.equal(lastRun(sb).runId, ids[2]);

    const status = ws(["run", "claude-auto-status", "--json"], sb, { cwd: r });
    assert.equal(JSON.parse(status.stdout).runId, ids[2], status.out);
    assert.match(ws(["run", "claude-auto-resume"], sb, { cwd: r }).out, new RegExp(`nothing to resume for run ${ids[2]} `));
    const all = ws(["run", "claude-auto-status", "--all", "--json"], sb, { cwd: r });
    assert.deepEqual(JSON.parse(all.stdout).map((x) => x.run), [...ids].reverse());
    const native = ws(["run", "claude-auto-native", "-p"], sb, { cwd: r, env: { FAKE_CLAUDE_NATIVE: "ok" } });
    assert.equal(native.code, 0, native.out);
    assert.deepEqual(ids.map((id) => checkpoint(sb, id).recovery.status), ["none", "none", "native-recovered"]);
  } finally { restore(); sb.cleanup(); }
});

test("checkpoints written before the sequence number existed keep their ids, their content and their creation order", (t) => {
  const sb = sandbox("order-legacy"); const restore = useSandbox(sb);
  try {
    const r = syntheticRepo(sb);
    const wsPath = getWorkspace(r);
    // The exact pre-`seq` shape, in one second, with id order opposite to creation order.
    const legacy = [["20260102-030405-ffffff", "2026-01-02T03:04:05.100Z"], ["20260102-030405-000000", "2026-01-02T03:04:05.900Z"]].map(([id, created]) => {
      const donor = create(wsPath, "legacy");
      const c = { ...S.readCheckpoint(donor), runId: id, created, updated: created };
      delete c.seq;
      fs.rmSync(S.runDir(donor), { recursive: true, force: true });
      fs.mkdirSync(path.join(S.runDir(id), "events"), { recursive: true });
      fs.writeFileSync(file(id), JSON.stringify(c));
      return id;
    });
    const before = legacy.map((id) => fs.readFileSync(file(id), "utf8"));
    assert.deepEqual(S.listRuns(), [legacy[1], legacy[0]]);
    assert.deepEqual(legacy.map((id) => fs.readFileSync(file(id), "utf8")), before, "listing rewrites nothing");

    const fresh = create(wsPath, "new");
    assert.deepEqual(S.listRuns(), [fresh, legacy[1], legacy[0]]);
    // An explicit id still selects an older run.
    const status = ws(["run", "claude-auto-status", legacy[0], "--json"], sb, { cwd: r });
    assert.equal(JSON.parse(status.stdout).runId, legacy[0], status.out);
    const updated = S.update(legacy[0], (c) => { c.task = "touched"; });
    assert.equal(updated.seq, undefined);
    assert.deepEqual(S.listRuns(), [fresh, legacy[1], legacy[0]], "updating a run does not make it the latest");
  } finally { restore(); sb.cleanup(); }
});

test("a mistyped run id is refused and never replaced by the latest run", () => {
  const sb = sandbox("order-typo"); const restore = useSandbox(sb);
  try {
    const r = syntheticRepo(sb);
    const id = create(getWorkspace(r), "keep");
    const before = fs.readFileSync(file(id), "utf8");
    for (const command of ["claude-auto-status", "claude-auto-resume", "claude-auto-native"]) {
      const out = ws(["run", command, "20260102-030405-abcdef"], sb, { cwd: r });
      assert.notEqual(out.code, 0, command);
      assert.match(out.out, /unknown run '20260102-030405-abcdef'/, command);
    }
    assert.equal(fs.readFileSync(file(id), "utf8"), before);
  } finally { restore(); sb.cleanup(); }
});

test("concurrent processes creating runs get one consistent creation order", async () => {
  const sb = sandbox("order-concurrent"); const restore = useSandbox(sb);
  try {
    const state = pathToFileURL(path.join(repo, "src", "claude-auto", "state.mjs")).href;
    const script = `const S = await import(${JSON.stringify(state)});
      const ids = [];
      for (let i = 0; i < 8; i++) ids.push(S.newRun({ workspace: "w", task: "t", origin: "test", policy: { policy: "native-only" }, git: {} }));
      process.stdout.write(JSON.stringify(ids));`;
    const writer = () => new Promise((resolve, reject) => {
      // Not run from inside the sandbox: Windows can hold a just-exited process's working directory and block cleanup.
      const p = spawn(process.execPath, ["--input-type=module", "-e", script], { cwd: repo, env: sb.env });
      let out = "", err = "";
      p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
    });
    const perProcess = await Promise.all(Array.from({ length: 4 }, writer));
    const listed = S.listRuns();
    assert.equal(listed.length, 32);
    const runs = listed.map((id) => S.readCheckpoint(id));
    assert.deepEqual(runs.map((c) => c.seq), Array.from({ length: 32 }, (_, i) => 32 - i), "unique, gapless, newest first");
    for (const ids of perProcess) assert.deepEqual(listed.filter((id) => ids.includes(id)), [...ids].reverse(), "each writer's own order is preserved");
  } finally { restore(); sb.cleanup(); }
});

test("concurrent claude-auto executions each report and complete their own run", async () => {
  const sb = sandbox("order-exec");
  try {
    const r = syntheticRepo(sb);
    const tasks = ["alpha", "beta", "gamma"];
    const results = await Promise.all(tasks.map((task) => wsAsync(["run", "claude-auto", "--task", task, "-p", "x"], sb, { cwd: r, env: { FAKE_CLAUDE_NATIVE: "ok" } })));
    const runs = results.map((res) => { assert.equal(res.code, 0, res.out); return runOf(sb, res.out); });
    assert.deepEqual(runs.map((c) => c.task), tasks);
    assert.deepEqual(runs.map((c) => c.status), tasks.map(() => "native-ended"));
    assert.equal(new Set(runs.map((c) => c.runId)).size, 3);
    assert.equal(lastRun(sb).seq, Math.max(...runs.map((c) => c.seq)));
    assert.equal(readJson(path.join(sb.data, "state", "claude-auto", "run-seq.json")).seq, 3);
  } finally { sb.cleanup(); }
});
