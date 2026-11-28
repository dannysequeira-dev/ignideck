import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { sandbox, useSandbox, repo } from "../helpers.mjs";
import { writeFileAtomic, readJson, writeJson, Backup, withLock, acquireLock, secureDir, isOwnerOnly, ensureDir } from "../../src/core/fsx.mjs";

test("atomic write replaces content and leaves no temporary files", () => {
  const sb = sandbox("atomic"); const restore = useSandbox(sb);
  try {
    const f = path.join(sb.data, "x", "a.json");
    writeJson(f, { a: 1 }); writeJson(f, { a: 2 });
    assert.deepEqual(readJson(f), { a: 2 });
    assert.deepEqual(fs.readdirSync(path.dirname(f)), ["a.json"]);
  } finally { restore(); sb.cleanup(); }
});

test("backup restores modified files and removes created ones", () => {
  const sb = sandbox("backup"); const restore = useSandbox(sb);
  try {
    const a = path.join(sb.home, "a.txt"), b = path.join(sb.home, "new", "b.txt");
    fs.writeFileSync(a, "original");
    const bk = new Backup("r1");
    bk.save(a); bk.save(b);
    fs.writeFileSync(a, "changed"); ensureDir(path.dirname(b)); fs.writeFileSync(b, "created");
    bk.restore();
    assert.equal(fs.readFileSync(a, "utf8"), "original");
    assert.ok(!fs.existsSync(b));
  } finally { restore(); sb.cleanup(); }
});

test("lock: a stale lock from a dead process is broken; a live one blocks", () => {
  const sb = sandbox("lock"); const restore = useSandbox(sb);
  try {
    const dir = path.join(sb.data, "locks");
    fs.mkdirSync(path.join(dir, "x.lock"), { recursive: true });
    fs.writeFileSync(path.join(dir, "x.lock", "owner.json"), JSON.stringify({ pid: 2 ** 22 + 12345, host: os.hostname(), at: 0 }));
    assert.equal(withLock("x", () => 42, { dir, timeoutMs: 2000 }), 42);
    const release = acquireLock("y", { dir });
    assert.throws(() => acquireLock("y", { dir, timeoutMs: 100 }), (e) => e.code === "ELOCKED");
    release();
  } finally { restore(); sb.cleanup(); }
});

test("concurrency: 12 processes x 10 locked read-modify-write updates = 120", async () => {
  const sb = sandbox("conc");
  try {
    const counter = path.join(sb.data, "counter.json");
    fs.mkdirSync(sb.data, { recursive: true });
    fs.writeFileSync(counter, JSON.stringify({ n: 0 }));
    const code = `import { withLock, readJson, writeJson } from ${JSON.stringify(new URL("../../src/core/fsx.mjs", import.meta.url).href)};
      for (let i = 0; i < 10; i++) withLock("counter", () => { const c = readJson(${JSON.stringify(counter)}); c.n++; writeJson(${JSON.stringify(counter)}, c); }, { timeoutMs: 60000 });`;
    await Promise.all(Array.from({ length: 12 }, () => new Promise((res, rej) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", code], { env: sb.env, cwd: repo, stdio: "inherit" });
      p.on("exit", (c) => (c === 0 ? res() : rej(new Error(`exit ${c}`))));
    })));
    assert.equal(readJson(counter).n, 120);
    assert.deepEqual(fs.readdirSync(sb.data).filter((f) => f.endsWith(".tmp")), []);
  } finally { sb.cleanup(); }
});

test("secureDir makes a directory owner-only", () => {
  const sb = sandbox("perm"); const restore = useSandbox(sb);
  try {
    const d = ensureDir(path.join(sb.data, "secret-dir"));
    secureDir(d);
    assert.ok(isOwnerOnly(d));
    if (process.platform !== "win32") assert.equal(fs.statSync(d).mode & 0o777, 0o700);
  } finally { restore(); sb.cleanup(); }
});

test("[mocked] a transient error while discarding a losing lock candidate means 'still contended', not a crash", (t) => {
  const sb = sandbox("lock-discard"); const restore = useSandbox(sb);
  try {
    const dir = path.join(sb.data, "l");
    const release = acquireLock("x", { dir });
    const real = fs.rmSync;
    let injected = 0;
    t.mock.method(fs, "rmSync", (p, o) => {
      if (String(p).includes(".new-")) { injected++; throw Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" }); }
      return real(p, o);
    });
    assert.throws(() => acquireLock("x", { dir, timeoutMs: 0 }), { code: "ELOCKED" });
    t.mock.restoreAll();
    assert.ok(injected > 0);
    release();
    acquireLock("x", { dir, timeoutMs: 0 })();
  } finally { t.mock.restoreAll(); restore(); sb.cleanup(); }
});
