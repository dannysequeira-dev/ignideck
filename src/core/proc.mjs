// Process helpers. Commands never go through a shell, secrets are passed only through stdin or the child's
// environment (never as arguments), and output is captured as UTF-8.
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { envVar } from "./platform.mjs";

const isWin = process.platform === "win32";

export function run(cmd, args = [], { input, env, cwd, timeout = 120000 } = {}) {
  const r = spawnSync(cmd, args, {
    input,
    env: env ? { ...process.env, ...env } : process.env,
    cwd,
    encoding: "utf8",
    timeout,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: r.error ? -1 : r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error };
}

// Locate an executable on PATH (PATHEXT-aware on Windows). Returns null when absent.
export function which(name) {
  const exts = isWin ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").map((e) => e.toLowerCase()) : [""];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of isWin && !path.extname(name) ? exts : [""]) {
      const p = path.join(dir.replace(/^"|"$/g, ""), name + ext);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        // Windows App Execution Aliases (WindowsApps\*.exe) are reparse points that stat cannot follow.
        try { if (isWin && fs.lstatSync(p)) return p; } catch {}
      }
    }
  }
  return null;
}

export function version(cmd, args = ["--version"]) {
  // IGNIDECK_CLAUDE_BIN (a test double or a non-PATH install) is the Claude Code executable everywhere.
  const override = cmd === "claude" && envVar("CLAUDE_BIN");
  if (override) {
    const r = run(/\.(m?js|cjs)$/.test(override) ? process.execPath : override, [...(/\.(m?js|cjs)$/.test(override) ? [override] : []), ...args], { timeout: 30000 });
    return (/(\d+\.\d+\.\d+)/.exec(r.stdout + r.stderr) || [])[1] ?? null;
  }
  if (!which(cmd)) return null;
  const r = run(resolveExe(cmd)[0], [...resolveExe(cmd).slice(1), ...args], { timeout: 30000 });
  const m = /(\d+\.\d+\.\d+)/.exec(r.stdout + r.stderr);
  return m ? m[1] : null;
}

// Node cannot spawn .cmd/.bat files without a shell (CVE-2024-27980 hardening). Resolve npm-style shims to the
// script they wrap so arguments are never re-parsed by cmd.exe.
export function resolveExe(name) {
  const p = which(name);
  if (!p) throw new Error(`'${name}' is not on PATH.`);
  if (!isWin || !/\.(cmd|bat)$/i.test(p)) return [p];
  const text = fs.readFileSync(p, "utf8");
  // Every script the shim references. Current npm shims first run a helper (npm-prefix.js) and then the CLI, so
  // prefer <name>-cli.js / <name>.js, else the last referenced script (the one the shim executes).
  const found = [...text.matchAll(/%~?dp0%?\\?([^\s"%]+\.(?:js|mjs|cjs))/gi)].map((m) => path.join(path.dirname(p), m[1])).filter((s) => fs.existsSync(s));
  const base = name.toLowerCase().replace(/\.(cmd|bat)$/, "");
  const script = found.find((s) => [`${base}-cli`, base].includes(path.basename(s).toLowerCase().replace(/\.[mc]?js$/, ""))) ?? found.at(-1);
  if (script) return [process.execPath, script];
  throw new Error(`'${name}' resolves to ${p}, a batch shim that cannot be run safely without a shell.`);
}

// Run interactively (inherits the terminal). The parent ignores Ctrl+C while the child owns the terminal.
// `cmd` is a name on PATH or an array [executable, ...leadingArgs].
export function runInteractive(cmd, args, { env, cwd } = {}) {
  return new Promise((resolve) => {
    let exe, pre;
    try {
      const list = Array.isArray(cmd) ? cmd : [cmd];
      [exe, ...pre] = path.isAbsolute(list[0]) ? list : [...resolveExe(list[0]), ...list.slice(1)];
    } catch (e) {
      resolve({ code: null, error: e });
      return;
    }
    const child = spawn(exe, [...pre, ...args], { stdio: "inherit", env, cwd, windowsHide: false });
    const ignore = () => {};
    process.on("SIGINT", ignore);
    child.on("error", (e) => { process.off("SIGINT", ignore); resolve({ code: null, error: e }); });
    child.on("exit", (code, signal) => { process.off("SIGINT", ignore); resolve({ code: signal ? null : code, signal }); });
  });
}
