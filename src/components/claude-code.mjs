// Claude Code user configuration: settings merge, global instructions, profiles and the Ponytail status line.
// Authentication is never touched: each machine signs in with `claude auth login`.
import fs from "node:fs";
import path from "node:path";
import { paths, toPosix } from "../core/platform.mjs";
import { readJson, writeJson } from "../core/fsx.mjs";
import { merge, unmerge } from "../core/merge.mjs";
import { repoRoot } from "../core/config.mjs";
import { runInteractive, which, version } from "../core/proc.mjs";
import { writeManaged, needsWrite, removeManaged, step } from "./common.mjs";
import { gte } from "../core/semver.mjs";
import * as models from "./model-strategy.mjs";

const settingsFile = () => path.join(paths.claude, "settings.json");
export const profilesDir = () => path.join(paths.data, "claude", "profiles");
export const statuslineFile = () => path.join(paths.data, "claude", "ponytail-statusline.mjs");
export const taskObserverWorkspace = () => path.join(paths.data, "task-observer");
export const taskObserverDir = () => path.join(paths.tools, "task-observer");

// Managed (organisation) settings are read-only for Ignideck; doctor only reports them.
export function managedSettingsFiles() {
  const c = process.platform === "win32" ? ["C:/Program Files/ClaudeCode/managed-settings.json", "C:/ProgramData/ClaudeCode/managed-settings.json"]
    : process.platform === "darwin" ? ["/Library/Application Support/ClaudeCode/managed-settings.json"] : ["/etc/claude-code/managed-settings.json"];
  return c.filter((f) => fs.existsSync(f));
}

export function renderProfile(name, cfg) {
  const p = cfg.claude.profiles[name];
  if (!p.settings) return null;
  let t = fs.readFileSync(path.join(repoRoot, p.settings), "utf8");
  const status = `node "${toPosix(statuslineFile())}"`;
  t = t.replace("{{STATUSLINE_COMMAND}}", status.replace(/"/g, '\\"'))
    .replace("{{TASK_OBSERVER_WORKSPACE}}", toPosix(taskObserverWorkspace()))
    .replace("{{DATA_DIR}}", toPosix(paths.data));
  JSON.parse(t);
  return t;
}

export const component = {
  name: "claude-code",
  describe: "Claude Code user settings, global instructions, profiles and status line",
  plan(ctx) {
    const { cfg } = ctx;
    const steps = [];
    steps.push(step("claude-code.settings", "Merge Ignideck settings into ~/.claude/settings.json (user values win)", {
      check() {
        const m = merge(readJson(settingsFile(), {}), cfg.claude.settings, { managed: { ...ctx.state.managed.settings } });
        return { needed: m.added.length > 0, detail: m.added.length ? `${m.added.length} key(s) to add` : "already merged" };
      },
      async apply() {
        const cur = readJson(settingsFile(), {});
        const m = merge(cur, cfg.claude.settings, { force: ctx.opts.forceSettings, managed: ctx.state.managed.settings });
        if (m.conflicts.length) ctx.report.warnings.push(`settings kept as you had them: ${m.conflicts.join(", ")}`);
        if (m.added.length) { ctx.backup.save(settingsFile()); writeJson(settingsFile(), m.result); }
        return `${m.added.length} added, ${m.conflicts.length} kept`;
      },
    }));
    const instr = fs.readFileSync(path.join(repoRoot, cfg.claude.globalInstructions), "utf8");
    const instrFile = path.join(paths.claude, "CLAUDE.md");
    steps.push(step("claude-code.instructions", "Install global instructions (~/.claude/CLAUDE.md) when absent", {
      check: () => ({ needed: !fs.existsSync(instrFile) || needsWrite(ctx, path.join(paths.data, "claude", "CLAUDE.md.template"), instr), detail: fs.existsSync(instrFile) ? (needsWrite(ctx, instrFile, instr) ? "existing file kept (differs; template saved beside the profiles)" : "identical") : "absent" }),
      async apply() {
        writeManaged(ctx, path.join(paths.data, "claude", "CLAUDE.md.template"), instr);
        if (fs.existsSync(instrFile)) return "kept existing";
        return writeManaged(ctx, instrFile, instr);
      },
    }));
    const files = [[statuslineFile(), fs.readFileSync(path.join(repoRoot, "assets/claude/statusline/ponytail-statusline.mjs"), "utf8")]];
    for (const name of Object.keys(cfg.claude.profiles)) {
      const t = renderProfile(name, cfg);
      if (t) files.push([path.join(profilesDir(), `${name}.json`), t]);
      const md = cfg.claude.profiles[name].appendSystemPromptFile;
      if (md) files.push([path.join(profilesDir(), path.basename(md)), fs.readFileSync(path.join(repoRoot, md), "utf8")]);
    }
    steps.push(step("claude-code.profiles", "Generate platform-specific profiles and status line", {
      check() {
        const n = files.filter(([f, c]) => needsWrite(ctx, f, c)).length;
        return { needed: n > 0, detail: n ? `${n} file(s) to write` : "up to date" };
      },
      async apply() { return files.map(([f, c]) => `${path.basename(f)}:${writeManaged(ctx, f, c, { force: ctx.opts.force })}`).join(", "); },
    }));
    steps.push(...models.planSteps(ctx));
    return steps;
  },
  doctor(ctx) {
    const { lock } = ctx;
    const out = [];
    const v = version("claude");
    out.push({ check: "claude-code.version", ok: !!v && gte(v, lock.claudeCode.minimum), detail: v ? `${v} (locked ${lock.claudeCode.version}, minimum ${lock.claudeCode.minimum})` : "not installed", severity: "error" });
    if (v && v !== lock.claudeCode.version) out.push({ check: "claude-code.drift", ok: true, detail: `installed ${v} differs from the lock ${lock.claudeCode.version} (not changed automatically)`, severity: "info" });
    const s = readJson(settingsFile(), {});
    const missing = merge(s, ctx.cfg.claude.settings, { managed: { ...ctx.state.managed.settings } }).added;
    out.push({ check: "claude-code.settings", ok: missing.length === 0, detail: missing.length ? `missing: ${missing.join(", ")}` : "merged", severity: "warn" });
    for (const name of Object.keys(ctx.cfg.claude.profiles)) {
      if (!ctx.cfg.claude.profiles[name].settings) continue;
      const f = path.join(profilesDir(), `${name}.json`);
      out.push({ check: `claude-code.profile.${name}`, ok: fs.existsSync(f), detail: fs.existsSync(f) ? "present" : "missing (ignideck repair)", severity: "warn" });
    }
    const m = managedSettingsFiles();
    out.push({ check: "claude-code.managed-settings", ok: true, detail: m.length ? `organisation-managed settings present (${m.length}); left untouched` : "none", severity: "info" });
    out.push({ check: "claude-code.auth", ok: true, detail: "native login is per machine: run `claude auth login` (never exported)", severity: "info" });
    out.push(...models.doctor(ctx));
    return out;
  },
  uninstall(ctx) {
    const done = models.uninstall(ctx);
    const cur = readJson(settingsFile(), null);
    if (cur) {
      const u = unmerge(cur, ctx.state.managed.settings);
      if (u.removed.length) { ctx.backup.save(settingsFile()); writeJson(settingsFile(), u.result); }
      for (const p of u.removed) delete ctx.state.managed.settings[p];
      done.push(`settings: ${u.removed.length} removed, ${u.kept.length} kept (changed by you)`);
    }
    for (const f of Object.keys(ctx.state.managed.files).filter((f) => f.startsWith(path.join(paths.data, "claude")) || f === path.join(paths.claude, "CLAUDE.md"))) {
      done.push(`${path.basename(f)}: ${removeManaged(ctx, f)}`);
    }
    return done;
  },
};

// Profile commands (claude-fast, claude-dev, claude-arch, claude-qa, claude-improve). Extra arguments pass through.
export async function profileCommand(ctx, name, argv) {
  const { cfg } = ctx;
  const p = cfg.claude.profiles[name];
  const args = [];
  if (p.settings) args.push("--settings", path.join(profilesDir(), `${name}.json`));
  if (p.pluginDir === "task-observer") args.push("--plugin-dir", taskObserverDir());
  if (p.appendSystemPromptFile) args.push("--append-system-prompt-file", path.join(profilesDir(), path.basename(p.appendSystemPromptFile)));
  if (p.permissionMode) args.push("--permission-mode", p.permissionMode);
  for (const f of args.filter((a, i) => args[i - 1] === "--settings" || args[i - 1] === "--plugin-dir")) {
    if (!fs.existsSync(f)) throw new Error(`${f} is missing. Run: ignideck repair`);
  }
  if (!which("claude")) throw new Error("Claude Code is not installed (see docs/installation.md).");
  const r = await runInteractive("claude", [...args, ...argv]);
  return r.code ?? 1;
}
