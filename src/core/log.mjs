// Console output and the installation log. Everything passes through redaction and home-path tildification.
import fs from "node:fs";
import path from "node:path";
import { redact } from "./redact.mjs";
import { tildify, home } from "./platform.mjs";

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);

let logFile = null;
export function setLogFile(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  logFile = file;
}

export function clean(msg) {
  const h = home();
  let s = redact(String(msg));
  if (h) s = s.split(h).join("~").split(h.replace(/\\/g, "/")).join("~");
  return s;
}

function emit(level, prefix, msg, stream = process.stdout) {
  const text = clean(msg);
  stream.write(`${prefix}${text}\n`);
  if (logFile) fs.appendFileSync(logFile, `${new Date().toISOString()} ${level} ${text}\n`);
}

export const log = {
  info: (m) => emit("INFO", "", m),
  step: (m) => emit("STEP", c(36, "> "), m),
  ok: (m) => emit("OK", c(32, "ok "), m),
  warn: (m) => emit("WARN", c(33, "warn "), m, process.stderr),
  error: (m) => emit("ERROR", c(31, "error "), m, process.stderr),
  say: (tag, m, tone = 36) => emit("INFO", c(tone, `[${tag}] `), m),
  tildify,
};
