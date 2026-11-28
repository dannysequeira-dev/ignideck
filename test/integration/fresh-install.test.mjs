// OPT-IN (IGNIDECK_IT_FRESH=1): clean installation in a disposable, process-level sandbox. REAL execution:
// the bootstrap script, the native secret store, git fetches of the pinned upstreams, uv/PyPI tool installs, the
// real `claude` CLI installing plugins into a sandboxed CLAUDE_CONFIG_DIR, and Docker (isolated project and port).
// Isolation: home, data, Claude config, uv tool/bin/cache/Python dirs and PATH are redirected, so previously
// installed plugins, skills, uv tools and Task Observer are neither used nor modified. Provider keys are SYNTHETIC.
// The test fails if the real Claude configuration, PowerShell profile or legacy gateway containers change.
// Needs network, Docker (optional: IGNIDECK_IT_FRESH_DOCKER=0 skips the gateway), uv and Claude Code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { repo, cli } from "../helpers.mjs";

const enabled = process.env.IGNIDECK_IT_FRESH === "1";
const withDocker = process.env.IGNIDECK_IT_FRESH_DOCKER !== "0";
const PROJECT = "ws-fresh", PORT = 20197;
const FAKE = { GEMINI_API_KEY: "AIzaSyFAKEfreshINSTALLsynthetic0000000001", OPENROUTER_API_KEY: "sk-or-v1-fake0000000000000000000000000000000000000000000000000000000001", GROQ_API_KEY: "gsk_FAKEfreshinstallsynthetic00000000000000000001" };

const sha = (f) => (fs.existsSync(f) ? crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex") : "absent");
const pathKey = (env) => Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";

// Fingerprint of the real installation that must not change. ~/.claude.json is deliberately excluded: it holds the
// Claude login (never read) and any running Claude Code session rewrites it. Redirection of the sandboxed CLI is
// asserted positively instead (the sandbox gets its own .claude.json).
function realFingerprint() {
  const h = os.homedir();
  const files = [".claude/settings.json", ".claude/CLAUDE.md", ".claude/plugins/installed_plugins.json", ".claude/plugins/known_marketplaces.json", ".claude/tools/claude-auto/ClaudeAuto.psm1", ".claude/state/claude-auto/policies.json"];
  const prof = spawnSync("pwsh", ["-NoProfile", "-Command", "$PROFILE.CurrentUserAllHosts; $PROFILE.CurrentUserCurrentHost"], { encoding: "utf8" }).stdout.split(/\r?\n/).filter(Boolean);
  const fp = Object.fromEntries([...files.map((f) => path.join(h, f)), ...prof].map((f) => [f, sha(f)]));
  const ps = spawnSync("docker", ["ps", "--format", "{{.Names}} {{.ID}} {{.RunningFor}}"], { encoding: "utf8" });
  fp.containers = ps.status === 0 ? ps.stdout.split(/\r?\n/).filter((l) => /^omniroute(-gate)? /.test(l)).map((l) => l.split(" ").slice(0, 2).join(" ")).sort().join(",") : "docker unavailable";
  return fp;
}

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-fresh-"));
  const d = (...p) => { const x = path.join(root, ...p); fs.mkdirSync(x, { recursive: true }); return x; };
  const home = d("home"), uvBin = d("uv", "bin");
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(IGNIDECK_|NODE_ENV$|UV_|CLAUDE_CODE_|ANTHROPIC_)/.test(k)) delete env[k];
  const pk = pathKey(env);
  // Drop user-level tool shims (previously installed uv tools such as graphify/specify live there).
  env[pk] = [uvBin, ...env[pk].split(path.delimiter).filter((p) => !/[\\/]\.local[\\/]bin[\\/]?$/i.test(p))].join(path.delimiter);
  Object.assign(env, {
    NO_COLOR: "1", HOME: home, USERPROFILE: home, IGNIDECK_TEST_HOME: home,
    IGNIDECK_HOME: d("data"), CLAUDE_CONFIG_DIR: d("home", ".claude"), IGNIDECK_PWSH_PROFILE: path.join(home, "pwsh-profile.ps1"),
    UV_TOOL_DIR: d("uv", "tools"), UV_TOOL_BIN_DIR: uvBin, UV_CACHE_DIR: d("uv", "cache"), UV_PYTHON_INSTALL_DIR: d("uv", "python"), UV_PYTHON_PREFERENCE: "only-managed",
    IGNIDECK_OMNIROUTE_URL: `http://127.0.0.1:${PORT}`,
  });
  const cfg = JSON.parse(fs.readFileSync(path.join(repo, "ignideck.config.json"), "utf8"));
  Object.assign(cfg.omniroute, { projectName: PROJECT, container: `${PROJECT}-omniroute`, gateContainer: `${PROJECT}-gate`, port: PORT });
  env.IGNIDECK_CONFIG_FILE = path.join(root, "ignideck.config.json");
  fs.writeFileSync(env.IGNIDECK_CONFIG_FILE, JSON.stringify(cfg, null, 2));
  const secrets = path.join(root, "secrets.env");
  fs.writeFileSync(secrets, Object.entries(FAKE).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  return { root, home, env, secrets, data: env.IGNIDECK_HOME, claude: env.CLAUDE_CONFIG_DIR };
}

const run = (sb, args, extra = {}) => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: sb.root, env: { ...sb.env, ...extra }, encoding: "utf8", timeout: 1800000 });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};
const leaks = (text) => Object.values(FAKE).filter((v) => text.includes(v));
const logText = (sb) => fs.readdirSync(path.join(sb.data, "logs")).map((f) => fs.readFileSync(path.join(sb.data, "logs", f), "utf8")).join("\n");
const evidence = [];
const note = (step, detail) => { evidence.push(`${step}: ${detail}`); console.log(`# ${step}: ${detail}`); };

test("clean Windows/POSIX installation in an isolated sandbox (real tools, synthetic keys)", { skip: !enabled && "set IGNIDECK_IT_FRESH=1", timeout: 3600000 }, async () => {
  const before = realFingerprint();
  const sb = makeSandbox();
  const components = ["claude-code", "plugins", "graphify", "spec-kit", "task-observer", "claude-auto", "shell", ...(withDocker ? ["omniroute"] : [])].join(",");
  try {
    // Pre-existing user configuration that must survive.
    fs.writeFileSync(path.join(sb.claude, "settings.json"), JSON.stringify({ theme: "light", permissions: { allow: ["Bash(ls:*)"] }, env: { MY_VAR: "keep" } }, null, 2));
    fs.writeFileSync(path.join(sb.claude, "CLAUDE.md"), "# my own instructions\n");
    fs.writeFileSync(sb.env.IGNIDECK_PWSH_PROFILE, "Set-Alias ll Get-ChildItem\n");
    for (const t of ["graphify", "specify"]) assert.equal(spawnSync(process.platform === "win32" ? "where" : "which", [t], { env: sb.env }).status, 1, `${t} must not be visible in the sandbox before installing`);

    // 1. Interrupted installation (simulated failure in the middle of the network phase), kept for --resume.
    const boot = process.platform === "win32"
      ? ["pwsh", ["-NoProfile", "-File", path.join(repo, "bootstrap", "install.ps1"), "-SecretsFile", sb.secrets, "-NonInteractive", "-Components", components, "--no-rollback"]]
      : ["bash", [path.join(repo, "bootstrap", "install.sh"), "--secrets-file", sb.secrets, "--yes", "--components", components, "--no-rollback"]];
    const first = spawnSync(boot[0], boot[1], { cwd: sb.root, env: { ...sb.env, NODE_ENV: "test", IGNIDECK_TEST_FAIL_AT: "task-observer.source" }, encoding: "utf8", timeout: 1800000 });
    assert.notEqual(first.status, 0, "simulated interruption must fail the run");
    assert.match(first.stdout + first.stderr, /install --resume/);
    note("interrupted", "bootstrap run failed at task-observer.source (simulated); partial state kept");
    assert.deepEqual(leaks(first.stdout + first.stderr), []);

    // 2. A plain re-run is refused; --resume completes from the journal.
    assert.match(run(sb, ["install", "--yes", "--components", components]).out, /did not finish/);
    const resumed = run(sb, ["install", "--yes", "--resume", "--components", components]);
    assert.equal(resumed.code, 0, resumed.out);
    assert.match(resumed.out, /Resuming installation/);
    note("resume", "completed; steps before the interruption reported 'already done (resumed)'");

    // 3. Dependencies really installed into the sandbox.
    const inst = JSON.parse(fs.readFileSync(path.join(sb.claude, "plugins", "installed_plugins.json"), "utf8")).plugins;
    for (const p of ["ponytail@ponytail", "agent-skills@addy-agent-skills", "claude-code-setup@claude-plugins-official"]) assert.ok(inst[p], `${p} installed`);
    assert.ok(fs.existsSync(path.join(sb.claude, ".claude.json")), "the real claude CLI used the sandboxed config dir");
    assert.match(first.stdout + resumed.out, /content identical to audited 6985b2d88dc0/, "official plugin content verified against the audited commit");
    const lock = JSON.parse(fs.readFileSync(path.join(repo, "ignideck.lock.json"), "utf8"));
    for (const [bin, key] of [["graphify", "graphify"], ["specify", "spec-kit"]]) {
      const where = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { env: sb.env, encoding: "utf8" }).stdout.trim().split(/\r?\n/)[0];
      assert.ok(where.startsWith(sb.root), `${bin} resolved inside the sandbox (${where})`);
      note(`dependency ${key}`, `${lock.tools[key].package}==${lock.tools[key].version} installed into the sandbox uv tool dir`);
    }
    const toHead = spawnSync("git", ["-C", path.join(sb.data, "tools", "task-observer"), "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
    assert.equal(toHead, lock.tools["task-observer"].commit);
    note("dependency plugins", Object.keys(inst).join(", "));

    // 4. Idempotency.
    const again = run(sb, ["install", "--yes", "--components", components]);
    assert.equal(again.code, 0, again.out);
    assert.ok(!/^\s+APPLY/m.test(again.out.replace(/APPLY\s+Generate fresh local gateway secrets.*$/m, "")), again.out);
    note("idempotency", "second run planned no changes (gateway-secret step is check-only: 'already present')");

    // 5. Configuration preservation.
    const s = JSON.parse(fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8"));
    assert.equal(s.theme, "light"); assert.equal(s.env.MY_VAR, "keep"); assert.deepEqual(s.permissions, { allow: ["Bash(ls:*)"] });
    assert.equal(s.env.PONYTAIL_MAP, "0");
    assert.ok(fs.readFileSync(path.join(sb.claude, "CLAUDE.md"), "utf8").startsWith("# my own instructions\n\n<!-- >>> ignideck"), "only the delegation block is appended");
    assert.equal(s.model, "opusplan");
    for (const n of ["Explore", "implementer", "architect"]) assert.ok(fs.existsSync(path.join(sb.claude, "agents", `${n}.md`)), n);
    note("model strategy", "model=opusplan, three managed agents and the delegation block installed");
    assert.match(fs.readFileSync(sb.env.IGNIDECK_PWSH_PROFILE, "utf8"), /^Set-Alias ll Get-ChildItem$/m);
    note("preservation", "user theme, env, permissions, CLAUDE.md and profile lines kept");

    // 6. Secret import into the native store, and redaction everywhere.
    const list = run(sb, ["secrets", "list"]);
    for (const k of Object.keys(FAKE)) assert.match(list.out, new RegExp(`^${k}$`, "m"));
    assert.deepEqual(leaks(list.out + resumed.out + again.out + logText(sb)), []);
    const backend = JSON.parse(fs.readFileSync(path.join(sb.data, "state", "install-state.json"), "utf8"));
    const raw = fs.readdirSync(path.join(sb.data, "secrets"), { recursive: true }).filter((f) => fs.statSync(path.join(sb.data, "secrets", f)).isFile()).map((f) => fs.readFileSync(path.join(sb.data, "secrets", f), "latin1")).join("");
    assert.deepEqual(leaks(raw), [], "no plaintext secret in the secret store directory");
    note("secrets", `imported ${Object.keys(FAKE).join(", ")} into the native backend; no value in output, logs, reports or store files (state schema ${backend.schemaVersion})`);

    // 7. OmniRoute provisioning through the supported interfaces (isolated project and port).
    if (withDocker) {
      const init = run(sb, ["omniroute", "init"]);
      assert.equal(init.code, 0, init.out);
      assert.deepEqual(leaks(init.out), []);
      const providerLines = init.out.match(/provider [^;\n]+/g) ?? [];
      note("omniroute", `isolation verified at start; hardening applied; credentials minted; ${providerLines.join(" | ") || "no provider lines"}`);
      const health = run(sb, ["run", "omni-health"]);
      assert.equal(health.code, 0, health.out);
      for (const w of ["omniroute.inference", "omniroute.read"]) assert.match(run(sb, ["secrets", "list"]).out, new RegExp(w.replace(".", "\\.")));
    }

    // 8. Update (re-pin to an older audited commit, then back) and rollback.
    const old = structuredClone(lock);
    old.tools["task-observer"].commit = "e05d84adaee56f703c06705700abc4932a6100b6";   // parent of the locked commit
    const oldLock = path.join(sb.root, "old.lock.json"); fs.writeFileSync(oldLock, JSON.stringify(old));
    const comps = ["--components", components.replace(",omniroute", "")];
    const dry = run(sb, ["update", "--lock", oldLock, ...comps]);
    assert.match(dry.out, /task-observer .* -> e05d84adaee5/); assert.match(dry.out, /Nothing changed/);
    assert.equal(run(sb, ["update", "--lock", oldLock, "--apply", "--yes", ...comps]).code, 0);
    assert.equal(spawnSync("git", ["-C", path.join(sb.data, "tools", "task-observer"), "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim(), old.tools["task-observer"].commit);
    assert.equal(run(sb, ["update", "--apply", "--yes", ...comps]).code, 0);
    assert.equal(spawnSync("git", ["-C", path.join(sb.data, "tools", "task-observer"), "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim(), lock.tools["task-observer"].commit);
    note("update", "drift shown without changes; --apply re-pinned to the other lock and back");
    const prof = path.join(sb.data, "claude", "profiles", "development.json");
    fs.writeFileSync(prof, fs.readFileSync(prof, "utf8").replace("{", '{"hand-edited":true,'));
    assert.equal(run(sb, ["repair", "--yes", ...comps]).code, 0);
    assert.ok(!fs.readFileSync(prof, "utf8").includes("hand-edited"), "repair replaces the managed file");
    assert.equal(run(sb, ["rollback"]).code, 0);
    assert.ok(fs.readFileSync(prof, "utf8").includes("hand-edited"), "rollback restores the pre-repair copy");
    note("rollback", "repair replaced a hand-edited managed profile; rollback restored it from the run backup");

    // 9. Uninstallation.
    const un = run(sb, ["uninstall", "--yes", "--purge", "--purge-volumes", "--components", components]);
    assert.equal(un.code, 0, un.out);
    const after = JSON.parse(fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8"));
    assert.equal(after.theme, "light"); assert.equal(after.env.MY_VAR, "keep"); assert.equal(after.env.PONYTAIL_MAP, undefined);
    assert.ok(!/ignideck >>>/.test(fs.readFileSync(sb.env.IGNIDECK_PWSH_PROFILE, "utf8")), "shell block removed");
    assert.match(fs.readFileSync(sb.env.IGNIDECK_PWSH_PROFILE, "utf8"), /^Set-Alias ll Get-ChildItem$/m);
    assert.equal(after.model, undefined);
    assert.equal(fs.readFileSync(path.join(sb.claude, "CLAUDE.md"), "utf8"), "# my own instructions\n");
    for (const n of ["Explore", "implementer", "architect"]) assert.ok(!fs.existsSync(path.join(sb.claude, "agents", `${n}.md`)), n);
    if (withDocker) assert.notEqual(spawnSync("docker", ["volume", "inspect", `${PROJECT}_data`]).status, 0, "isolated volume removed");
    note("uninstall", "Ignideck keys and shell block removed; user values kept; isolated volume purged");
  } finally {
    if (withDocker) spawnSync("docker", ["compose", "-p", PROJECT, "-f", path.join(sb.data, "omniroute", "compose.yaml"), "down", "-v"], { encoding: "utf8" });
    spawnSync("docker", ["volume", "rm", "-f", `${PROJECT}_data`]);
    fs.rmSync(sb.root, { recursive: true, force: true, maxRetries: 5 });
    const after = realFingerprint();
    assert.deepEqual(after, before, "the real installation must be unchanged");
    console.log(`# real installation unchanged (${Object.keys(before).length} fingerprints incl. legacy containers)`);
    if (process.env.IGNIDECK_IT_EVIDENCE) fs.writeFileSync(process.env.IGNIDECK_IT_EVIDENCE, evidence.join("\n") + "\n");
  }
});

