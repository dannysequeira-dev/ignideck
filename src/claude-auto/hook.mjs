// claude-auto hook (registered only through --settings for a claude-auto run). Node, not a shell script: a shell
// hook can be killed before it finishes when `claude -p` exits after an API error (verified on Windows).
// Writes one minimal, redacted event file (flushed, then renamed into place) into the run journal; state.mjs folds
// the journal into checkpoint.json. Never blocks, never prints, always exits 0.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { writeFileAtomic } from "../core/fsx.mjs";
import { redact } from "../core/redact.mjs";

const dir = process.env.CLAUDE_AUTO_EVENTS;
if (!process.env.CLAUDE_AUTO_RUN || !dir) process.exit(0);

// File tools: path relative to the session cwd (outside paths are not recorded). Other tools: redacted, truncated.
const summary = (ti, cwd) => {
  const p = ti.file_path ?? ti.notebook_path;
  if (p) {
    const rel = cwd ? path.relative(cwd, p) : p;
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : "[outside the workspace]";
  }
  return redact(ti.command ?? ti.pattern ?? ti.path ?? "", 120);
};

try {
  const e = JSON.parse(fs.readFileSync(0, "utf8"));
  const ti = e.tool_input ?? {};
  const ev = e.hook_event_name;
  const rec = {
    at: new Date().toISOString(), mode: process.env.CLAUDE_AUTO_MODE || "native", event: ev, session_id: e.session_id,
    source: e.source, reason: e.reason, tool_name: e.tool_name, tool_use_id: e.tool_use_id, is_interrupt: e.is_interrupt,
    summary: ev === "PreToolUse" ? summary(ti, e.cwd) : undefined,
    error: ev === "StopFailure" ? e.error : ev === "PostToolUseFailure" ? redact(e.error, 120) : undefined,
    error_details: ev === "StopFailure" ? redact(e.error_details, 200) : undefined,
    last_assistant_message: ev === "StopFailure" ? redact(e.last_assistant_message, 300) : undefined,
  };
  // The name is the event's identity: unique and never reused. The leading time only helps a person reading the directory.
  const name = `${String(Date.now()).padStart(15, "0")}-${process.pid}-${crypto.randomBytes(8).toString("hex")}.json`;
  writeFileAtomic(path.join(dir, name), JSON.stringify(rec));
} catch (err) {
  try { fs.appendFileSync(path.join(dir, "..", "hook-errors.log"), `${new Date().toISOString()} ${redact(err?.message, 200)}\n`); } catch {}
}
process.exit(0);
