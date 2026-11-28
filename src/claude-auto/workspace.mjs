// Workspace identity, privacy policy and the sanitized copy used by routed sessions.
import fs from "node:fs";
import path from "node:path";
import { run } from "../core/proc.mjs";
import { readJson, writeJson, ensureDir, secureDir } from "../core/fsx.mjs";
import { policyFile, init, lock, now } from "./state.mjs";
import { paths } from "../core/platform.mjs";
import { protectedPatterns, legacyProtectedPatterns } from "../core/config.mjs";

export const SECRET_PATH = /(^|\/)(\.env(\..*)?|[^/]*\.(pem|key|p12|pfx|clixml|kdbx|keystore|jks|tfvars)|id_(rsa|ed25519|ecdsa|dsa)(\.pub)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|credentials(\.[^/]*)?|secrets?(\.[^/]*)?|\.aws\/.*|\.ssh\/.*)$/i;
export const SECRET_TEXT = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-(ant|proj|or)-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAIza[0-9A-Za-z_-]{35}\b|\bAKIA[0-9A-Z]{16}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}|\bgsk_[A-Za-z0-9]{40,}/;

export function git(cwd, args, opts = {}) {
  return run("git", ["-C", cwd, "-c", "core.quotepath=false", ...args], opts);
}

export function getWorkspace(p = process.cwd()) {
  const r = git(p, ["rev-parse", "--show-toplevel"]);
  const top = r.status === 0 && r.stdout.trim() ? r.stdout.trim() : path.resolve(p);
  return path.resolve(top).replace(/[\\/]+$/, "");
}

// Policy key: case-insensitive where the filesystem usually is (Windows, macOS).
export function wsKey(ws) {
  const k = ws.replace(/\\/g, "/");
  return process.platform === "linux" ? k : k.toLowerCase();
}

export function protectedRegex(cfg) {
  const list = protectedPatterns(cfg);
  if (!list.length) return /(?!)/;   // nothing protected by name; the native-only default still applies
  return new RegExp(list.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
}

export function getPolicy(cfg, ws) {
  const locked = (source) => ({ policy: "native-only", autoContinue: false, combo: cfg.routing.defaultProfile, source, locked: true });
  const legacy = legacyProtectedPatterns();
  if (legacy.error) return locked(`protected: the legacy Claude Auto protection list could not be read (${legacy.error}); failing closed`);
  let re;
  try { re = protectedRegex(cfg); } catch (e) { return locked(`protected: the local protectedPatterns are invalid (${e.message}); failing closed`); }
  const origin = git(ws, ["remote", "get-url", "origin"]).stdout.trim();
  if (re.test(`${ws} ${origin}`)) return locked("protected (path or origin matches a protected-workspace pattern)");
  const all = readJson(policyFile(), null);
  const p = all?.workspaces?.[wsKey(ws)];
  if (p) return { ...p, source: "policies.json" };
  return { policy: cfg.claudeAuto.defaultPolicy, autoContinue: false, combo: cfg.routing.defaultProfile, source: "default (unclassified)" };
}

export function setPolicy(ws, entry) {
  init();
  lock("policy", () => {
    const all = readJson(policyFile(), null) ?? { schema: 1, workspaces: {} };
    all.workspaces[wsKey(ws)] = { ...entry, updated: now() };
    writeJson(policyFile(), all);
  });
}

export function getGit(ws) {
  const head = git(ws, ["rev-parse", "HEAD"]);
  if (head.status !== 0) return { isRepo: false, capturedAt: now() };
  const st = git(ws, ["status", "--porcelain=v1", "--untracked-files=all"]).stdout.split(/\r?\n/).filter(Boolean);
  return {
    isRepo: true, capturedAt: now(), branch: git(ws, ["branch", "--show-current"]).stdout.trim(), head: head.stdout.trim(),
    tracked: st.filter((l) => !l.startsWith("??")).slice(0, 200), untrackedCount: st.filter((l) => l.startsWith("??")).length,
  };
}

export function wsRoot() {
  const r = paths.workspaces;
  if (!fs.existsSync(r)) { ensureDir(r); secureDir(r); }
  return r;
}

// Copy of tracked files only (working-tree contents). Untracked/ignored files, secret-like paths, symlinks and
// submodules are withheld; a secret-pattern scan of the copy fails closed.
export function sanitizedCopy(src, dst) {
  if (git(src, ["rev-parse", "--show-toplevel"]).status !== 0) throw new Error("claude-auto: routed sessions need a git workspace; refusing (fail closed).");
  if (fs.existsSync(dst)) throw new Error(`claude-auto: ${dst} already exists.`);
  ensureDir(dst);
  const entries = git(src, ["ls-files", "-s", "-z"]).stdout.split("\0").filter(Boolean);
  const skipped = [], found = [];
  let n = 0;
  for (const e of entries) {
    const tab = e.indexOf("\t");
    const meta = e.slice(0, tab), rel = e.slice(tab + 1);
    if (!/^100(644|755) /.test(meta)) { skipped.push(`${rel} (symlink/submodule)`); continue; }
    if (SECRET_PATH.test(rel)) { skipped.push(`${rel} (secret-like path)`); continue; }
    const s = path.join(src, rel);
    let st;
    try { st = fs.lstatSync(s); } catch { continue; }   // deleted in the working tree
    if (!st.isFile()) { skipped.push(`${rel} (not a regular file)`); continue; }
    const d = path.join(dst, rel);
    ensureDir(path.dirname(d));
    fs.copyFileSync(s, d);
    n++;
    if (st.size < 2 * 1024 * 1024 && SECRET_TEXT.test(fs.readFileSync(d, "latin1"))) found.push(rel);
  }
  if (found.length) {
    fs.rmSync(dst, { recursive: true, force: true });
    throw new Error(`claude-auto: possible secrets in tracked files (${found.join(", ")}); routed session refused (fail closed).`);
  }
  const id = ["-c", "user.name=claude-auto", "-c", "user.email=claude-auto@localhost", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.no-hooks"];
  git(dst, ["init", "-q"]);
  git(dst, ["add", "-A"]);
  const c = git(dst, [...id, "commit", "-q", "--no-verify", "--allow-empty", "-m", "claude-auto baseline"]);
  if (c.status !== 0) throw new Error("claude-auto: could not create the sanitized baseline.");
  return { path: dst, files: n, skipped };
}
