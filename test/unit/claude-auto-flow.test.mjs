// End-to-end Claude Auto state transitions through the real CLI, with the Claude Code test double (hooks run
// exactly as registered) and a mock OmniRoute. SIMULATED: no subscription, no provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, ws, wsAsync, git, syntheticRepo, lastRun, readJson, repo, seedProbe } from "../helpers.mjs";
import { startMockOmniroute } from "../mocks/mock-omniroute.mjs";

function seedGatewaySecrets(sb) {
  seedProbe(sb);
  fs.mkdirSync(path.join(sb.data, "secrets"), { recursive: true });
  fs.writeFileSync(path.join(sb.data, "secrets", "TEST-ONLY-plain.json"), JSON.stringify({ "omniroute.inference": "test-inference-token", "omniroute.read": "test-read-token" }));
  fs.writeFileSync(path.join(sb.data, "secrets", "index.json"), JSON.stringify({ names: ["omniroute.inference", "omniroute.read"] }));
}
const lf = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");   // git may apply CRLF (core.autocrlf)
const captures = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);

test("native success: run recorded, hooks journaled, status native-ended", () => {
  const sb = sandbox("ok");
  try {
    const r = syntheticRepo(sb);
    const out = ws(["run", "claude-auto", "--task", "hello", "-p", "hi"], sb, { cwd: r, env: { FAKE_CLAUDE_NATIVE: "ok" } });
    assert.equal(out.code, 0, out.out);
    const c = lastRun(sb);
    assert.equal(c.status, "native-ended");
    assert.equal(c.policy, "native-only");
    assert.equal(c.toolCount, 1);
    assert.equal(c.sessions[0].mode, "native");
  } finally { sb.cleanup(); }
});

test("unclassified workspace: subscription exhaustion is blocked by the native-only default", () => {
  const sb = sandbox("np");
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto", "-p", "x"], sb, { cwd: r, env: { FAKE_CLAUDE_NATIVE: "subscription" } });
    const c = lastRun(sb);
    assert.equal(c.lastFailure.class, "subscription_exhausted");
    assert.equal(c.recovery.status, "blocked-policy");
    assert.ok(!JSON.stringify(c).includes("SHOULDNOTLEAK"), "failure text redacted");
  } finally { sb.cleanup(); }
});

test("plain rate limit never hands off", () => {
  const sb = sandbox("rl");
  try {
    const r = syntheticRepo(sb);
    assert.equal(ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r }).code, 0);
    ws(["run", "claude-auto", "--yes", "-p", "x"], sb, { cwd: r, env: { FAKE_CLAUDE_NATIVE: "ratelimit" } });
    const c = lastRun(sb);
    assert.equal(c.status, "native-rate_limited");
    assert.equal(c.recovery.status, "none");
  } finally { sb.cleanup(); }
});

function legacyModule(sb, line) {
  const d = path.join(sb.home, ".claude", "tools", "claude-auto");
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "ClaudeAuto.psm1"), `Set-StrictMode -Version Latest\n${line}\n`);
}

test("protected workspaces (local and legacy patterns) stay native-only and refuse routed", () => {
  const sb = sandbox("prot");
  try {
    assert.equal(ws(["protect", "add", "Contoso-Internal"], sb).code, 0);
    assert.notEqual(ws(["protect", "add", "x"], sb).code, 0, "too-short patterns are refused");
    legacyModule(sb, "$script:Protected = '(?i)fabrikam|northwind'   # synthetic legacy names");
    const listed = ws(["protect", "list"], sb).out;
    assert.match(listed, /contoso-internal\s+local/);
    assert.match(listed, /fabrikam\s+legacy/);
    for (const name of ["contoso-internal-ui", "FABRIKAM-app"]) {
      const r = syntheticRepo(sb, name);
      const p = ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r });
      assert.notEqual(p.code, 0);
      assert.match(p.out, /confidential/);
      const rt = ws(["run", "claude-routed", "coding-fast", "-p", "x"], sb, { cwd: r });
      assert.notEqual(rt.code, 0);
      assert.match(rt.out, /native-only/);
    }
    // Detected by origin URL too.
    const r = syntheticRepo(sb, "innocent");
    git(r, "remote", "add", "origin", "https://github.com/acme/Northwind-UI.git");
    assert.match(ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r }).out, /confidential/);
    // Unmatched workspaces are not locked (the native-only default still applies until classified).
    const free = syntheticRepo(sb, "public-lib");
    assert.match(ws(["run", "claude-auto-policy"], sb, { cwd: free }).out, /native-only .*default \(unclassified\)/);
    assert.equal(ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: free }).code, 0);
    // Removing the local pattern unlocks only that name.
    assert.equal(ws(["protect", "remove", "contoso-internal"], sb).code, 0);
    assert.equal(ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: path.join(sb.root, "contoso-internal-ui") }).code, 0);
  } finally { sb.cleanup(); }
});

test("the manifest ships no protected names, and an unreadable legacy list fails closed", () => {
  assert.deepEqual(readJson(path.join(repo, "ignideck.config.json")).claudeAuto.protectedPatterns, []);
  const sb = sandbox("prot-bad");
  try {
    legacyModule(sb, "$script:Protected = '(?i)^(a.*b)$'");
    const r = syntheticRepo(sb, "anything");
    const p = ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r });
    assert.notEqual(p.code, 0);
    assert.match(p.out, /failing closed/);
    assert.notEqual(ws(["migrate", "--from-legacy", "--dry-run"], sb).code, 0, "migration refuses an unreadable list");
  } finally { sb.cleanup(); }
});

test("unsafe routed arguments and non-validated combos are refused", () => {
  const sb = sandbox("unsafe");
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r });
    for (const a of [["--add-dir", ".."], ["--dangerously-skip-permissions"], ["--settings", "x.json"], ["--permission-mode=bypassPermissions"], ["--mcp-config", "m.json"]]) {
      const o = ws(["run", "claude-routed", "coding-fast", ...a], sb, { cwd: r });
      assert.notEqual(o.code, 0); assert.match(o.out, /bypass routed isolation/, a.join(" "));
    }
    assert.match(ws(["run", "claude-routed", "openrouter/some/paid-model"], sb, { cwd: r }).out, /not a validated routing profile/);
  } finally { sb.cleanup(); }
});

test("confirm-fallback without approval waits for authorization (non-interactive)", async () => {
  const sb = sandbox("conf"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "confirm-fallback"], sb, { cwd: r });
    await wsAsync(["run", "claude-auto", "--yes", "-p", "x"], sb, { cwd: r, env: { FAKE_CLAUDE_NATIVE: "subscription", IGNIDECK_OMNIROUTE_URL: m.url } });
    assert.equal(lastRun(sb).recovery.status, "awaiting-authorization", "launch --yes is not approval for confirm-fallback");
  } finally { await m.close(); sb.cleanup(); }
});

test("gateway down: blocked-capacity, then resumable", () => {
  const sb = sandbox("cap"); seedGatewaySecrets(sb);
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r });
    ws(["run", "claude-auto", "--yes", "-p", "x"], sb, { cwd: r, env: { FAKE_CLAUDE_NATIVE: "subscription" } });
    const c = lastRun(sb);
    assert.equal(c.recovery.status, "blocked-capacity");
    const again = ws(["run", "claude-auto-resume", c.runId], sb, { cwd: r });
    assert.match(again.out, /unavailable/);
  } finally { sb.cleanup(); }
});

test("routed execution is disabled on non-validated platforms", async () => {
  const sb = sandbox("plat"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const cfg = readJson(path.join(repo, "ignideck.config.json"));
    cfg.claudeAuto.routed.validatedPlatforms = [];
    const cf = path.join(sb.root, "cfg.json"); fs.writeFileSync(cf, JSON.stringify(cfg));
    const r = syntheticRepo(sb);
    const env = { IGNIDECK_CONFIG_FILE: cf, FAKE_CLAUDE_NATIVE: "subscription", IGNIDECK_OMNIROUTE_URL: m.url };
    ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r, env });
    await wsAsync(["run", "claude-auto", "--yes", "-p", "x"], sb, { cwd: r, env });
    assert.equal(lastRun(sb).recovery.status, "blocked-platform");
    const d = await wsAsync(["run", "claude-routed", "coding-fast", "-p", "x"], sb, { cwd: r, env });
    assert.match(d.out, /disabled on/);
  } finally { await m.close(); sb.cleanup(); }
});

test("Claude Code without isolation flags: routed refused", async () => {
  const sb = sandbox("noiso"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r });
    const d = await wsAsync(["run", "claude-routed", "coding-fast", "-p", "x"], sb, { cwd: r, env: { FAKE_CLAUDE_NO_ISOLATION: "1", IGNIDECK_OMNIROUTE_URL: m.url } });
    assert.match(d.out, /lacks --restricted/);
  } finally { await m.close(); sb.cleanup(); }
});

test("pre-authorized handoff: sanitized isolated routed session, patch applied once, revert, native return", async () => {
  const sb = sandbox("handoff"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  const cap = path.join(sb.root, "capture.jsonl");
  try {
    const r = syntheticRepo(sb);
    const env = { IGNIDECK_OMNIROUTE_URL: m.url, FAKE_CLAUDE_CAPTURE: cap, FAKE_CLAUDE_NATIVE: "subscription", FAKE_CLAUDE_ROUTED: "routed-edit" };
    ws(["run", "claude-auto-policy", "public-fallback", "--combo", "coding-fast", "--auto-continue"], sb, { cwd: r });
    const readmeBefore = fs.readFileSync(path.join(r, "README.md"), "utf8");
    const out = await wsAsync(["run", "claude-auto", "--task", "Fix sum.js", "-p", "x"], sb, { cwd: r, env });
    const c = lastRun(sb);
    assert.equal(c.recovery.status, "routed-applied", out.out);
    assert.equal(c.recovery.autoHandoffs, 1);
    assert.equal(lf(path.join(r, "sum.js")), "export const sum = (a, b) => a + b;\n");
    assert.equal(fs.readFileSync(path.join(r, "README.md"), "utf8"), readmeBefore, "uncommitted work untouched");
    assert.ok(fs.existsSync(path.join(r, "untracked.txt")));

    const [native, routed] = captures(cap);
    assert.equal(native.mode, "NATIVE");
    assert.equal(native.env.ANTHROPIC_BASE_URL, null, "native talks to Anthropic directly");
    assert.equal(routed.mode, "ROUTED");
    for (const f of ["--restricted", "--strict-mcp-config", "--disable-slash-commands"]) assert.ok(routed.argv.includes(f), f);
    assert.equal(routed.argv[routed.argv.indexOf("--tools") + 1], "Read,Edit,Write,Glob,Grep");
    assert.equal(routed.argv[routed.argv.indexOf("--model") + 1], "coding-fast");
    assert.equal(routed.env.ANTHROPIC_BASE_URL, m.url);
    assert.ok(routed.env.hasAuthToken && !routed.env.hasApiKey && !routed.env.hasOauth, "only the gateway key, never subscription credentials");
    assert.ok(routed.env.CLAUDE_CONFIG_DIR.includes("routed-config"), "isolated config dir");
    const copy = routed.cwd;
    assert.ok(!copy.startsWith(r), "routed session runs in a sanitized copy");
    for (const f of [".env", "untracked.txt", "deploy.key"]) assert.ok(!fs.existsSync(path.join(copy, f)), `${f} withheld`);
    assert.ok(fs.readFileSync(path.join(copy, "README.md"), "utf8").includes("uncommitted line"), "tracked working-tree content travels");
    const prompt = routed.argv.at(-1);
    assert.match(prompt, /Fix sum\.js/);
    assert.ok(!prompt.includes(sb.home), "handoff document contains no home path");

    assert.match(ws(["run", "claude-auto-resume", c.runId, "--apply"], sb, { cwd: r }).out, /nothing to resume|already applied/);
    assert.equal(ws(["run", "claude-auto-resume", c.runId, "--revert"], sb, { cwd: r }).code, 0);
    assert.equal(lf(path.join(r, "sum.js")), "export const sum = (a, b) => a - b;\n");
    ws(["run", "claude-auto-resume", c.runId, "--apply"], sb, { cwd: r });
    assert.equal(lastRun(sb).recovery.patch.applied !== null, true);

    const back = ws(["run", "claude-auto-native", c.runId, "-p"], sb, { cwd: r, env: { FAKE_CLAUDE_CAPTURE: cap, FAKE_CLAUDE_NATIVE: "ok" } });
    assert.equal(back.code, 0, back.out);
    const ret = captures(cap).at(-1);
    assert.equal(ret.argv[ret.argv.indexOf("--resume") + 1], c.sessions.find((s) => s.mode === "native").id);
    assert.match(ret.argv.at(-1), /routed session result/);
    assert.equal(lastRun(sb).recovery.status, "native-recovered");
  } finally { await m.close(); sb.cleanup(); }
});

test("failed routed session: partial patch never auto-applied; no provider switching loop", async () => {
  const sb = sandbox("rfail"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "public-fallback", "--auto-continue"], sb, { cwd: r });
    await wsAsync(["run", "claude-auto", "-p", "x"], sb, { cwd: r, env: { IGNIDECK_OMNIROUTE_URL: m.url, FAKE_CLAUDE_NATIVE: "subscription", FAKE_CLAUDE_ROUTED: "routed-fail" } });
    const c = lastRun(sb);
    assert.equal(c.recovery.status, "routed-failed");
    assert.equal(c.recovery.patch.applied, null);
    assert.ok(!fs.existsSync(path.join(r, "partial.js")));
    assert.equal(c.sessions.filter((s) => s.mode === "routed").length, 1);
  } finally { await m.close(); sb.cleanup(); }
});

test("uncertain operation (killed mid-edit) blocks automatic continuation", async () => {
  const sb = sandbox("unc"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "public-fallback", "--auto-continue"], sb, { cwd: r });
    await wsAsync(["run", "claude-auto", "-p", "x"], sb, { cwd: r, env: { IGNIDECK_OMNIROUTE_URL: m.url, FAKE_CLAUDE_NATIVE: "uncertain" } });
    const c = lastRun(sb);
    assert.equal(c.uncertain.length, 1);
    assert.equal(c.uncertain[0].tool, "Edit");
    assert.equal(c.recovery.status, "awaiting-authorization");
    assert.match(fs.readFileSync(path.join(path.dirname(c.recovery.handoff?.doc ?? path.join(sb.data, "state/claude-auto/runs", c.runId, "x")), "handoff-routed.md"), "utf8"), /DO NOT repeat/);
  } finally { await m.close(); sb.cleanup(); }
});

test("a torn journal record blocks automatic continuation and is preserved", async () => {
  const sb = sandbox("torn"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "public-fallback", "--auto-continue"], sb, { cwd: r });
    await wsAsync(["run", "claude-auto", "-p", "x"], sb, { cwd: r, env: { IGNIDECK_OMNIROUTE_URL: m.url, FAKE_CLAUDE_NATIVE: "subscription", FAKE_CLAUDE_TORN_EVENT: "1" } });
    const c = lastRun(sb);
    assert.equal(c.recovery.status, "awaiting-authorization");
    assert.deepEqual(c.uncertain, []);
    assert.deepEqual(c.journalFaults.map((f) => f.id), ["torn.json"]);
    assert.ok(fs.existsSync(path.join(sb.data, "state", "claude-auto", "runs", c.runId, "events", "torn.json")));
  } finally { await m.close(); sb.cleanup(); }
});

test("secret in a tracked file: routed session refused (fail closed)", async () => {
  const sb = sandbox("leak"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const r = syntheticRepo(sb);
    fs.writeFileSync(path.join(r, "config.js"), "const k = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';\n");
    git(r, "add", "config.js"); git(r, "commit", "-qm", "oops");
    ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r });
    const o = await wsAsync(["run", "claude-routed", "coding-fast", "-p", "x"], sb, { cwd: r, env: { IGNIDECK_OMNIROUTE_URL: m.url } });
    assert.notEqual(o.code, 0);
    assert.match(o.out, /possible secrets in tracked files \(config\.js\)/);
    assert.ok(!o.out.includes("abcdefghijklmnopqrstuvwxyz"));
  } finally { await m.close(); sb.cleanup(); }
});

test("non-git workspace: routed refused", async () => {
  const sb = sandbox("nogit"); seedGatewaySecrets(sb);
  const m = await startMockOmniroute();
  try {
    const d = path.join(sb.root, "plain"); fs.mkdirSync(d);
    ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: d });
    const o = await wsAsync(["run", "claude-routed", "coding-fast", "-p", "x"], sb, { cwd: d, env: { IGNIDECK_OMNIROUTE_URL: m.url } });
    assert.match(o.out, /need a git workspace/);
  } finally { await m.close(); sb.cleanup(); }
});
