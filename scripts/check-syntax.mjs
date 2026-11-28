#!/usr/bin/env node
// Static checks: every JavaScript module parses, every JSON file is valid, shell/PowerShell bootstrap scripts parse
// where their interpreter exists. Admin scripts run inside the OmniRoute container (they rely on injected helpers),
// so they are only parsed.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = spawnSync("git", ["-C", root, "ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).stdout.split(/\r?\n/).filter(Boolean);
let bad = 0;
const has = (c) => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0;
for (const f of files) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  if (/\.(mjs|js)$/.test(f)) {
    const r = spawnSync(process.execPath, ["--check", p], { encoding: "utf8" });
    if (r.status !== 0) { bad++; console.error(`${f}\n${r.stderr}`); }
  } else if (/\.json$/.test(f)) {
    try { JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { bad++; console.error(`${f}: ${e.message}`); }
  } else if (/\.sh$/.test(f) && has("bash")) {
    const r = spawnSync("bash", ["-n", p], { encoding: "utf8" });
    if (r.status !== 0) { bad++; console.error(`${f}: ${r.stderr}`); }
  } else if (/\.ps1$/.test(f) && has("pwsh")) {
    const r = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${p.replace(/'/g, "''")}', [ref]$null, [ref]$e) | Out-Null; if ($e.Count) { $e | % Message; exit 1 }`], { encoding: "utf8" });
    if (r.status !== 0) { bad++; console.error(`${f}: ${r.stdout}${r.stderr}`); }
  }
}
console.log(bad ? `check: ${bad} problem(s)` : `check: ${files.length} files ok`);
process.exit(bad ? 1 : 0);
