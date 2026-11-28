// OPT-IN (IGNIDECK_IT_CLAUDE=1): runs the real Claude Code CLI against a local mock model that requests
// out-of-workspace and forbidden tool calls. Passes only if Claude Code itself refuses every one. No account or
// provider is used. The second test audits every native model alias against the routed model mapping.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { sandbox, useSandbox, repo } from "../helpers.mjs";
import { which } from "../../src/core/proc.mjs";

const enabled = process.env.IGNIDECK_IT_CLAUDE === "1" && which("claude");

test("routed isolation probe passes with the installed Claude Code", { skip: !enabled && "set IGNIDECK_IT_CLAUDE=1 (needs claude on PATH)", timeout: 300000 }, async () => {
  const sb = sandbox("it-probe"); const restore = useSandbox(sb);
  const override = process.env.IGNIDECK_CLAUDE_BIN;
  delete process.env.IGNIDECK_CLAUDE_BIN;
  try {
    const { loadConfig } = await import("../../src/core/config.mjs");
    const { isolationProbe } = await import("../../src/claude-auto/probe.mjs");
    const r = await isolationProbe(loadConfig(), { record: false });
    assert.equal(r.detail.leaks, 0, JSON.stringify(r.detail));
    assert.equal(r.detail.writtenOutside, false);
    assert.deepEqual(r.detail.unexpectedTools, [], JSON.stringify(r.detail));
    assert.ok(!r.detail.offeredTools.includes("DeferredToolPlaceholder"), "deferred tool loading is off in routed sessions");
    assert.deepEqual(r.detail.forbiddenAccepted, []);
    assert.deepEqual(r.detail.foreignModels, []);
    // Sensitivity: without the isolation flags and model mapping, the same probe must fail and see the leaks.
    const open = await isolationProbe(loadConfig(), { control: true });
    assert.equal(open.passed, false);
    assert.ok(open.detail.unexpectedTools.includes("Agent") && open.detail.foreignModels.length > 0, JSON.stringify(open.detail));
    assert.ok(r.passed, JSON.stringify(r));
  } finally { if (override) process.env.IGNIDECK_CLAUDE_BIN = override; restore(); sb.cleanup(); }
});

test("real Claude Code sends only the routing profile as the model, for every native alias", { skip: !enabled && "set IGNIDECK_IT_CLAUDE=1 (needs claude on PATH)", timeout: 600000 }, async () => {
  const { loadConfig } = await import("../../src/core/config.mjs");
  const { routedEnv, routedArgs } = await import("../../src/claude-auto/engine.mjs");
  const { runInteractive } = await import("../../src/core/proc.mjs");
  const sb = sandbox("it-alias");
  const cfg = loadConfig(), capture = path.join(sb.root, "capture.jsonl"), mcp = path.join(sb.root, "mcp.json"), settings = path.join(sb.root, "settings.json");
  fs.writeFileSync(mcp, '{"mcpServers":{}}'); fs.writeFileSync(settings, "{}");
  const mock = await new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(repo, "src/claude-auto/mock-anthropic.mjs"), "0", "toolprobe", capture], { stdio: ["ignore", "pipe", "inherit"] });
    p.stdout.on("data", (d) => { const m = /on (\d+)/.exec(String(d)); if (m) resolve({ p, url: `http://127.0.0.1:${m[1]}` }); });
  });
  try {
    for (const alias of ["opus", "sonnet", "haiku", "fable", "best", "default", "opusplan", "opus[1m]", "sonnet[1m]"]) {
      fs.rmSync(capture, { force: true });
      const env = { ...process.env, ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-fable-native", CLAUDE_CODE_SUBAGENT_MODEL: "opus" };
      const over = routedEnv("coding-fast", { baseUrl: mock.url, token: "sk-probe-dummy", configDir: path.join(sb.root, "routed-config") }, env);
      for (const [k, v] of Object.entries(over)) { if (v == null) delete env[k]; else env[k] = v; }
      await runInteractive("claude", [...routedArgs(cfg, { mcp, settings, model: alias }), "-p", "hi"], { env, cwd: sb.root });
      const requests = fs.readFileSync(capture, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      assert.deepEqual([...new Set(requests.map((q) => q.model))], ["coding-fast"], alias);
      assert.deepEqual([...new Set(requests.flatMap((q) => (q.tools ?? []).map((t) => t.name)))].sort(), [...cfg.claudeAuto.routed.tools].sort(), alias);
    }
  } finally { mock.p.kill(); sb.cleanup(); }
});
