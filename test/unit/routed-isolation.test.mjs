// Native/routed separation. SIMULATED: Claude Code test double and mock OmniRoute. The same properties are checked
// against the real CLI by test/integration/isolation-probe.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, ws, wsAsync, syntheticRepo, seedProbe } from "../helpers.mjs";
import { startMockOmniroute } from "../mocks/mock-omniroute.mjs";
import { loadConfig } from "../../src/core/config.mjs";
import { routedEnv, ROUTED_MODEL_ENV } from "../../src/claude-auto/engine.mjs";
import { unexpectedTools, PLACEHOLDER_TOOL } from "../../src/claude-auto/probe.mjs";

const cfg = loadConfig();
const COMBOS = Object.keys(cfg.routing.profiles);
const NATIVE_POLLUTION = {
  ANTHROPIC_MODEL: "opusplan", ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-fable-native", ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-native",
  ANTHROPIC_SMALL_FAST_MODEL: "claude-haiku-native", CLAUDE_CODE_SUBAGENT_MODEL: "sonnet", CLAUDE_CODE_AUTO_MODE_MODEL: "opus",
  CLAUDE_CODE_BG_CLASSIFIER_MODEL: "haiku", CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL: "best", ANTHROPIC_CUSTOM_MODEL_OPTION: "claude-custom",
  CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_BEDROCK_BASE_URL: "http://127.0.0.1:1", ANTHROPIC_CUSTOM_HEADERS: "x-native: 1", ENABLE_TOOL_SEARCH: "true",
};

test("routedEnv maps every alias to the profile and strips every inherited model or provider variable", () => {
  for (const combo of COMBOS) {
    const env = routedEnv(combo, { baseUrl: "http://127.0.0.1:20128", token: "t", configDir: "/isolated" }, { ...NATIVE_POLLUTION, PATH: "/bin" });
    for (const k of ROUTED_MODEL_ENV) assert.equal(env[k], combo, k);
    for (const k of Object.keys(NATIVE_POLLUTION)) assert.ok(env[k] === null || env[k] === combo || (k === "ENABLE_TOOL_SEARCH" && env[k] === "false"), `${k}=${env[k]}`);
    assert.ok(!("PATH" in env));
    assert.deepEqual([env.ANTHROPIC_API_KEY, env.CLAUDE_CODE_OAUTH_TOKEN], [null, null]);
  }
  for (const alias of ["OPUS", "SONNET", "HAIKU", "FABLE"]) assert.ok(ROUTED_MODEL_ENV.includes(`ANTHROPIC_DEFAULT_${alias}_MODEL`), alias);
});

test("all seven combos: routed sessions carry only the combo, an isolated config dir and no agent tool", async () => {
  const sb = sandbox("seven");
  seedProbe(sb);
  const secrets = path.join(sb.data, "secrets");
  fs.mkdirSync(secrets, { recursive: true });
  fs.writeFileSync(path.join(secrets, "TEST-ONLY-plain.json"), JSON.stringify({ "omniroute.inference": "test-inference-token", "omniroute.read": "test-read-token" }));
  const m = await startMockOmniroute({ combos: COMBOS });
  try {
    assert.equal(COMBOS.length, 7);
    // The native side has the strategy installed; none of it may appear in a routed session.
    assert.equal(ws(["install", "--components", "claude-code", "--yes"], sb).code, 0);
    const r = syntheticRepo(sb);
    assert.equal(ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r }).code, 0);
    for (const combo of COMBOS) {
      const cap = path.join(sb.root, `${combo}.jsonl`);
      const out = await wsAsync(["run", "claude-routed", combo, "-p", "x"], sb, { cwd: r, env: { ...NATIVE_POLLUTION, IGNIDECK_OMNIROUTE_URL: m.url, FAKE_CLAUDE_CAPTURE: cap } });
      assert.equal(out.code, 0, out.out);
      const s = JSON.parse(fs.readFileSync(cap, "utf8").trim());
      assert.equal(s.argv[s.argv.indexOf("--model") + 1], combo);
      const { ENABLE_TOOL_SEARCH, ...models } = s.env.models;
      assert.equal(ENABLE_TOOL_SEARCH, "false");
      assert.deepEqual(Object.keys(models).sort(), [...ROUTED_MODEL_ENV].sort(), "nothing inherited survives");
      assert.ok(Object.values(models).every((v) => v === combo), JSON.stringify(models));
      const configDir = s.env.CLAUDE_CONFIG_DIR;
      assert.ok(configDir !== sb.claude && configDir.includes("routed-config"));
      assert.ok(!fs.existsSync(path.join(configDir, "agents")) && !fs.existsSync(path.join(configDir, "settings.json")));
      const injected = JSON.parse(fs.readFileSync(s.argv[s.argv.indexOf("--settings") + 1], "utf8"));
      for (const t of ["Agent", "Task"]) assert.ok(injected.permissions.deny.includes(t), t);
      assert.ok(!injected.model);
      assert.ok(!s.argv[s.argv.indexOf("--tools") + 1].split(",").includes("Agent"));
      assert.ok(!out.out.includes("test-inference-token"), "gateway key never printed");
    }
  } finally { await m.close(); sb.cleanup(); }
});

test("claude-routed refuses arguments that would replace the profile with a native model", () => {
  const sb = sandbox("model-arg");
  try {
    const r = syntheticRepo(sb);
    ws(["run", "claude-auto-policy", "public-fallback"], sb, { cwd: r });
    for (const a of [["--model", "opus"], ["--model=fable"], ["--fallback-model", "sonnet"], ["--agent", "architect"], ["--agents", "{}"]]) {
      const o = ws(["run", "claude-routed", "coding-fast", ...a], sb, { cwd: r });
      assert.notEqual(o.code, 0);
      assert.match(o.out, /bypass routed isolation/, a.join(" "));
    }
  } finally { sb.cleanup(); }
});

test("probe tool check: only allowed tools and the inert deferred placeholder are tolerated", () => {
  const allowed = cfg.claudeAuto.routed.tools;
  const stub = { name: PLACEHOLDER_TOOL, input_schema: { type: "object", properties: {} }, defer_loading: true };
  assert.deepEqual(unexpectedTools([{ tools: [{ name: "Read" }, stub] }], allowed), []);
  assert.deepEqual(unexpectedTools([{ tools: [{ ...stub, input_schema: { type: "object", properties: { command: {} } } }] }], allowed), [PLACEHOLDER_TOOL]);
  assert.deepEqual(unexpectedTools([{ tools: [{ ...stub, type: "bash_20250124" }] }], allowed), [PLACEHOLDER_TOOL]);
  assert.deepEqual(unexpectedTools([{ tools: [{ name: "Read" }] }, { tools: [{ name: "Agent" }, { type: "web_search" }] }], allowed), ["Agent", "web_search"]);
});
