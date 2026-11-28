import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { sandbox, useSandbox, repo } from "../helpers.mjs";
import * as S from "../../src/claude-auto/state.mjs";

const HOOK = path.join(repo, "src", "claude-auto", "hook.mjs");

test("failure classification: 13/13 validated fixtures", () => {
  const cases = [
    [{ error: "rate_limit", last_assistant_message: "API Error: Request rejected (429) · Claude AI usage limit reached. Your limit will reset at 7pm." }, "subscription_exhausted"],
    [{ error: "rate_limit", last_assistant_message: "You've hit your session limit · resets 3pm (America/Costa_Rica)" }, "subscription_exhausted"],
    [{ error: "rate_limit", error_details: "429 Too Many Requests", last_assistant_message: "API Error: Rate limit reached" }, "rate_limited"],
    [{ error: "rate_limit", last_assistant_message: "API Error: 429 Resource exhausted" }, "rate_limited"],
    [{ error: "billing_error", last_assistant_message: "You're out of extra usage · resets Dec 1" }, "subscription_exhausted"],
    [{ error: "billing_error", last_assistant_message: "Credit balance is too low" }, "billing_error"],
    [{ error: "max_output_tokens" }, "max_output_tokens"],
    [{ error: "invalid_request", last_assistant_message: "prompt is too long: 250000 tokens > 200000 maximum" }, "context_exhausted"],
    [{ error: "invalid_request", last_assistant_message: "messages: text content blocks must be non-empty" }, "api_error"],
    [{ error: "authentication_failed" }, "auth_failure"],
    [{ error: "oauth_org_not_allowed" }, "auth_failure"],
    [{ error: "server_error", error_details: "529 overloaded" }, "server_error"],
    [{ error: "unknown" }, "api_error"],
  ];
  for (const [e, want] of cases) assert.equal(S.classify(e), want, JSON.stringify(e));
});

function hook(sb, id, event) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(event), env: { ...sb.env, CLAUDE_AUTO_RUN: id, CLAUDE_AUTO_MODE: "native", CLAUDE_AUTO_EVENTS: path.join(S.runDir(id), "events") } });
  assert.equal(r.status, 0);
  assert.equal(String(r.stdout), "", "hooks never print");
}

test("journal folding: confirmed tools, uncertain interrupted mutation, redacted failure, idempotent sync", () => {
  const sb = sandbox("ca"); const restore = useSandbox(sb);
  try {
    const id = S.newRun({ workspace: sb.root, task: "fix token=abcdefghijklmnop123456", origin: "test", policy: { policy: "native-only", source: "default" }, git: { isRepo: false } });
    assert.ok(!S.readCheckpoint(id).task.includes("abcdefghijklmnop123456"));
    hook(sb, id, { hook_event_name: "SessionStart", session_id: "s1", source: "startup" });
    hook(sb, id, { hook_event_name: "PreToolUse", session_id: "s1", tool_name: "Read", tool_use_id: "t1", tool_input: { file_path: path.join(sb.root, "a.js") }, cwd: sb.root });
    hook(sb, id, { hook_event_name: "PostToolUse", session_id: "s1", tool_name: "Read", tool_use_id: "t1" });
    hook(sb, id, { hook_event_name: "PreToolUse", session_id: "s1", tool_name: "Bash", tool_use_id: "t2", tool_input: { command: "deploy --password hunter2secret9" } });
    hook(sb, id, { hook_event_name: "PostToolUseFailure", session_id: "s1", tool_name: "Bash", tool_use_id: "t2", is_interrupt: true, error: "interrupted" });
    hook(sb, id, { hook_event_name: "PreToolUse", session_id: "s1", tool_name: "Write", tool_use_id: "t3", tool_input: { file_path: "/etc/elsewhere" }, cwd: sb.root });
    hook(sb, id, { hook_event_name: "StopFailure", session_id: "s1", error: "rate_limit", last_assistant_message: "Claude AI usage limit reached, resets 7pm. key sk-ant-api03-XYZXYZXYZXYZXYZ" });
    const c = S.sync(id);
    assert.equal(c.toolCount, 2);
    assert.equal(c.lastConfirmed.tool_use_id, "t2");
    assert.equal(c.uncertain.length, 1);
    assert.equal(c.uncertain[0].tool, "Bash");
    assert.ok(!JSON.stringify(c).includes("hunter2secret9"));
    assert.equal(c.pending.t3.summary, "[outside the workspace]");
    assert.equal(c.lastFailure.class, "subscription_exhausted");
    assert.ok(!c.lastFailure.detail.includes("XYZXYZXYZ"));
    assert.deepEqual(fs.readdirSync(path.join(S.runDir(id), "events")), [], "applied journal files removed");
    S.settlePending(id);
    const c2 = S.sync(id);
    assert.equal(c2.uncertain.length, 2, "pending mutation without completion becomes uncertain");
    assert.equal(Object.keys(c2.pending).length, 0);
    assert.equal(S.sync(id).toolCount, 2, "sync is idempotent");
  } finally { restore(); sb.cleanup(); }
});

test("hook is inert outside a claude-auto run and on malformed input", () => {
  const sb = sandbox("inert");
  try {
    const r1 = spawnSync(process.execPath, [HOOK], { input: "{}", env: { ...sb.env, CLAUDE_AUTO_RUN: "", CLAUDE_AUTO_EVENTS: "" } });
    assert.equal(r1.status, 0);
    const ev = path.join(sb.root, "events"); fs.mkdirSync(ev);
    const r2 = spawnSync(process.execPath, [HOOK], { input: "not json", env: { ...sb.env, CLAUDE_AUTO_RUN: "x", CLAUDE_AUTO_EVENTS: ev } });
    assert.equal(r2.status, 0);
    assert.ok(fs.existsSync(path.join(sb.root, "hook-errors.log")));
  } finally { sb.cleanup(); }
});
