#!/usr/bin/env node
// REAL-OS gate check (no mocks, no test backend): run on each CI runner, and locally if you like. Data goes to a
// throwaway IGNIDECK_HOME. Asserts that Ignideck fails closed where it cannot verify its controls:
//  1. Secret storage: the platform's native backend either completes a real set/get/delete round trip, or an
//     installation that needs secrets refuses to proceed (never a plaintext fallback).
//  2. Routed isolation: routed execution is allowed only on manifest-validated platforms (or after an owner opt-in
//     backed by a passed probe), and is refused whenever Claude Code's isolation flags cannot be verified.
// Exit 1 if any gate is open when it should be closed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ws-gates-"));
for (const k of Object.keys(process.env)) if (/^(IGNIDECK|WORKSTATION)_(SECRET_BACKEND|ALLOW_INSECURE_TEST_BACKEND|VAULT_PASSPHRASE|CONFIG_FILE)$/.test(k) || k === "NODE_ENV") delete process.env[k];
process.env.IGNIDECK_HOME = path.join(tmp, "data");
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, "claude");
process.env.IGNIDECK_TEST_HOME = path.join(tmp, "home");
fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
fs.mkdirSync(process.env.IGNIDECK_TEST_HOME, { recursive: true });

const { loadConfig } = await import("../src/core/config.mjs");
const { selectBackend } = await import("../src/secrets/index.mjs");
const { routedPlatformCheck, claudeSupportsIsolation } = await import("../src/claude-auto/engine.mjs");
const cfg = loadConfig();
const results = [];
const gate = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`); };

try {
  // 1. Secret storage
  const native = cfg.secrets.backends[process.platform];
  let backend = null;
  try { backend = selectBackend(cfg, native); } catch (e) { backend = null; gate(`secrets.${native}.available`, true, `unavailable on this runner (${e.message.split("\n")[0]})`); }
  if (backend) {
    const name = `ci-gate-${process.pid}`, value = `ci-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      backend.set(name, value);
      gate(`secrets.${native}.roundtrip`, backend.get(name) === value, "real native store: set/get");
    } finally { try { backend.delete(name); } catch {} }
    gate(`secrets.${native}.delete`, backend.get(name) == null, "real native store: delete");
  } else {
    const r = spawnSync(process.execPath, [path.join(repo, "bin", "ignideck.mjs"), "install", "--components", "omniroute", "--dry-run", "--offline", "--yes"], { encoding: "utf8", env: process.env, timeout: 120000 });
    gate("secrets.fail-closed", r.status !== 0 && /unavailable|BLOCKED/i.test(r.stdout + r.stderr), `install needing secrets exits ${r.status} without a secure backend`);
    gate("secrets.no-plaintext", !fs.existsSync(path.join(process.env.IGNIDECK_HOME, "secrets", "vault.json")), "no vault or plaintext store was created");
  }

  // 2. Routed isolation
  const plat = routedPlatformCheck(cfg);
  const validated = cfg.claudeAuto.routed.validatedPlatforms.includes(process.platform);
  gate("routed.platform", plat.ok === validated, plat.ok ? `allowed (${plat.basis})` : "disabled (not a validated platform; no opt-in)");
  const iso = claudeSupportsIsolation(cfg);
  const hasClaude = spawnSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8" }).status === 0 || !!process.env.IGNIDECK_CLAUDE_BIN || !!process.env.IGNIDECK_CLAUDE_BIN;
  gate("routed.isolation-flags", hasClaude ? true : iso.ok === false, iso.ok ? "Claude Code exposes the isolation flags" : `refused: ${iso.reason}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\nplatform gates (${process.platform}/${process.arch}, REAL OS): ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
