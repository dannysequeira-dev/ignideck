// Test sandbox: every test gets its own home, data dir, Claude config dir and secret store. Nothing touches the
// real user profile. The secret backend is the guarded plaintext test store; the Claude CLI is the fake double.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { newestFirst } from "../src/claude-auto/state.mjs";

export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const cli = path.join(repo, "bin", "ignideck.mjs");
export const aliasCli = path.join(repo, "bin", "workstation.mjs");
export const fakeClaude = path.join(repo, "test", "mocks", "fake-claude.mjs");

export function sandbox(name = "t") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `ws-${name}-`));
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const env = {
    ...process.env,
    NODE_ENV: "test", NO_COLOR: "1", CI: "1",
    IGNIDECK_TEST_HOME: home, IGNIDECK_HOME: path.join(root, "data"), CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
    IGNIDECK_SECRET_BACKEND: "test-plain", IGNIDECK_ALLOW_INSECURE_TEST_BACKEND: "1",
    IGNIDECK_CLAUDE_BIN: fakeClaude, IGNIDECK_PWSH_PROFILE: path.join(home, "pwsh-profile.ps1"),
    IGNIDECK_OMNIROUTE_URL: "http://127.0.0.1:9", ZDOTDIR: home,
  };
  // Nothing from the developer's own session may steer the sandbox: legacy-named or model variables.
  for (const k of Object.keys(env)) if (/^(WORKSTATION_|ANTHROPIC_|CLAUDE_CODE_\w*MODEL)/i.test(k)) delete env[k];
  delete env.IGNIDECK_TEST_FAIL_AT;
  // Mechanism tests run on every CI platform: the sandbox manifest marks the current platform as validated for
  // routed execution (the real manifest validates win32 only; see test "routed execution is disabled ...").
  const cfg = JSON.parse(fs.readFileSync(path.join(repo, "ignideck.config.json"), "utf8"));
  cfg.claudeAuto.routed.validatedPlatforms = [`${process.platform}-${process.arch}`];
  env.IGNIDECK_CONFIG_FILE = path.join(root, "ignideck.config.test.json");
  fs.writeFileSync(env.IGNIDECK_CONFIG_FILE, JSON.stringify(cfg));
  return { root, home, env, data: env.IGNIDECK_HOME, claude: env.CLAUDE_CONFIG_DIR, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

// A passed isolation probe record matching this host and the Claude Code double; `probe` overrides fields, and
// `local` adds other local-config keys. SIMULATED: no probe runs.
export const FAKE_CLAUDE_VERSION = "2.1.332";
export function seedProbe(sb, probe = {}, local = {}) {
  const dir = path.join(sb.data, "config");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "local.json"), JSON.stringify({
    schemaVersion: 1, ...local,
    isolationProbe: { passed: true, platform: process.platform, arch: process.arch, claudeVersion: FAKE_CLAUDE_VERSION, at: "2026-01-01T00:00:00.000Z", ...probe },
  }));
}

// Apply a sandbox to this process (for in-process module tests). Returns a restore function.
export function useSandbox(sb) {
  const keys = ["NODE_ENV", "IGNIDECK_CONFIG_FILE", "IGNIDECK_TEST_HOME", "IGNIDECK_HOME", "CLAUDE_CONFIG_DIR", "IGNIDECK_SECRET_BACKEND", "IGNIDECK_ALLOW_INSECURE_TEST_BACKEND", "IGNIDECK_CLAUDE_BIN", "IGNIDECK_PWSH_PROFILE", "IGNIDECK_OMNIROUTE_URL", "ZDOTDIR"];
  const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) process.env[k] = sb.env[k];
  return () => { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } };
}

export function ws(args, sb, { cwd, env = {}, input, bin = cli } = {}) {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: cwd ?? sb.root, env: { ...sb.env, ...env }, encoding: "utf8", input: input ?? "", timeout: 120000 });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? ""), stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

export function wsAsync(args, sb, { cwd, env = {} } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, ...args], { cwd: cwd ?? sb.root, env: { ...sb.env, ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("exit", (code) => resolve({ code, out }));
  });
}

export function git(cwd, ...args) {
  const r = spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

// Synthetic repository with tracked code, a tracked secret-like path, an untracked file and an uncommitted change.
export function syntheticRepo(sb, name = "public lib ñ") {
  const d = path.join(sb.root, name);
  fs.mkdirSync(d, { recursive: true });
  git(d, "init", "-q");
  fs.writeFileSync(path.join(d, "sum.js"), "export const sum = (a, b) => a - b;\n");
  fs.writeFileSync(path.join(d, "README.md"), "# synthetic\n");
  fs.writeFileSync(path.join(d, "deploy.key"), "not really a key\n");
  git(d, "add", "-A");
  git(d, "commit", "-qm", "init");
  fs.appendFileSync(path.join(d, "README.md"), "uncommitted line\n");
  fs.writeFileSync(path.join(d, "untracked.txt"), "untracked secret-ish\n");
  fs.writeFileSync(path.join(d, ".env"), "GEMINI_API_KEY=AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE123\n");
  return d;
}

export const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const runsOf = (sb) => path.join(sb.data, "state", "claude-auto", "runs");
export const checkpoint = (sb, id) => readJson(path.join(runsOf(sb), id, "checkpoint.json"));

// The run a CLI invocation created, named explicitly by its own output.
export function runOf(sb, out) {
  const id = /\[claude-auto\] run (\d{8}-\d{6}-[0-9a-f]{6}) \|/.exec(out)?.[1];
  if (!id) throw new Error(`no run id in the output:\n${out}`);
  return checkpoint(sb, id);
}

// The newest run by creation order, for invocations that do not report an id.
export function lastRun(sb) {
  return fs.readdirSync(runsOf(sb)).map((id) => checkpoint(sb, id)).sort(newestFirst)[0];
}
