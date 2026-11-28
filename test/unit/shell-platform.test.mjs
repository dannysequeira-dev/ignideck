import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { sandbox, useSandbox } from "../helpers.mjs";
import { renderPwsh, renderSh, upsertBlock, removeBlock, blockFor, COMMANDS, LEGACY_LINE } from "../../src/components/shell.mjs";
import { loadConfig } from "../../src/core/config.mjs";
import { detect, dataDir, tildify } from "../../src/core/platform.mjs";
import { which, resolveExe } from "../../src/core/proc.mjs";

const cfg = loadConfig();
const REQUIRED = ["claude-native", "claude-routed", "claude-auto", "claude-auto-status", "claude-auto-resume", "claude-auto-native", "claude-auto-policy",
  "omni-start", "omni-stop", "omni-status", "omni-health", "omni-models", "omni-dashboard", "omni-admin"];

test("every documented developer command is generated for pwsh and POSIX shells", () => {
  const ps = renderPwsh(), sh = renderSh();
  for (const c of [...REQUIRED, "ignideck", "workstation"]) {
    assert.match(ps, new RegExp(`^function ${c} \\{`, "m"), `pwsh ${c}`);
    assert.match(sh, new RegExp(`^${c}\\(\\) \\{`, "m"), `sh ${c}`);
  }
  assert.ok(!/^function claude \{|^claude\(\) \{/m.test(ps + sh), "the real claude executable is never shadowed");
  assert.equal(COMMANDS.length + 3, (sh.match(/\(\) \{/g) || []).length);
});

test("rc block insertion is idempotent and removable without touching other lines", () => {
  const t = { shell: "bash", rc: "/x/.bashrc", file: "/data/shell/ignideck.sh" };
  const original = "export PATH=$PATH:/opt/bin\nalias ll='ls -l'\n";
  const once = upsertBlock(cfg, original, blockFor(cfg, t));
  const twice = upsertBlock(cfg, once, blockFor(cfg, t));
  assert.equal(once, twice);
  assert.equal((twice.match(/>>> ignideck >>>/g) || []).length, 1);
  assert.equal(removeBlock(cfg, twice).trim(), original.trim());
});

test("legacy PowerShell profile line is recognised (not when commented)", () => {
  assert.ok(LEGACY_LINE.test('. "$HOME/.claude/scripts/claude-profiles.ps1"'));
  assert.ok(!LEGACY_LINE.test('# . "$HOME/.claude/scripts/claude-profiles.ps1"'));
});

test("generated POSIX functions are valid bash and zsh syntax", { skip: process.platform === "win32" && !which("bash") }, () => {
  const sb = sandbox("shsyntax");
  try {
    const f = path.join(sb.root, "w.sh");
    fs.writeFileSync(f, renderSh());
    for (const sh of ["bash", "zsh"].filter((s) => which(s))) {
      const r = spawnSync(sh, ["-n", f], { encoding: "utf8" });
      assert.equal(r.status, 0, `${sh}: ${r.stderr}`);
    }
  } finally { sb.cleanup(); }
});

test("generated PowerShell functions parse", { skip: !which("pwsh") }, () => {
  const sb = sandbox("pssyntax");
  try {
    const f = path.join(sb.root, "w.ps1");
    fs.writeFileSync(f, renderPwsh());
    const r = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${f.replace(/'/g, "''")}', [ref]$null, [ref]$e) | Out-Null; if ($e.Count) { $e | % Message; exit 1 }`], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  } finally { sb.cleanup(); }
});

test("platform detection and data directory honour overrides; home paths are tildified", () => {
  const sb = sandbox("plat"); const restore = useSandbox(sb);
  try {
    const d = detect();
    assert.ok(["win32", "linux", "darwin"].includes(d.os));
    assert.ok(["x64", "arm64"].includes(d.arch));
    assert.equal(dataDir(), sb.data);
    assert.equal(tildify(path.join(sb.home, "a", "b")), "~/a/b");
  } finally { restore(); sb.cleanup(); }
});

test("batch shims resolve to the CLI script the shim executes (npm-style helper first)", { skip: process.platform !== "win32" && "Windows batch shims only" }, () => {
  const sb = sandbox("shim");
  const old = process.env.PATH;
  try {
    const bin = path.join(sb.root, "bin"), js = path.join(bin, "node_modules", "fake", "bin");
    fs.mkdirSync(js, { recursive: true });
    for (const f of ["fakepm-prefix.js", "fakepm-cli.js"]) fs.writeFileSync(path.join(js, f), "");
    fs.writeFileSync(path.join(bin, "fakepm.cmd"), [
      "@ECHO OFF", String.raw`SET "PREFIX_JS=%~dp0\node_modules\fake\bin\fakepm-prefix.js"`, String.raw`SET "CLI_JS=%~dp0\node_modules\fake\bin\fakepm-cli.js"`,
      String.raw`FOR /F "delims=" %%F IN ('CALL node "%PREFIX_JS%"') DO (SET "X=%%F")`, String.raw`"node" "%CLI_JS%" %*`, ""].join("\r\n"));
    process.env.PATH = `${bin}${path.delimiter}${old}`;
    const [exe, script] = resolveExe("fakepm");
    assert.equal(exe, process.execPath);
    assert.equal(path.basename(script), "fakepm-cli.js");
  } finally { process.env.PATH = old; sb.cleanup(); }
});
