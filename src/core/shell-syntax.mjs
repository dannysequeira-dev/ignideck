// POSIX shell syntax validation for the repository checks and tests; no installed Ignideck operation needs it.
// The script goes through stdin, never as a path: the WSL launcher (System32\bash.exe) re-parses its arguments in a
// Linux shell, which drops the backslashes of a Windows path, and cannot open C: paths at all.
import { run, which } from "./proc.mjs";

const PROBE_STATUS = 42;
// bash reports a syntax error with 2 (some versions 1), zsh with 1. Anything else is not a verdict on the script.
const SYNTAX_ERROR_STATUS = [1, 2];

// wsl.exe writes its own errors in UTF-16.
const describe = (r) => (r.error?.message || `${r.stderr}${r.stdout}`).replace(/\0/g, "").trim();

// state: "valid" | "invalid" | "unavailable" (missing or unusable interpreter) | "error" (the check did not run
// properly). Only "valid" means the syntax was validated. `exe` and `exec` are replaceable for tests.
export function checkShellSyntax(shell, script, { exe = which(shell), exec = run } = {}) {
  const result = (state, detail, status = null) => ({ shell, exe, state, status, detail });
  // Checked here because the interpreters disagree: Linux and WSL reject CRLF, Git Bash accepts it.
  if (script.includes("\r\n")) return result("invalid", "CRLF line endings; POSIX scripts must use LF");
  if (!exe) return result("unavailable", `${shell} is not on PATH`);
  // A usable interpreter reads stdin and propagates its exit status. A stub or a broken WSL install does not.
  const probe = exec(exe, ["-s"], { input: `exit ${PROBE_STATUS}\n`, timeout: 60000 });
  if (probe.status !== PROBE_STATUS) return result("unavailable", `${exe} is not a usable ${shell} (probe status ${probe.status}) ${describe(probe)}`.trim(), probe.status);
  const r = exec(exe, ["-n"], { input: script, timeout: 60000 });
  if (!r.error && r.status === 0) return result("valid", "", 0);
  if (!r.error && SYNTAX_ERROR_STATUS.includes(r.status)) return result("invalid", describe(r), r.status);
  return result("error", `${exe} failed to run the check (status ${r.status}) ${describe(r)}`.trim(), r.status);
}

// The interpreters that CI must have: bash everywhere, and zsh on Linux and macOS.
export function requiredShells(env = process.env, platform = process.platform) {
  if (!env.CI || env.CI === "false") return [];
  return platform === "win32" ? ["bash"] : ["bash", "zsh"];
}

// "pass", "fail", or "unvalidated": only an optional interpreter that is unavailable may go unvalidated.
export function syntaxVerdict(r, required = requiredShells()) {
  if (r.state === "valid") return "pass";
  return r.state === "unavailable" && !required.includes(r.shell) ? "unvalidated" : "fail";
}
