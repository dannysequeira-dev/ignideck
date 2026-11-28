// The routed isolation gate: a passed probe bound to OS, CPU architecture and installed Claude Code version.
// SIMULATED: seeded probe records, Claude Code test double and mock OmniRoute.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, useSandbox, ws, wsAsync, syntheticRepo, runOf, checkpoint, readJson, repo, seedProbe, FAKE_CLAUDE_VERSION } from "../helpers.mjs";
import { startMockOmniroute } from "../mocks/mock-omniroute.mjs";
import { routedPlatformCheck, startRouted } from "../../src/claude-auto/engine.mjs";
import * as S from "../../src/claude-auto/state.mjs";

const manifest = readJson(path.join(repo, "ignideck.config.json"));

test("shipped manifest: only win32-x64 is validated; Windows ARM64 and other platforms need probe and opt-in", () => {
  assert.deepEqual(manifest.claudeAuto.routed.validatedPlatforms, ["win32-x64"]);
  const sb = sandbox("gate-matrix"); const restore = useSandbox(sb);
  try {
    const check = (platform, arch, cfg = manifest) => routedPlatformCheck(cfg, { platform, arch, claudeVersion: FAKE_CLAUDE_VERSION });
    assert.match(check("win32", "x64").reason, /no isolation probe/, "Windows needs a probe too");
    seedProbe(sb, { platform: "win32", arch: "x64" });
    assert.equal(check("win32", "x64").ok, true);
    assert.match(check("win32", "arm64").reason, /recorded on win32-x64/);
    for (const [platform, arch] of [["win32", "arm64"], ["linux", "x64"], ["darwin", "arm64"]]) {
      seedProbe(sb, { platform, arch });
      assert.match(check(platform, arch).reason, /not validated/, `${platform}-${arch}`);
      for (const notTrue of [false, "true", "false", 1]) {
        seedProbe(sb, { platform, arch }, { allowUnvalidatedRoutedPlatform: notTrue });
        assert.equal(check(platform, arch).ok, false, `opt-in ${JSON.stringify(notTrue)}`);
      }
      seedProbe(sb, { platform, arch }, { allowUnvalidatedRoutedPlatform: true });
      assert.match(check(platform, arch).basis, /owner opt-in/);
    }
    // A manifest entry without an architecture validates nothing.
    const osOnly = structuredClone(manifest); osOnly.claudeAuto.routed.validatedPlatforms = ["win32"];
    seedProbe(sb, { platform: "win32", arch: "x64" });
    assert.equal(check("win32", "x64", osOnly).ok, false);
  } finally { restore(); sb.cleanup(); }
});

test("the opt-in never replaces the probe, and incomplete or unverifiable records are rejected", () => {
  const sb = sandbox("gate-records"); const restore = useSandbox(sb);
  try {
    const host = { platform: "linux", arch: "x64", claudeVersion: FAKE_CLAUDE_VERSION };
    const optIn = { allowUnvalidatedRoutedPlatform: true };
    for (const bad of [{ passed: false }, { passed: "true" }, { platform: "darwin" }, { arch: "arm64" }, { arch: undefined },
      { claudeVersion: "2.1.331" }, { claudeVersion: undefined }, { claudeVersion: null }, { claudeVersion: "test-double" }]) {
      seedProbe(sb, { platform: "linux", arch: "x64", ...bad }, optIn);
      assert.equal(routedPlatformCheck(manifest, host).ok, false, JSON.stringify(bad));
    }
    seedProbe(sb, { platform: "linux", arch: "x64", claudeVersion: null }, optIn);
    assert.match(routedPlatformCheck(manifest, { ...host, claudeVersion: null }).reason, /cannot be determined/, "null never matches null");
  } finally { restore(); sb.cleanup(); }
});

const otherArch = process.arch === "arm64" ? "x64" : "arm64";
const CASES = [
  { name: "missing probe", probe: null, reason: /no isolation probe/ },
  { name: "failed probe", probe: { passed: false }, reason: /did not pass/ },
  { name: "architecture mismatch", probe: { arch: otherArch }, reason: /recorded on/ },
  { name: "OS mismatch", probe: { platform: "aix" }, reason: /recorded on aix/ },
  { name: "Claude Code upgrade", probe: {}, env: { FAKE_CLAUDE_VERSION: "2.1.333" }, reason: /covers Claude Code 2\.1\.332, but 2\.1\.333/ },
  { name: "valid matching probe", probe: {}, ok: true },
];

// Both entry points through the real CLI, plus native execution while routing is blocked.
for (const c of CASES) {
  test(`${c.name}: claude-routed and claude-auto handoff ${c.ok ? "run" : "are refused"}; native is unaffected`, async () => {
    const sb = sandbox("gate-e2e");
    const secrets = path.join(sb.data, "secrets");
    fs.mkdirSync(secrets, { recursive: true });
    fs.writeFileSync(path.join(secrets, "TEST-ONLY-plain.json"), JSON.stringify({ "omniroute.inference": "test-inference-token", "omniroute.read": "test-read-token" }));
    if (c.probe) seedProbe(sb, c.probe);
    const m = await startMockOmniroute();
    try {
      const r = syntheticRepo(sb);
      const cap = path.join(sb.root, "capture.jsonl");
      const env = { ...c.env, IGNIDECK_OMNIROUTE_URL: m.url, FAKE_CLAUDE_CAPTURE: cap };
      const launched = () => (fs.existsSync(cap) ? fs.readFileSync(cap, "utf8").trim().split("\n").map((l) => JSON.parse(l).mode) : []);
      assert.equal(ws(["run", "claude-auto-policy", "public-fallback", "--auto-continue"], sb, { cwd: r }).code, 0);

      const direct = await wsAsync(["run", "claude-routed", "coding-fast", "-p", "x"], sb, { cwd: r, env });
      if (c.ok) { assert.equal(direct.code, 0, direct.out); assert.deepEqual(launched(), ["ROUTED"]); }
      else { assert.notEqual(direct.code, 0); assert.match(direct.out, c.reason); assert.deepEqual(launched(), []); }

      fs.rmSync(cap, { force: true });
      const auto = await wsAsync(["run", "claude-auto", "-p", "x"], sb, { cwd: r, env: { ...env, FAKE_CLAUDE_NATIVE: "subscription" } });
      const cp = runOf(sb, auto.out);
      if (c.ok) assert.deepEqual(launched(), ["NATIVE", "ROUTED"], auto.out);
      else {
        assert.deepEqual(launched(), ["NATIVE"], auto.out);
        assert.equal(cp.recovery.status, "blocked-platform");
        assert.match(cp.recovery.note, c.reason);
        // A later resume is gated as well.
        await wsAsync(["run", "claude-auto-resume", cp.runId, "--yes"], sb, { cwd: r, env });
        assert.deepEqual(launched(), ["NATIVE"]);
        assert.equal(checkpoint(sb, cp.runId).recovery.status, "blocked-platform");
      }

      const native = ws(["run", "claude-auto", "-p", "hi"], sb, { cwd: r, env: { ...env, FAKE_CLAUDE_NATIVE: "ok" } });
      assert.equal(native.code, 0, native.out);
      assert.equal(runOf(sb, native.out).status, "native-ended");
    } finally { await m.close(); sb.cleanup(); }
  });
}

test("the launch point itself is gated: a stale probe launches nothing and reads no credential", async () => {
  const sb = sandbox("gate-launch"); const restore = useSandbox(sb);
  try {
    seedProbe(sb, { claudeVersion: "0.0.1" });
    const r = syntheticRepo(sb);
    const id = S.newRun({ workspace: r, task: "x", origin: "claude-routed", policy: { policy: "public-fallback" }, git: {} });
    const store = () => assert.fail("no credential may be read");
    await assert.rejects(startRouted({ cfg: manifest, store }, id, "coding-fast", ["-p", "x"], false), /covers Claude Code 0\.0\.1/);
    assert.equal(S.readCheckpoint(id).recovery.status, "blocked-platform");
    assert.ok(!S.readCheckpoint(id).activeChild);
  } finally { restore(); sb.cleanup(); }
});
