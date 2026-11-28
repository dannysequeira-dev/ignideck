// Filesystem primitives: atomic writes, owner-only permissions, cross-process locks and backups.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { isWindows, paths } from "./platform.mjs";
import { run } from "./proc.mjs";

export function ensureDir(p, { secure = false } = {}) {
  const existed = fs.existsSync(p);
  fs.mkdirSync(p, { recursive: true });
  if (secure && !existed) secureDir(p);
  return p;
}

const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
export const sleepSync = (ms) => Atomics.wait(sleepBuf, 0, 0, ms);

// Write to a temporary file in the same directory, flush, then rename over the target (atomic on one volume).
// Windows can refuse the rename briefly while another process reads the file: retry.
export function writeFileAtomic(file, data, { mode } = {}) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const fd = fs.openSync(tmp, "w", mode ?? 0o644);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      break;
    } catch (e) {
      if (i >= 40 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) {
        try { fs.rmSync(tmp, { force: true }); } catch {}
        throw e;
      }
      sleepSync(25 + i * 5);
    }
  }
  if (mode !== undefined && !isWindows) fs.chmodSync(file, mode);
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw new Error(`Invalid JSON in ${file}: ${e.message}`);
  }
}

export function writeJson(file, obj, opts) {
  writeFileAtomic(file, JSON.stringify(obj, null, 2) + "\n", opts);
}

// Absolute System32 paths: Git Bash / MSYS put coreutils `whoami` ahead of the Windows tool on PATH.
const sys32 = (exe) => path.join(process.env.SystemRoot || "C:\\Windows", "System32", exe);

let cachedSid;
function currentSid() {
  if (cachedSid) return cachedSid;
  const r = run(sys32("whoami.exe"), ["/user", "/fo", "csv", "/nh"]);
  const m = /"(S-1-[\d-]+)"/.exec(r.stdout);
  if (!m) throw new Error("Could not determine the current Windows user SID.");
  return (cachedSid = m[1]);
}

// Owner-only access. Windows: explicit ACL for the current user, inheritance removed. Unix: 0700.
export function secureDir(p) {
  if (isWindows) {
    const r = run(sys32("icacls.exe"), [p, "/inheritance:r", "/grant:r", `*${currentSid()}:(OI)(CI)F`, "/q"]);
    if (r.status !== 0) throw new Error(`icacls failed on ${p}`);
  } else {
    fs.chmodSync(p, 0o700);
  }
}

export function secureFile(p) {
  if (isWindows) {
    const r = run(sys32("icacls.exe"), [p, "/inheritance:r", "/grant:r", `*${currentSid()}:F`, "/q"]);
    if (r.status !== 0) throw new Error(`icacls failed on ${p}`);
  } else {
    fs.chmodSync(p, 0o600);
  }
}

// Returns true when only the owner can access p (Unix mode check; Windows ACL inspection).
export function isOwnerOnly(p) {
  if (isWindows) {
    const r = run(sys32("icacls.exe"), [p]);
    if (r.status !== 0) return false;
    const lines = r.stdout.split(/\r?\n/).map((l) => l.replace(p, "").trim()).filter((l) => l && !/^Successfully/.test(l));
    return lines.length > 0 && lines.every((l) => !/\(I\)/.test(l)) && !/Everyone|BUILTIN\\Users|Authenticated Users/i.test(r.stdout);
  }
  return (fs.statSync(p).mode & 0o077) === 0;
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

// Cross-process lock: mkdir is atomic on every supported platform. The owner file records pid and host; a lock
// whose owner process is gone (same host) is broken safely by renaming it away first.
export function withLock(name, fn, opts) {
  const release = acquireLock(name, opts);
  try {
    return fn();
  } finally {
    release();
  }
}

export async function withLockAsync(name, fn, opts) {
  const release = acquireLock(name, opts);
  try {
    return await fn();
  } finally {
    release();
  }
}

// Windows: a lock directory that another process is renaming/deleting can make mkdir/rename fail with
// ENOENT/EPERM/EACCES and owner.json unreadable for a moment. All of these mean "contended": retry.
const CONTENDED = new Set(["EEXIST", "ENOENT", "EPERM", "EACCES", "EBUSY", "ENOTEMPTY"]);

function readOwner(lock) {
  try { return JSON.parse(fs.readFileSync(path.join(lock, "owner.json"), "utf8")); } catch { return null; }
}

// Atomic creation WITH the owner record: build <lock>.new-* containing owner.json, then rename it into place.
// rename() onto an existing non-empty directory fails on every platform, so exactly one creator wins.
function tryCreate(lock, owner) {
  const tmp = `${lock}.new-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(tmp, "owner.json"), JSON.stringify(owner));
  try {
    fs.renameSync(tmp, lock);
    return true;
  } catch (e) {
    discard(tmp);
    if (!CONTENDED.has(e.code)) throw e;
    return false;
  }
}

// Removing a losing candidate can hit the same transient Windows errors. It is not the lock, so failing to delete it
// leaves at most an unused directory and must never abort the wait for the lock.
function discard(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 10 }); }
  catch (e) { if (!CONTENDED.has(e.code)) throw e; }
}

function removeDir(p) {
  const grave = `${p}.gone-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  for (let i = 0; i < 100; i++) {
    try { fs.renameSync(p, grave); fs.rmSync(grave, { recursive: true, force: true }); return true; }
    catch (e) { if (e.code === "ENOENT") return false; if (!CONTENDED.has(e.code)) throw e; sleepSync(10 + i); }
  }
  return false;
}

const isStale = (lock, owner) => (owner ? owner.host === os.hostname() && !pidAlive(owner.pid) : safeAge(lock) > 10000);

// Breaking a stale lock is serialized by a second lock and re-verified under it: the owner record must be the
// same one judged stale. A dead owner can never release, and other breakers are excluded, so the lock cannot be
// replaced between the re-check and the removal (no check-then-act race).
function breakStale(lock, judged) {
  const brk = lock + ".break";
  const me = { pid: process.pid, host: os.hostname(), at: Date.now(), token: crypto.randomBytes(8).toString("hex") };
  if (!tryCreate(brk, me)) {
    const bo = readOwner(brk);
    if (!bo ? safeAge(brk) > 30000 : (bo.host === os.hostname() && !pidAlive(bo.pid)) || Date.now() - bo.at > 30000) removeDir(brk);
    return;
  }
  try {
    const again = readOwner(lock);
    const same = judged ? again?.token === judged.token : !again;
    if (same && isStale(lock, again)) removeDir(lock);
  } finally {
    removeDir(brk);
  }
}

export function acquireLock(name, { timeoutMs = 15000, dir = paths.locks } = {}) {
  ensureDir(dir);
  const lock = path.join(dir, `${name.replace(/[^\w.-]/g, "_")}.lock`);
  const me = { pid: process.pid, host: os.hostname(), at: Date.now(), token: crypto.randomBytes(8).toString("hex") };
  const deadline = Date.now() + timeoutMs;
  for (let i = 0; ; i++) {
    if (tryCreate(lock, me)) break;
    const owner = readOwner(lock);
    if (isStale(lock, owner)) { breakStale(lock, owner); continue; }
    if (Date.now() >= deadline) {
      const err = new Error(`Lock '${name}' is held by pid ${owner?.pid ?? "?"}${timeoutMs ? " (timed out)" : ""}.`);
      err.code = "ELOCKED";
      throw err;
    }
    sleepSync(5 + Math.min(i, 20) * 2 + Math.floor(Math.random() * 5));
  }
  // Release only our own lock (token check), renaming first so the name is free even while a delete is pending.
  return () => {
    if (readOwner(lock)?.token === me.token) removeDir(lock);
  };
}

function safeAge(p) {
  try { return Date.now() - fs.statSync(p).mtimeMs; } catch { return 0; }
}

export function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function fileHash(file) {
  try { return sha256(fs.readFileSync(file)); } catch { return null; }
}

// Backup session: records the original state of every file before it is modified, so a rollback can restore
// it exactly (including deleting files that did not exist before).
export class Backup {
  constructor(runId, root = paths.backups) {
    this.dir = path.join(root, runId);
    this.manifestFile = path.join(this.dir, "manifest.json");
    this.manifest = readJson(this.manifestFile, { runId, created: new Date().toISOString(), entries: [] });
  }
  save(file) {
    const abs = path.resolve(file);
    if (this.manifest.entries.some((e) => e.path === abs)) return;
    ensureDir(this.dir, { secure: true });
    const entry = { path: abs, existed: fs.existsSync(abs) };
    if (entry.existed && fs.statSync(abs).isFile()) {
      entry.copy = `${this.manifest.entries.length}-${path.basename(abs)}`;
      fs.copyFileSync(abs, path.join(this.dir, entry.copy));
      entry.hash = fileHash(abs);
    }
    this.manifest.entries.push(entry);
    writeJson(this.manifestFile, this.manifest);
  }
  restore() {
    const done = [];
    for (const e of [...this.manifest.entries].reverse()) {
      if (e.existed && e.copy) {
        ensureDir(path.dirname(e.path));
        fs.copyFileSync(path.join(this.dir, e.copy), e.path);
        done.push(`restored ${e.path}`);
      } else if (!e.existed && fs.existsSync(e.path)) {
        fs.rmSync(e.path, { recursive: true, force: true });
        done.push(`removed ${e.path}`);
      }
    }
    this.manifest.restored = new Date().toISOString();
    writeJson(this.manifestFile, this.manifest);
    return done;
  }
}
