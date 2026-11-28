// Ponytail status line (portable Node port of ponytail-statusline.ps1). CLAUDE_CONFIG_DIR overrides ~/.claude,
// matching where the Ponytail hooks write the flag. Prints nothing when Ponytail is inactive.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
let mode;
try { mode = fs.readFileSync(path.join(dir, ".ponytail-active"), "utf8").split(/\r?\n/)[0].trim(); } catch { process.exit(0); }
// ultra is the high-intensity mode; amber so it stands out from the default green (the text carries the level too).
const color = mode === "ultra" ? "173" : "108";
const label = !mode || mode === "full" ? "[PONYTAIL]" : `[PONYTAIL:${mode.toUpperCase()}]`;
process.stdout.write(`\x1b[38;5;${color}m${label}\x1b[0m`);
