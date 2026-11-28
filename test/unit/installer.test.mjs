// Installer behaviour through the real CLI in a sandboxed home. Components that need the network or real third-party
// tools (plugins, uv tools, task-observer fetch, Docker) are exercised by --offline planning here and by the
// opt-in integration tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, ws, wsAsync, readJson } from "../helpers.mjs";

const LOCAL = ["--components", "claude-code,claude-auto,shell", "--shells", "bash,zsh,pwsh", "--yes"];
const userSettings = { theme: "light", permissions: { allow: ["Bash(ls:*)"] }, env: { MY_VAR: "keep" }, autoMode: { environment: ["private"] } };

function seed(sb) {
  fs.writeFileSync(path.join(sb.claude, "settings.json"), JSON.stringify(userSettings, null, 2));
  fs.writeFileSync(path.join(sb.home, ".bashrc"), "export EXISTING=1\n");
  fs.writeFileSync(path.join(sb.claude, "CLAUDE.md"), "# my own instructions\n");
}

test("fresh install: merges settings without destroying user values; generates profiles and shell integration", () => {
  const sb = sandbox("inst"); seed(sb);
  try {
    const r = ws(["install", ...LOCAL], sb);
    assert.equal(r.code, 0, r.out);
    const s = readJson(path.join(sb.claude, "settings.json"));
    assert.equal(s.theme, "light", "user value kept");
    assert.deepEqual(s.permissions, userSettings.permissions);
    assert.deepEqual(s.autoMode, userSettings.autoMode);
    assert.equal(s.env.MY_VAR, "keep");
    assert.equal(s.env.PONYTAIL_MAP, "0");
    assert.equal(s.enabledPlugins["ponytail@ponytail"], false);
    const instructions = fs.readFileSync(path.join(sb.claude, "CLAUDE.md"), "utf8");
    assert.ok(instructions.startsWith("# my own instructions\n"), "existing instructions kept");
    assert.match(instructions, /^# my own instructions\n\n<!-- >>> ignideck: model delegation >>> -->\n[\s\S]*<<< -->\n$/, "only the delegation block is appended");
    assert.ok(fs.existsSync(path.join(sb.data, "claude", "CLAUDE.md.template")));
    const dev = readJson(path.join(sb.data, "claude", "profiles", "development.json"));
    assert.match(dev.statusLine.command, /^node ".*ponytail-statusline\.mjs"$/);
    assert.ok(!/ExecutionPolicy/i.test(JSON.stringify(dev)), "no execution-policy bypass");
    const imp = readJson(path.join(sb.data, "claude", "profiles", "improvement.json"));
    assert.ok(imp.env.TASK_OBSERVER_WORKSPACE.startsWith(sb.data.replace(/\\/g, "/")));
    const bashrc = fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8");
    assert.match(bashrc, /^export EXISTING=1$/m);
    assert.match(bashrc, />>> ignideck >>>/);
    assert.ok(fs.existsSync(path.join(sb.home, ".zshrc")));
    assert.match(fs.readFileSync(sb.env.IGNIDECK_PWSH_PROFILE, "utf8"), /ignideck.ps1/);
    assert.match(r.out, /settings kept as you had them: \/theme/);
    const report = fs.readdirSync(path.join(sb.data, "logs")).find((f) => f.startsWith("install-"));
    assert.ok(report);
    assert.ok(!fs.readFileSync(path.join(sb.data, "logs", report), "utf8").includes(sb.home), "report is tildified");
  } finally { sb.cleanup(); }
});

test("idempotent: a second run changes nothing", () => {
  const sb = sandbox("idem"); seed(sb);
  try {
    assert.equal(ws(["install", ...LOCAL], sb).code, 0);
    const before = fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8") + fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8");
    const r = ws(["install", ...LOCAL], sb);
    assert.equal(r.code, 0, r.out);
    assert.ok(!/^\s+APPLY/m.test(r.out), r.out);
    assert.equal(fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8") + fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8"), before);
  } finally { sb.cleanup(); }
});

test("dry run and offline planning change nothing", () => {
  const sb = sandbox("dry"); seed(sb);
  try {
    const before = fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8");
    const r = ws(["install", "--dry-run", "--offline", "--yes"], sb);
    assert.match(r.out, /Plan \(dry run, offline\)/);
    assert.ok(!fs.existsSync(sb.data), "no data directory created");
    assert.equal(fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8"), before);
  } finally { sb.cleanup(); }
});

test("failure mid-install rolls back every change of that run", () => {
  const sb = sandbox("rb"); seed(sb);
  try {
    const before = { s: fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8"), b: fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8") };
    const r = ws(["install", ...LOCAL], sb, { env: { IGNIDECK_TEST_FAIL_AT: "shell.rc.bash" } });
    assert.notEqual(r.code, 0);
    assert.match(r.out, /simulated failure/);
    assert.equal(fs.readFileSync(path.join(sb.claude, "settings.json"), "utf8"), before.s);
    assert.equal(fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8"), before.b);
    assert.ok(!fs.existsSync(path.join(sb.data, "claude", "profiles", "development.json")));
    assert.equal(readJson(path.join(sb.data, "state", "install-state.json")).run.status, "rolled-back");
  } finally { sb.cleanup(); }
});

test("interrupted install (--no-rollback) resumes and skips completed steps", () => {
  const sb = sandbox("resume"); seed(sb);
  try {
    const r1 = ws(["install", ...LOCAL, "--no-rollback"], sb, { env: { IGNIDECK_TEST_FAIL_AT: "shell.files" } });
    assert.notEqual(r1.code, 0);
    const st = readJson(path.join(sb.data, "state", "install-state.json"));
    assert.equal(st.run.status, "failed");
    assert.ok(st.run.completed.includes("claude-code.settings"));
    const blocked = ws(["install", ...LOCAL], sb);
    assert.notEqual(blocked.code, 0);
    assert.match(blocked.out, /--resume/);
    const r2 = ws(["install", ...LOCAL, "--resume"], sb);
    assert.equal(r2.code, 0, r2.out);
    assert.match(r2.out, /Resuming installation/);
    assert.equal(readJson(path.join(sb.data, "state", "install-state.json")).run.status, "completed");
  } finally { sb.cleanup(); }
});

test("concurrent installations: only one runs", async () => {
  const sb = sandbox("concinst"); seed(sb);
  try {
    const results = await Promise.all([1, 2, 3].map(() => wsAsync(["install", ...LOCAL], sb)));
    const ok = results.filter((r) => r.code === 0).length;
    assert.ok(ok >= 1);
    for (const r of results.filter((x) => x.code !== 0)) assert.match(r.out, /Another Ignideck operation is running/);
    const s = readJson(path.join(sb.claude, "settings.json"));
    assert.equal(s.env.PONYTAIL_MAP, "0");
  } finally { sb.cleanup(); }
});

test("rollback command restores the files changed by the last run", () => {
  const sb = sandbox("rbcmd"); seed(sb);
  try {
    const before = fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8");
    assert.equal(ws(["install", ...LOCAL], sb).code, 0);
    assert.equal(ws(["rollback"], sb).code, 0);
    assert.equal(fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8"), before);
    assert.deepEqual(readJson(path.join(sb.claude, "settings.json")), userSettings);
    assert.notEqual(ws(["rollback"], sb).code, 0, "a run is not rolled back twice");
  } finally { sb.cleanup(); }
});

test("uninstall removes only what Ignideck added (user edits survive)", () => {
  const sb = sandbox("uninst"); seed(sb);
  try {
    assert.equal(ws(["install", ...LOCAL], sb).code, 0);
    const f = path.join(sb.claude, "settings.json");
    const s = readJson(f); s.env.GRAPHIFY_HOOK_NUDGE_CAP = "5"; s.extra = 1;
    fs.writeFileSync(f, JSON.stringify(s));
    const r = ws(["uninstall", ...LOCAL], sb);
    assert.equal(r.code, 0, r.out);
    const after = readJson(f);
    assert.equal(after.env.GRAPHIFY_HOOK_NUDGE_CAP, "5", "user-changed value kept");
    assert.equal(after.env.PONYTAIL_MAP, undefined);
    assert.equal(after.enabledPlugins, undefined);
    assert.equal(after.extra, 1);
    assert.equal(after.theme, "light");
    assert.ok(!fs.readFileSync(path.join(sb.home, ".bashrc"), "utf8").includes(">>> ignideck"));
    assert.ok(!fs.existsSync(path.join(sb.data, "shell", "ignideck.sh")));
  } finally { sb.cleanup(); }
});

test("secrets: imported through the installer, never printed or logged", () => {
  const sb = sandbox("secinst"); seed(sb);
  try {
    const value = "AIzaSyTESTVALUE-must-not-appear-0123456789";
    const sf = path.join(sb.root, "secrets.env");
    fs.writeFileSync(sf, `GEMINI_API_KEY=${value}\nGROQ_API_KEY=your-groq-key\nOPENROUTER_API_KEY=sk-or-v1-also-secret-0123456789abcdef\n`, { mode: 0o600 });
    const r = ws(["install", ...LOCAL, "--components", "claude-code", "--secrets-file", sf], sb);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /imported GEMINI_API_KEY, OPENROUTER_API_KEY/);
    assert.ok(!r.out.includes(value) && !r.out.includes("also-secret"));
    for (const f of fs.readdirSync(path.join(sb.data, "logs"))) {
      const t = fs.readFileSync(path.join(sb.data, "logs", f), "utf8");
      assert.ok(!t.includes(value) && !t.includes("also-secret"), f);
    }
    const list = ws(["secrets", "list"], sb);
    assert.match(list.out, /GEMINI_API_KEY/);
    assert.ok(!list.out.includes(value));
  } finally { sb.cleanup(); }
});

test("doctor reports the sandboxed installation as healthy for installed components", () => {
  const sb = sandbox("doc"); seed(sb);
  try {
    assert.equal(ws(["install", ...LOCAL], sb).code, 0);
    const d = ws(["doctor", "--json", ...LOCAL], sb);
    const checks = JSON.parse(d.stdout.slice(d.stdout.indexOf("[")));
    const by = Object.fromEntries(checks.map((c) => [c.check, c]));
    assert.ok(by["claude-code.settings"].ok);
    assert.ok(by["claude-auto.state"].ok, by["claude-auto.state"].detail);
    assert.ok(by["shell.bash"].ok);
    assert.ok(by["claude-auto.isolation-flags"].ok);
  } finally { sb.cleanup(); }
});

test("export is sanitized: no credentials, no private settings, no home paths", () => {
  const sb = sandbox("exp"); seed(sb);
  try {
    fs.writeFileSync(path.join(sb.claude, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-SECRET" } }));
    fs.writeFileSync(path.join(sb.home, ".claude.json"), JSON.stringify({ oauthAccount: { email: "x@example.com" }, mcpServers: { db: { command: path.join(sb.home, "bin", "db"), env: { DB_PASSWORD: "pw" } } } }));
    const out = path.join(sb.root, "export");
    assert.equal(ws(["export", "--out", out], sb).code, 0);
    const t = fs.readFileSync(path.join(out, "export.json"), "utf8");
    for (const bad of ["sk-ant-oat01", "x@example.com", "\"pw\"", "private", sb.home.replace(/\\/g, "\\\\")]) assert.ok(!t.includes(bad), bad);
    const e = JSON.parse(t);
    assert.ok(e.excludedSettingsKeys.includes("autoMode") && e.excludedSettingsKeys.includes("permissions"));
    assert.deepEqual(e.mcpServers[0].envKeys, ["DB_PASSWORD"]);
  } finally { sb.cleanup(); }
});
