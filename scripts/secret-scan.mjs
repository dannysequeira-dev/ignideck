#!/usr/bin/env node
// Secret and personal-data scan of the working tree (tracked + untracked, not ignored) and, with --history, of every
// commit (content, messages and author/committer identities). Personal identifiers (OS user name, home path, git
// identity, protected-workspace names) are derived at runtime, so this file contains none. Exit 1 on findings.
// Obvious test fixtures (FAKE/TEST/EXAMPLE/sequential values) are ignored for credential rules only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (...a) => spawnSync("git", ["-C", root, ...a], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 }).stdout ?? "";

const RULES = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Anthropic key", /\bsk-ant-[a-z0-9]+-[A-Za-z0-9_-]{20,}/],
  ["OpenRouter key", /\bsk-or-v1-[0-9a-f]{32,}/],
  ["OpenAI-style key", /\bsk-(proj-)?[A-Za-z0-9]{32,}/],
  ["Groq key", /\bgsk_[A-Za-z0-9]{40,}/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ["AWS key id", /\bAKIA[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["assigned secret", /\b(INITIAL_PASSWORD|JWT_SECRET|API_KEY_SECRET|STORAGE_ENCRYPTION_KEY|[A-Z_]*API_KEY)\s*=\s*["']?[0-9a-f]{32,}/],
  ["DPAPI/clixml blob", /<Objs Version="1\.1\.0\.1"[\s\S]{0,400}SecureString/],
];
const user = os.userInfo().username;
// Generic service accounts that identify nobody. GitHub-hosted runners use "runner" (Linux, macOS) and "runneradmin"
// (Windows). Whole-name match only: any other account name is treated as personal.
const GENERIC_USERS = ["runner", "runneradmin", "root", "user", "admin", "vscode", "node"];
const personal = [
  user && user.length > 2 && !GENERIC_USERS.includes(user.toLowerCase()) ? ["OS user name", new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")] : null,
  // An exempt profile name must be the whole path segment ("runneradmin.someone" is somebody's profile); a dot that
  // only ends a sentence is still allowed.
  ["Windows user path", /[A-Za-z]:\\{1,2}Users\\{1,2}(?!(?:Public|Default|runneradmin)(?![A-Za-z0-9_-]|\.[A-Za-z0-9_-])|<|%|\$|\{)[A-Za-z0-9._-]+/],
  ["Unix home path", /\/(home|Users)\/(?!runner\b|user\b|me\b|<|\$|\{|\*|Shared\b)[a-z][a-z0-9._-]{2,}\//],
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOREPLY = /@users\.noreply\.github\.com$|^noreply@(anthropic|github)\.com$/i;
// The maintainer's professional address, explicitly authorized for the public history. Whole-address match only:
// every other address stays subject to the rules below.
const AUTHORIZED_EMAILS = new Set(["danny@dannysequeira.dev"]);
const publicEmail = (e) => NOREPLY.test(e) || AUTHORIZED_EMAILS.has(e.toLowerCase());
// Repository and global identities: a repo-local noreply override must not hide the global personal address.
const emails = new Set([git("config", "user.email"), git("config", "--global", "user.email")].map((s) => s.trim()).filter((e) => e && !publicEmail(e)));
for (const e of emails) personal.push(["git e-mail", new RegExp(esc(e), "i")]);
const gname = git("config", "--global", "user.name").trim();
// A name equal to the login of a configured GitHub noreply address, or to the owner of the GitHub origin (part of
// the public repository URL), is the deliberate public handle, not personal data.
const publicLogins = [git("config", "user.email"), git("config", "--global", "user.email")].map((e) => (/^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(e.trim()) || [])[1])
  .concat((/github\.com[:/]([^/]+)\//i.exec(git("remote", "get-url", "origin")) || [])[1]).filter(Boolean).map((l) => l.toLowerCase());
if (gname.length > 3 && !/\s/.test(gname) && !publicLogins.includes(gname.toLowerCase())) personal.push(["git user name", new RegExp(`\\b${esc(gname)}\\b`, "i")]);
// Private terms, derived at runtime and never stored here: this machine's protected-workspace patterns (local
// config and the legacy Claude Auto module) plus an optional newline-separated deny list (IGNIDECK_SCAN_DENYLIST).
const privateTerms = new Set();
try {
  const { loadLocal, legacyProtectedPatterns } = await import("../src/core/config.mjs");
  for (const p of [...(loadLocal().protectedPatterns ?? []), ...legacyProtectedPatterns().patterns]) privateTerms.add(p);
} catch { /* no local config */ }
const denylist = process.env.IGNIDECK_SCAN_DENYLIST || process.env.WORKSTATION_SCAN_DENYLIST;
if (denylist) for (const l of fs.readFileSync(denylist, "utf8").split(/\r?\n/)) if (l.trim().length > 2 && !l.startsWith("#")) privateTerms.add(l.trim());
for (const t of privateTerms) personal.push(["private term", new RegExp(esc(t), "i")]);
const EXEMPT = new Set(["OS user name", "git e-mail", "git user name", "private term"]);
const FIXTURE = /FAKE|TEST|EXAMPLE|SHOULDNOTLEAK|dummy|simulated|abcdefghij|0123456789|XYZXYZ|placeholder|your[-_]/i;
const SKIP_FILE = /(^|\/)(package-lock\.json|\.git\/)|\.(png|jpe?g|gif|ico|pdf|zip)$/i;

function scanText(label, text, findings) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of [...RULES, ...personal.filter(Boolean)]) {
      const m = rule[1].exec(line);
      if (!m) continue;
      if (!EXEMPT.has(rule[0]) && FIXTURE.test(m[0] + line.slice(m.index, m.index + 80))) continue;
      findings.push(`${label}:${i + 1}: ${rule[0]}`);
    }
  });
}

// PNG metadata (tEXt/iTXt/zTXt/eXIf and C2PA caBX chunks) can carry authors, tools, paths or account ids.
function pngMetadata(buf) {
  const out = [];
  for (let o = 8; o + 12 <= buf.length;) {
    const len = buf.readUInt32BE(o), type = buf.toString("latin1", o + 4, o + 8);
    if (/^(tEXt|iTXt|zTXt|eXIf|caBX)$/.test(type)) out.push(...(buf.toString("latin1", o + 8, o + 8 + len).match(/[\x20-\x7e]{4,}/g) ?? []));
    o += 12 + len;
  }
  return out.join("\n");
}

const findings = [];
const all = git("ls-files", "-co", "--exclude-standard", "-z").split("\0").filter(Boolean);
const files = all.filter((f) => !SKIP_FILE.test(f));
for (const f of files) {
  const p = path.join(root, f);
  if (!fs.existsSync(p) || fs.statSync(p).size > 5 * 1024 * 1024) continue;
  scanText(f, fs.readFileSync(p, "utf8"), findings);
}
const pngs = all.filter((f) => /\.png$/i.test(f) && fs.existsSync(path.join(root, f)));
for (const f of pngs) scanText(`${f} (metadata)`, pngMetadata(fs.readFileSync(path.join(root, f))), findings);
for (const f of [".env", "secrets.env"]) if (fs.existsSync(path.join(root, f)) && !git("check-ignore", f).trim()) findings.push(`${f}: secrets file present and NOT ignored`);
if (process.argv.includes("--history")) {
  const log = git("log", "--all", "-p", "--no-color", "--format=commit %H");
  let commit = "";
  for (const chunk of log.split(/^commit ([0-9a-f]{40})$/m)) {
    if (/^[0-9a-f]{40}$/.test(chunk)) { commit = chunk.slice(0, 12); continue; }
    const added = chunk.split(/\r?\n/).filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");
    scanText(`history ${commit}`, added, findings);
  }
  // Commit metadata and messages: identities must be noreply or authorized addresses, and messages are scanned like content.
  for (const rec of git("log", "--all", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x1e").split("\x1e")) {
    const [h, an, ae, cn, ce, body] = rec.replace(/^\s+/, "").split("\0");
    if (!h) continue;
    for (const [who, e] of [["author", ae], ["committer", ce]]) if (e && !publicEmail(e)) findings.push(`history ${h.slice(0, 12)}: ${who} e-mail is not a noreply or authorized address`);
    scanText(`history ${h.slice(0, 12)} identity`, `${an} <${ae}>\n${cn} <${ce}>`, findings);
    scanText(`history ${h.slice(0, 12)} message`, body ?? "", findings);
  }
}
if (findings.length) {
  console.error(`secret scan: ${findings.length} finding(s)`);
  for (const f of [...new Set(findings)]) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`secret scan: clean (${files.length} files, ${pngs.length} PNG metadata${process.argv.includes("--history") ? " + full history" : ""})`);
