// Ignideck rename: CLI alias, legacy variables, data directory, manifest, shell and secret-store compatibility.
// Pre-rename installations are SYNTHETIC fixtures in a sandboxed home.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, ws, git, syntheticRepo, readJson, repo, aliasCli } from "../helpers.mjs";
import { envVar, dataDirInfo } from "../../src/core/platform.mjs";
import { migrateConfig, validateConfig, loadConfig, LEGACY_MARKERS } from "../../src/core/config.mjs";
import { keychain, secretService, io } from "../../src/secrets/backends.mjs";
import { useSandbox } from "../helpers.mjs";
import { sha256 } from "../../src/core/fsx.mjs";

const write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

// Run fn with exactly these IGNIDECK_* / WORKSTATION_* / platform data variables.
function withEnv(vars, fn) {
  const old = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^(IGNIDECK|WORKSTATION)_/.test(k)) delete process.env[k];
  Object.assign(process.env, vars);
  try { return fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k];
    Object.assign(process.env, old);
  }
}

test("ignideck is the primary CLI and workstation behaves identically", () => {
  const sb = sandbox("cli");
  try {
    const pkg = readJson(path.join(repo, "package.json"));
    assert.equal(pkg.name, "ignideck");
    assert.equal(pkg.private, true);
    assert.deepEqual(pkg.bin, { ignideck: "bin/ignideck.mjs", workstation: "bin/workstation.mjs" });
    for (const args of [["--help"], ["version"], ["protect", "list"], ["run", "claude-auto-status", "--all"]]) {
      const a = ws(args, sb), b = ws(args, sb, { bin: aliasCli });
      assert.equal(a.code, 0, a.out);
      assert.deepEqual([b.code, b.stdout], [a.code, a.stdout], args.join(" "));
    }
    assert.match(ws(["--help"], sb).out, /^ignideck <command>/);
    const bad = ws(["nope"], sb, { bin: aliasCli });
    assert.equal(bad.code, 1);
    assert.match(bad.out, /ignideck --help/);
  } finally { sb.cleanup(); }
});

test("IGNIDECK_* wins; WORKSTATION_* still works", () => {
  withEnv({ WORKSTATION_DEBUG: "legacy" }, () => assert.equal(envVar("DEBUG"), "legacy"));
  withEnv({ WORKSTATION_DEBUG: "legacy", IGNIDECK_DEBUG: "new" }, () => assert.equal(envVar("DEBUG"), "new"));
  withEnv({}, () => assert.equal(envVar("DEBUG"), undefined));
  withEnv({ WORKSTATION_HOME: "/legacy-home" }, () => assert.equal(dataDirInfo().dir, "/legacy-home"));
});

const platformData = (root) => ({ IGNIDECK_TEST_HOME: root, LOCALAPPDATA: path.join(root, "AppData", "Local"), XDG_DATA_HOME: path.join(root, ".local", "share") });
const dataBase = (root) => (process.platform === "win32" ? path.join(root, "AppData", "Local") : process.platform === "darwin" ? path.join(root, "Library", "Application Support") : path.join(root, ".local", "share"));

test("data directory: new installs use ignideck; a pre-rename directory is adopted in place", () => {
  const sb = sandbox("datadir");
  try {
    withEnv(platformData(sb.home), () => {
      const base = dataBase(sb.home);
      assert.deepEqual(dataDirInfo(), { dir: path.join(base, "ignideck"), legacy: false, ignored: undefined });
      fs.mkdirSync(path.join(base, "claude-workstation"), { recursive: true });
      assert.deepEqual(dataDirInfo(), { dir: path.join(base, "claude-workstation"), legacy: true });
      fs.mkdirSync(path.join(base, "ignideck"));
      assert.equal(dataDirInfo().dir, path.join(base, "ignideck"));
      assert.equal(dataDirInfo().ignored, path.join(base, "claude-workstation"));
    });
  } finally { sb.cleanup(); }
});

test("checkpoint recovery and native resume keep working from an adopted pre-rename data directory", () => {
  const sb = sandbox("resume-legacy");
  try {
    const legacy = path.join(dataBase(sb.home), "claude-workstation");
    fs.mkdirSync(legacy, { recursive: true });
    // No explicit data override, as on a real machine: an empty value disables the sandbox one.
    const env = { ...platformData(sb.home), IGNIDECK_HOME: "" };
    const r = syntheticRepo(sb);
    const first = ws(["run", "claude-auto", "--task", "t", "-p", "x"], sb, { cwd: r, env: { ...env, FAKE_CLAUDE_NATIVE: "subscription" } });
    const runs = path.join(legacy, "state", "claude-auto", "runs");
    assert.ok(fs.existsSync(runs), first.out);
    assert.ok(!fs.existsSync(path.join(dataBase(sb.home), "ignideck")), "nothing is created beside it");
    const [id] = fs.readdirSync(runs);
    const before = readJson(path.join(runs, id, "checkpoint.json"));
    // Resume through the compatibility alias.
    const cap = path.join(sb.root, "cap.jsonl");
    const back = ws(["run", "claude-auto-native", id, "-p"], sb, { cwd: r, bin: aliasCli, env: { ...env, FAKE_CLAUDE_NATIVE: "ok", FAKE_CLAUDE_CAPTURE: cap } });
    assert.equal(back.code, 0, back.out);
    const seen = JSON.parse(fs.readFileSync(cap, "utf8").trim());
    assert.equal(seen.argv[seen.argv.indexOf("--resume") + 1], before.sessions[0].id);
    assert.equal(readJson(path.join(runs, id, "checkpoint.json")).recovery.status, "native-recovered");
    assert.equal(git(r, "status", "--porcelain").includes("checkpoint"), false);
  } finally { sb.cleanup(); }
});

test("a pre-rename manifest migrates: names and default markers renamed, model strategy off, invariants intact", () => {
  const old = structuredClone(loadConfig());
  old.schemaVersion = 1; old.name = "claude-workstation"; delete old.claude.models;
  old.shell.markerBegin = LEGACY_MARKERS.begin; old.shell.markerEnd = LEGACY_MARKERS.end;
  const c = migrateConfig(old);
  assert.deepEqual([c.schemaVersion, c.name, c.shell.markerBegin, c.claude.models.enabled], [2, "ignideck", "# >>> ignideck >>>", false]);
  assert.ok(validateConfig(c));
  const custom = migrateConfig({ ...old, name: "team-box", shell: { ...old.shell, markerBegin: "# >>> team >>>" } });
  assert.deepEqual([custom.name, custom.shell.markerBegin], ["team-box", "# >>> team >>>"]);
});

function preRenameShell(sb) {
  const shellDir = path.join(sb.data, "shell");
  const fn = "# Generated by claude-workstation\n";
  const files = {};
  for (const n of ["workstation.sh", "workstation.ps1"]) { write(path.join(shellDir, n), fn); files[path.join(shellDir, n)] = sha256(fn); }
  write(path.join(sb.data, "state", "install-state.json"), JSON.stringify({ schemaVersion: 2, components: { "claude-code": {}, shell: {} }, runs: [], managed: { settings: {}, files } }));
  const block = `export A=1\n${LEGACY_MARKERS.begin}\n[ -f '${path.join(shellDir, "workstation.sh")}' ] && . '${path.join(shellDir, "workstation.sh")}'\n${LEGACY_MARKERS.end}\nexport B=2\n`;
  write(path.join(sb.home, ".bashrc"), block);
  write(path.join(sb.home, ".zshrc"), block);
  return shellDir;
}

test("shell migration replaces pre-rename blocks and removes old function files only when unreferenced", () => {
  const sb = sandbox("shellmig");
  try {
    const dir = preRenameShell(sb);
    const one = ws(["install", "--components", "claude-code,shell", "--shells", "bash", "--yes"], sb);
    assert.equal(one.code, 0, one.out);
    assert.ok(fs.existsSync(path.join(dir, "workstation.sh")), ".zshrc still sources it");
    const all = ws(["install", "--components", "claude-code,shell", "--shells", "bash,zsh", "--yes"], sb);
    assert.equal(all.code, 0, all.out);
    for (const rc of [".bashrc", ".zshrc"]) {
      const t = fs.readFileSync(path.join(sb.home, rc), "utf8");
      assert.ok(!t.includes("claude-workstation") && !t.includes("workstation.sh"), t);
      assert.equal(t.split("# >>> ignideck >>>").length, 2);
      assert.match(t, /^export A=1$/m); assert.match(t, /^export B=2$/m);
    }
    assert.ok(!fs.existsSync(path.join(dir, "workstation.sh")));
    assert.match(fs.readFileSync(path.join(dir, "ignideck.sh"), "utf8"), /^workstation\(\) \{ node "\$IGNIDECK_CLI"/m);
    assert.equal(ws(["uninstall", "--components", "claude-code,shell", "--shells", "bash,zsh"], sb).code, 0);
    assert.ok(!fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8").includes("ignideck >>>"));
  } finally { sb.cleanup(); }
});

for (const [backend, tool] of [[keychain, "security"], [secretService, "secret-tool"]]) {
  test(`${backend.name}: pre-rename items are still read, new ones win, delete removes both, no value in arguments`, () => {
    const sb = sandbox("svc"); const restore = useSandbox(sb);
    const real = io.run;
    const items = new Map([["claude-workstation", "old-value-123456"]]);
    const calls = [];
    io.run = (cmd, args, opts = {}) => {
      assert.equal(cmd, tool);
      calls.push(args.join(" "));
      const service = args[args.indexOf(tool === "security" ? "-s" : "service") + 1];
      if (args[0] === "-i") { const m = /-s (\S+) .*-X (\w+)/.exec(opts.input); items.set(m[1], Buffer.from(m[2], "hex").toString()); }
      else if (args[0] === "store") items.set(service, opts.input);
      else if (args[0] === "delete-generic-password" || args[0] === "clear") items.delete(service);
      else if (!items.has(service)) return { status: tool === "security" ? 44 : 1, stdout: "", stderr: "" };
      else return { status: 0, stdout: items.get(service), stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };
    try {
      assert.equal(backend.get("GEMINI_API_KEY"), "old-value-123456");
      backend.set("GEMINI_API_KEY", "new-value-654321");
      assert.equal(items.get("ignideck"), "new-value-654321");
      assert.equal(backend.get("GEMINI_API_KEY"), "new-value-654321");
      backend.delete("GEMINI_API_KEY");
      assert.equal(items.size, 0);
      assert.equal(backend.get("GEMINI_API_KEY"), null);
      assert.ok(calls.every((c) => !/value-\d/.test(c)));
    } finally { io.run = real; restore(); sb.cleanup(); }
  });
}
