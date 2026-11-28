// Test double for the Claude Code CLI. It never contacts any service. It runs the hooks registered through
// --settings exactly as Claude Code would (JSON on stdin), simulates a scenario, and records what it received.
// Scenario: FAKE_CLAUDE_<MODE> (MODE = NATIVE | ROUTED, from CLAUDE_AUTO_MODE) or FAKE_CLAUDE_SCENARIO.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
if (argv.includes("--version")) { console.log(`${process.env.FAKE_CLAUDE_VERSION || "2.1.332"} (Claude Code)`); process.exit(0); }
if (argv.includes("--help")) {
  console.log(process.env.FAKE_CLAUDE_NO_ISOLATION ? "--settings <file>" : "--restricted --strict-mcp-config --disable-slash-commands --tools <tools...> --settings <file-or-json> --plugin-dir <path>");
  process.exit(0);
}
const mode = (process.env.CLAUDE_AUTO_MODE || "native").toUpperCase();
const scenario = process.env[`FAKE_CLAUDE_${mode}`] || process.env.FAKE_CLAUDE_SCENARIO || "ok";
const cwd = process.cwd();

if (process.env.FAKE_CLAUDE_CAPTURE) {
  fs.appendFileSync(process.env.FAKE_CLAUDE_CAPTURE, JSON.stringify({
    mode, scenario, argv, cwd,
    env: {
      ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL ?? null, hasAuthToken: !!process.env.ANTHROPIC_AUTH_TOKEN,
      hasApiKey: !!process.env.ANTHROPIC_API_KEY, hasOauth: !!process.env.CLAUDE_CODE_OAUTH_TOKEN,
      CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR ?? null,
      // Every variable that can select a model, a provider or deferred tool loading.
      models: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(ANTHROPIC_\w*MODEL\w*|CLAUDE_CODE_\w*MODEL\w*|CLAUDE_CODE_USE_\w+|ENABLE_TOOL_SEARCH)$/i.test(k))),
    },
  }) + "\n");
}

const settingsIdx = argv.indexOf("--settings");
const hooks = settingsIdx >= 0 ? JSON.parse(fs.readFileSync(argv[settingsIdx + 1], "utf8")).hooks ?? {} : {};
const sid = `fake-${mode.toLowerCase()}-${process.pid}`;
function fire(event, extra = {}) {
  for (const group of hooks[event] ?? []) for (const h of group.hooks ?? []) {
    const m = /^node "(.+)"$/.exec(h.command);
    if (!m) continue;
    spawnSync(process.execPath, [m[1]], { input: JSON.stringify({ hook_event_name: event, session_id: sid, cwd, ...extra }), env: process.env });
  }
}
let n = 0;
const tool = (name, input, ok = true) => {
  const id = `toolu_${++n}`;
  fire("PreToolUse", { tool_name: name, tool_use_id: id, tool_input: input });
  if (ok !== null) fire(ok ? "PostToolUse" : "PostToolUseFailure", { tool_name: name, tool_use_id: id, ...(ok ? {} : { error: "failed" }) });
  return id;
};

if (process.env.FAKE_CLAUDE_TORN_EVENT) fs.writeFileSync(path.join(process.env.CLAUDE_AUTO_EVENTS, "torn.json"), "{");
fire("SessionStart", { source: argv.includes("--resume") ? "resume" : "startup" });
switch (scenario) {
  case "ok":
    tool("Read", { file_path: path.join(cwd, "README.md") });
    fire("Stop"); fire("SessionEnd", { reason: "exit" });
    process.exit(0);
  case "subscription":
    tool("Read", { file_path: path.join(cwd, "README.md") });
    fire("StopFailure", { error: "rate_limit", error_details: "429", last_assistant_message: "API Error: Request rejected (429) · Claude AI usage limit reached. Your limit will reset at 7pm. token=sk-ant-api03-SHOULDNOTLEAK123456" });
    fire("SessionEnd", { reason: "exit" });
    process.exit(1);
  case "ratelimit":
    fire("StopFailure", { error: "rate_limit", error_details: "429 Too Many Requests", last_assistant_message: "API Error: Rate limit reached" });
    fire("SessionEnd", { reason: "exit" });
    process.exit(1);
  case "uncertain":
    tool("Edit", { file_path: path.join(cwd, "src.js"), old_string: "a", new_string: "b" }, null);   // started, never confirmed
    fire("StopFailure", { error: "rate_limit", last_assistant_message: "You've hit your session limit · resets 3pm" });
    process.exit(1);   // killed: no SessionEnd
  case "routed-edit": {
    tool("Read", { file_path: path.join(cwd, "sum.js") });
    fs.writeFileSync(path.join(cwd, "sum.js"), "export const sum = (a, b) => a + b;\n");
    tool("Edit", { file_path: path.join(cwd, "sum.js") });
    fire("Stop"); fire("SessionEnd", { reason: "exit" });
    process.exit(0);
  }
  case "routed-fail":
    fs.writeFileSync(path.join(cwd, "partial.js"), "partial\n");
    tool("Write", { file_path: path.join(cwd, "partial.js") });
    fire("StopFailure", { error: "server_error", error_details: "502 all providers unavailable" });
    fire("SessionEnd", { reason: "exit" });
    process.exit(1);
  default:
    fire("SessionEnd", { reason: "exit" });
    process.exit(0);
}
