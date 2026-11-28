// Optional native model strategy: the default model setting, three subagent definitions and a short delegation block
// in the user instructions. User content always wins: nothing that Ignideck does not own is overwritten or removed,
// and --force / repair never apply to these files. The only override is --force-settings, for the model setting.
import fs from "node:fs";
import path from "node:path";
import { paths, tildify } from "../core/platform.mjs";
import { readJson, writeJson, writeFileAtomic, fileHash, sha256 } from "../core/fsx.mjs";
import { merge, unmerge } from "../core/merge.mjs";
import { repoRoot, effectiveModels } from "../core/config.mjs";
import { writeManaged, removeManaged, step } from "./common.mjs";

export const AGENTS = [
  { name: "Explore", role: "exploration" },
  { name: "implementer", role: "implementation" },
  { name: "architect", role: "architecture" },
];
export const BLOCK_BEGIN = "<!-- >>> ignideck: model delegation >>> -->";
export const BLOCK_END = "<!-- <<< ignideck: model delegation <<< -->";

const settingsFile = () => path.join(paths.claude, "settings.json");
const instructionsFile = () => path.join(paths.claude, "CLAUDE.md");
export const agentsDir = () => path.join(paths.claude, "agents");
export const agentFile = (name) => path.join(agentsDir(), `${name}.md`);

const asset = (...p) => fs.readFileSync(path.join(repoRoot, "assets", "claude", ...p), "utf8").replace(/\r\n/g, "\n");
export const renderAgent = (name, models) => asset("agents", `${name}.md`).replace("{{MODEL}}", models[AGENTS.find((a) => a.name === name).role]);
export const renderBlock = (models) => `${BLOCK_BEGIN}\n${asset("delegation.md").replace(/\{\{(\w+)\}\}/g, (_, k) => models[k.toLowerCase()]).trimEnd()}\n${BLOCK_END}`;

export const strategy = (ctx) => effectiveModels(ctx.cfg, ctx.state, ctx.local);

// ---- default model (settings.json "model")
function planModelSetting(ctx, models) {
  const cur = readJson(settingsFile(), {});
  const managed = { ...ctx.state.managed.settings };
  if (!models.enabled) {
    const owned = managed["/model"] ? unmerge(cur, { "/model": managed["/model"] }) : { removed: [] };
    return owned.removed.length ? { action: "remove", result: owned.result } : { action: "none", detail: "strategy disabled" };
  }
  // We set it once and the user removed it (`/model` default): that is a preference too.
  if (managed["/model"] && cur.model === undefined && !ctx.opts.forceSettings) return { action: "none", detail: "removed by you; not re-added", kept: true };
  const m = merge(cur, { model: models.default }, { force: ctx.opts.forceSettings, managed });
  if (m.added.length) return { action: "set", result: m.result, managed };
  if (m.conflicts.length) return { action: "none", detail: `your model preference '${cur.model}' kept (strategy: ${models.default})`, kept: true };
  return { action: "none", detail: `already ${models.default}` };
}

// ---- agents
export function userAgents(dir = agentsDir()) {
  const out = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...userAgents(p));
    else if (e.name.endsWith(".md")) {
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(p, "utf8").replace(/^﻿/, ""))?.[1] ?? "";
      const name = /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(front)?.[1];
      if (name) out.push({ file: p, name });
    }
  }
  return out;
}

const samePath = (a, b) => (process.platform === "linux" ? a === b : a.toLowerCase() === b.toLowerCase());

// absent | current | outdated (ours, unchanged) | customized (ours, edited) | user (not ours) | duplicate (same name elsewhere)
export function agentStatus(ctx, name, models) {
  const file = agentFile(name);
  const other = userAgents().find((a) => a.name.toLowerCase() === name.toLowerCase() && !samePath(a.file, file));
  const cur = fileHash(file);
  const owned = ctx.state.managed.files[file];
  const want = sha256(renderAgent(name, models));
  if (cur && !owned) return { file, state: "user", identical: cur === want };
  if (cur && cur !== owned && cur !== want) return { file, state: "customized" };
  if (other) return { file, state: "duplicate", other: other.file };
  if (!cur) return { file, state: "absent" };
  return { file, state: cur === want ? "current" : "outdated" };
}

const AGENT_NOTE = {
  user: (s) => (s.identical ? "user-owned file identical to the template; left unowned" : `your own agent kept (${tildify(s.file)})`),
  customized: (s) => `customized by you; kept (${tildify(s.file)})`,
  duplicate: (s) => `an agent with this name already exists (${tildify(s.other)}); Ignideck's was not installed or updated`,
  absent: () => "not installed", current: () => "installed", outdated: () => "update available",
};

// ---- delegation block
const norm = (t) => t.replace(/\r\n/g, "\n");
function findBlock(text) {
  const a = text.indexOf(BLOCK_BEGIN), b = text.indexOf(BLOCK_END);
  return a >= 0 && b > a ? text.slice(a, b + BLOCK_END.length) : null;
}
export function blockStatus(ctx, models) {
  const file = instructionsFile();
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const found = findBlock(text);
  const owned = ctx.state.managed.blocks?.[file];
  if (!found) {
    if (owned) return { file, text, state: "removed" };
    if (/^#{1,6}\s+Model delegation\b/im.test(text)) return { file, text, state: "user" };
    return { file, text, state: "absent" };
  }
  if (!owned || sha256(norm(found)) !== owned) return { file, text, found, state: "customized" };
  return { file, text, found, state: models && norm(found) === renderBlock(models) ? "current" : "outdated" };
}

const BLOCK_NOTE = {
  removed: "removed by you; not re-added", user: "your own model delegation instructions kept; nothing added",
  customized: "block edited by you; kept", absent: "not added", current: "present", outdated: "update available",
};

// Edit CLAUDE.md. If Ignideck owns the whole file and it is unmodified, ownership follows the edit.
function writeInstructions(ctx, file, before, after) {
  ctx.backup?.save(file);
  const ownedWhole = ctx.state.managed.files[file] === sha256(before);
  writeFileAtomic(file, after);
  if (ownedWhole) ctx.state.managed.files[file] = sha256(after);
}

function removeBlock(ctx, s) {
  const eol = s.text.includes("\r\n") ? "\r\n" : "\n";
  let after = s.text.replace(`${eol}${s.found}${eol}`, "");
  if (after === s.text) after = s.text.replace(s.found, "");
  writeInstructions(ctx, s.file, s.text, after);
  delete ctx.state.managed.blocks[s.file];
}

function applyBlock(ctx, models) {
  const s = blockStatus(ctx, models);
  if (!models.enabled) {
    if (s.found && s.state !== "customized") { removeBlock(ctx, s); return "removed"; }
    return "nothing to remove";
  }
  if (!["absent", "outdated"].includes(s.state)) return BLOCK_NOTE[s.state];
  const eol = s.text.includes("\r\n") ? "\r\n" : "\n";
  const block = renderBlock(models).replace(/\n/g, eol);
  const base = s.text && !s.text.endsWith("\n") ? s.text + eol : s.text;
  writeInstructions(ctx, s.file, s.text, s.found ? s.text.replace(s.found, () => block) : `${base}${eol}${block}${eol}`);
  (ctx.state.managed.blocks ??= {})[s.file] = sha256(renderBlock(models));
  return s.found ? "updated" : "added";
}

export function planSteps(ctx) {
  const models = strategy(ctx);
  if (models.optInPending) ctx.report.notes.push("model strategy: not enabled automatically on an existing installation. To opt in, set claude.models.enabled to true in the local config (docs/configuration.md).");
  return [
    step("claude-models.default", "Native default model (user preference wins)", {
      check() {
        const p = planModelSetting(ctx, models);
        if (p.kept) ctx.report.warnings.push(`model strategy: ${p.detail}`);
        return { needed: p.action !== "none", detail: p.detail ?? (p.action === "set" ? `set ${models.default}` : "remove the value Ignideck set") };
      },
      async apply() {
        const p = planModelSetting(ctx, models);
        if (p.action === "none") return p.detail;
        ctx.backup.save(settingsFile());
        writeJson(settingsFile(), p.result);
        if (p.action === "remove") { delete ctx.state.managed.settings["/model"]; return "removed"; }
        Object.assign(ctx.state.managed.settings, p.managed);
        return `model = ${models.default}`;
      },
    }),
    step("claude-models.agents", "Subagent definitions (Explore, implementer, architect)", {
      check() {
        if (!models.enabled) {
          const n = AGENTS.filter((a) => { const f = agentFile(a.name); const h = fileHash(f); return h && ctx.state.managed.files[f] === h; }).length;
          return { needed: n > 0, detail: n ? `remove ${n} unchanged managed agent(s)` : "strategy disabled" };
        }
        const all = AGENTS.map((a) => ({ ...a, ...agentStatus(ctx, a.name, models) }));
        for (const s of all.filter((x) => ["user", "customized", "duplicate"].includes(x.state) && !x.identical)) ctx.report.warnings.push(`agent ${s.name}: ${AGENT_NOTE[s.state](s)}`);
        const todo = all.filter((s) => ["absent", "outdated"].includes(s.state));
        return { needed: todo.length > 0, detail: todo.length ? `write ${todo.map((s) => s.name).join(", ")}` : "nothing to write" };
      },
      async apply() {
        return AGENTS.map(({ name }) => {
          if (!models.enabled) {
            const f = agentFile(name);
            return ctx.state.managed.files[f] ? `${name}:${removeManaged(ctx, f)}` : `${name}:not ours`;
          }
          const s = agentStatus(ctx, name, models);
          return `${name}:${["absent", "outdated"].includes(s.state) ? writeManaged(ctx, s.file, renderAgent(name, models)) : "kept"}`;
        }).join(", ");
      },
    }),
    step("claude-models.delegation", "Delegation instructions block in ~/.claude/CLAUDE.md", {
      check() {
        const s = blockStatus(ctx, models);
        if (!models.enabled) return { needed: !!s.found && s.state !== "customized", detail: s.found ? "remove managed block" : "strategy disabled" };
        return { needed: ["absent", "outdated"].includes(s.state), detail: BLOCK_NOTE[s.state] };
      },
      async apply() { return applyBlock(ctx, models); },
    }),
  ];
}

export function doctor(ctx) {
  const models = strategy(ctx);
  const info = (check, detail) => ({ check, ok: true, detail, severity: "info" });
  if (!models.enabled) {
    return [info("claude-models.strategy", models.optInPending ? "not enabled on this upgraded installation (opt in: local config claude.models.enabled = true)" : "disabled")];
  }
  const out = [info("claude-models.strategy", `default=${models.default} exploration=${models.exploration} implementation=${models.implementation} architecture=${models.architecture}`)];
  const settings = readJson(settingsFile(), {});
  const same = settings.model === models.default;
  out.push({ check: "claude-models.default", ok: same, severity: "warn", detail: same ? models.default : `conflict: your settings use model=${settings.model ?? "(unset)"}, the strategy wants ${models.default}. Kept as is (--force-settings replaces every conflicting setting, with a backup).` });
  for (const { name } of AGENTS) {
    const s = agentStatus(ctx, name, models);
    const ok = s.state === "current" || !!s.identical;
    out.push({ check: `claude-models.agent.${name}`, ok, severity: "warn", detail: ok && !s.identical ? "installed" : AGENT_NOTE[s.state](s) });
  }
  const b = blockStatus(ctx, models);
  out.push({ check: "claude-models.delegation", ok: b.state === "current" || b.state === "user", severity: "warn", detail: BLOCK_NOTE[b.state] });
  const overrides = ["ANTHROPIC_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL"].filter((k) => process.env[k] || settings.env?.[k]);
  out.push({ check: "claude-models.overrides", ok: overrides.length === 0, severity: "warn", detail: overrides.length ? `${overrides.join(", ")} set: it takes precedence over the strategy` : "no environment override" });
  return out;
}

// Removes only what Ignideck owns and the user has not changed. The model setting is handled by the settings unmerge.
export function uninstall(ctx) {
  const done = [];
  const s = blockStatus(ctx);
  if (s.found && s.state !== "customized") { removeBlock(ctx, s); done.push("delegation block: removed"); }
  else if (s.found) done.push("delegation block: kept (modified)");
  for (const { name } of AGENTS) {
    const f = agentFile(name);
    if (ctx.state.managed.files[f]) done.push(`agent ${name}: ${removeManaged(ctx, f)}`);
  }
  return done;
}

