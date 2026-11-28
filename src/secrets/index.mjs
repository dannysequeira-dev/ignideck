// Secret store facade: backend selection (fail safe), import from a user-supplied env file, and safe access.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { backends } from "./backends.mjs";
import { registerSecret } from "../core/redact.mjs";
import { repoRoot, loadLocal } from "../core/config.mjs";
import { run, which } from "../core/proc.mjs";
import { envVar } from "../core/platform.mjs";

export function selectBackend(cfg, requested) {
  const local = loadLocal();
  const name = requested || envVar("SECRET_BACKEND") || local.secretBackend || cfg.secrets.backends[process.platform];
  const b = backends[name];
  if (!b) throw new Error(`Unknown secret backend '${name}'. Choose one of: dpapi, keychain, secret-service, vault.`);
  const a = b.available();
  if (!a.ok) {
    const err = new Error(`Secret backend '${name}' is unavailable: ${a.reason}${a.setup ? `\nSetup: ${a.setup}` : ""}`);
    err.code = "NO_SECRET_BACKEND";
    throw err;
  }
  return b;
}

export function openStore(cfg, requested) {
  const b = selectBackend(cfg, requested);
  return {
    backend: b.name,
    get(n) { const v = b.get(n); if (v) registerSecret(v); return v; },
    set(n, v) { if (!v) throw new Error(`Refusing to store an empty value for ${n}.`); registerSecret(v); b.set(n, v); },
    has: (n) => b.list().includes(n) && b.get(n) != null,
    delete: (n) => b.delete(n),
    list: () => b.list(),
  };
}

export function generateSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString("hex");
}

// KEY=VALUE parser (comments, blank lines, optional `export`, single/double quotes). No interpolation.
export function parseEnv(text) {
  const out = {};
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

const PLACEHOLDER = /^(|changeme|your[-_].*|<.*>|x{4,}|\.\.\.|replace[-_]?me|placeholder)$/i;

export function readSecretsFile(file) {
  const abs = path.resolve(file);
  const rel = path.relative(repoRoot, abs);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    throw new Error("The secrets file must live outside the repository (it could be committed by accident).");
  }
  if (!fs.existsSync(abs)) throw new Error(`Secrets file not found: ${file}`);
  const warnings = [];
  if (process.platform !== "win32" && (fs.statSync(abs).mode & 0o077)) warnings.push(`secrets file is readable by other users; run: chmod 600 ${file}`);
  const vars = parseEnv(fs.readFileSync(abs, "utf8"));
  for (const v of Object.values(vars)) registerSecret(v);
  return { vars, warnings };
}

// Import recognised keys. Returns names only (never values).
export function importSecrets(store, cfg, vars) {
  const known = Object.keys(cfg.secrets.references).filter((k) => !k.includes("."));
  const imported = [], skipped = [], ignored = [];
  for (const [k, v] of Object.entries(vars)) {
    const isProvider = known.includes(k) || /^[A-Z][A-Z0-9_]*_API_KEY$/.test(k);
    const isOmni = k === "OMNIROUTE_INITIAL_PASSWORD";
    if (!isProvider && !isOmni) { ignored.push(k); continue; }
    if (PLACEHOLDER.test(v)) { skipped.push(k); continue; }
    store.set(isOmni ? "omniroute.INITIAL_PASSWORD" : k, v);
    imported.push(k);
  }
  return { imported, skipped, ignored };
}

// Copy a secret to the clipboard (for the documented dashboard step) through stdin of the platform tool.
export function copyToClipboard(value) {
  const tools = process.platform === "win32" ? [["clip", []]] : process.platform === "darwin" ? [["pbcopy", []]]
    : [["wl-copy", []], ["xclip", ["-selection", "clipboard"]], ["xsel", ["--clipboard", "--input"]]];
  for (const [t, a] of tools) if (which(t)) return run(t, a, { input: value }).status === 0;
  return false;
}
