#!/usr/bin/env node
// ignideck: unified management CLI (`workstation` is its backward-compatible alias). Developer commands
// (claude-auto, omni-*, ...) are reached through `ignideck run <command> [args]`, which the generated shell functions
// call; their arguments are passed through unparsed.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { log } from "../src/core/log.mjs";
import { envVar } from "../src/core/platform.mjs";

const HELP = `ignideck <command> [options]        (alias: workstation)

Management
  install            Install or converge this machine (idempotent)
  doctor             Validate the environment          [--isolation-probe]
  status             Summary of this installation      [--json]
  update             Show lock drift; apply with --apply
  repair             Re-run installation, regenerating managed files
  export             Sanitized export of this machine's Claude Code config [--out <dir>]
  secrets <sub>      import --secrets-file <f> | rotate <name> [--reason compromise] | list | copy <name> | delete <name>
  rollback           Restore files changed by the last (or --run <id>) installation
  uninstall          Remove what Ignideck added   [--purge] [--purge-volumes]
  migrate            Adopt the legacy Windows installation [--from-legacy] [--dry-run] [--yes]
  protect <sub>      Protected-workspace patterns (local, native-only lock): list | add <pattern> | remove <pattern>
  omniroute <sub>    init | start | stop | status | health | models | dashboard | admin <bootstrap|profiles>
  graph-refresh      Refresh the Graphify graph of a repository [--path <repo>] [--force]
  version            Print versions
  run <command> ...  Developer commands: claude-native claude-routed claude-auto claude-auto-status claude-auto-resume
                     claude-auto-native claude-auto-policy omni-start omni-stop omni-status omni-health omni-models
                     omni-dashboard omni-admin omni-credential claude-fast claude-dev claude-arch claude-qa claude-improve
                     claude-graph-refresh

Install options
  --secrets-file <f>   Secrets env file outside the repository
  --dry-run            Plan only, change nothing        --offline        Plan/apply without network steps
  --yes                Non-interactive (also --non-interactive)
  --components a,b     Only these components            --skip a,b       Skip components
  --resume / --restart Continue / discard an interrupted run
  --no-rollback        Keep partial changes on failure (for --resume)
  --install-missing    Authorize installing missing Claude Code (npm, pinned version)
  --start-omniroute    Start and initialize OmniRoute after installing (needs Docker)
  --secret-backend <b> dpapi | keychain | secret-service | vault
  --skills-source <d>  Copy user skills from a directory (duplicates skipped)
  --shells a,b         Shell integrations (pwsh, bash, zsh)
  --force              Replace managed files changed outside Ignideck (backed up; never your agents)
  --force-settings     Let Ignideck values replace conflicting settings (backed up)
  --migrate-legacy     Allow replacing the legacy PowerShell integration
`;

const VALUED = new Set(["--secrets-file", "--components", "--skip", "--secret-backend", "--skills-source", "--shells", "--run", "--out", "--reason", "--report-file", "--config", "--lock"]);
const LIST = new Set(["--components", "--skip", "--shells"]);

export function parse(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], v;
    if (a.startsWith("--") && a.includes("=")) [a, v] = [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)];
    if (VALUED.has(a)) {
      v ??= argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      o[key] = LIST.has(a) ? v.split(",").map((s) => s.trim()).filter(Boolean) : v;
    } else if (a === "-y" || a === "--yes" || a === "--non-interactive") o.yes = true;
    else if (a.startsWith("--")) o[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = true;
    else o._.push(a);
  }
  if (o.config) o.configFile = o.config;
  if (o.lock) o.lockFile = o.lock;
  return o;
}

async function devCommand(name, args) {
  const { makeContext } = await import("../src/installer/engine.mjs");
  const ctx = makeContext({ components: [] });
  const CA = await import("../src/claude-auto/commands.mjs");
  const OR = await import("../src/components/omniroute.mjs");
  const profiles = { "claude-fast": "fast", "claude-dev": "development", "claude-arch": "architecture", "claude-qa": "debug", "claude-improve": "improvement" };
  if (profiles[name]) return (await import("../src/components/claude-code.mjs")).profileCommand(ctx, profiles[name], args);
  const map = {
    "claude-native": async () => (await (await import("../src/core/proc.mjs")).runInteractive("claude", args)).code ?? 1,
    "claude-routed": () => CA.claudeRouted(ctx, args), "claude-auto": () => CA.claudeAuto(ctx, args),
    "claude-auto-status": () => CA.claudeAutoStatus(ctx, args), "claude-auto-resume": () => CA.claudeAutoResume(ctx, args),
    "claude-auto-native": () => CA.claudeAutoNative(ctx, args), "claude-auto-policy": () => CA.claudeAutoPolicy(ctx, args),
    "omni-start": () => OR.omniStart(ctx), "omni-stop": () => OR.omniStop(ctx), "omni-status": () => OR.omniStatus(ctx),
    "omni-health": () => OR.omniHealth(ctx), "omni-models": () => OR.omniModels(ctx), "omni-dashboard": () => OR.omniDashboard(ctx),
    "omni-admin": () => OR.omniAdmin(ctx, args), "omni-credential": () => OR.omniCredential(ctx, args),
    "claude-graph-refresh": async () => (await import("../src/components/graph-refresh.mjs")).graphRefresh(args),
  };
  if (!map[name]) throw new Error(`Unknown command '${name}'. See: ignideck --help`);
  const r = await map[name]();
  return typeof r === "number" ? r : 0;
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") { process.stdout.write(HELP); return 0; }
  if (cmd === "run") return devCommand(rest[0], rest.slice(1));
  if (/^(claude-|omni-)/.test(cmd)) return devCommand(cmd, rest);
  const o = parse(rest);
  const E = await import("../src/installer/engine.mjs");
  const ops = await import("../src/installer/ops.mjs");
  switch (cmd) {
    case "install": case "setup": return (await E.install(o)).ok ? 0 : 1;
    case "repair": return (await E.install({ ...o, force: true, restart: true })).ok ? 0 : 1;
    case "doctor": {
      const ctx = E.makeContext(o);
      if (o.isolationProbe) {
        const { isolationProbe } = await import("../src/claude-auto/probe.mjs");
        const r = await isolationProbe(ctx.cfg);
        log[r.passed ? "ok" : "error"](`isolation probe ${r.passed ? "PASSED" : "FAILED"} on ${r.platform}/${r.arch} (Claude Code ${r.claudeVersion}): ${JSON.stringify(r.detail)}`);
        if (r.passed && !ctx.cfg.claudeAuto.routed.validatedPlatforms.includes(`${r.platform}-${r.arch}`)) log.info("Routed execution stays disabled until you opt in: set allowUnvalidatedRoutedPlatform=true in the local config (docs/known-limitations.md).");
        return r.passed ? 0 : 1;
      }
      const checks = await E.doctorChecks(ctx);
      if (o.json) console.log(JSON.stringify(checks, null, 2));
      else for (const c of checks) log[c.ok ? (c.severity === "info" ? "info" : "ok") : c.severity === "error" ? "error" : "warn"](`${c.check}: ${c.detail}`);
      return checks.some((c) => !c.ok && c.severity === "error") ? 1 : 0;
    }
    case "status": await ops.status(o); return 0;
    case "update": await ops.update(o); return 0;
    case "export": ops.exportConfig(o); return 0;
    case "secrets": await ops.secretsCommand(o._[0], o._.slice(1), o); return 0;
    case "rollback": E.rollback(o); return 0;
    case "uninstall": await E.uninstall(o); return 0;
    case "migrate": return (await ops.migrateLegacy(o)).ok === false ? 1 : 0;
    case "protect": ops.protectCommand(o._[0], o._.slice(1), o); return 0;
    case "graph-refresh": return (await import("../src/components/graph-refresh.mjs")).graphRefresh(rest);
    case "omniroute": {
      const sub = o._[0];
      if (sub === "init") {
        const ctx = E.makeContext({ ...o, components: [] });
        const { initGateway } = await import("../src/components/system.mjs");
        log.ok(await initGateway(ctx));
        for (const m of ctx.report.manual) log.info(`manual: ${m}`);
        for (const w of ctx.report.warnings) log.warn(w);
        return 0;
      }
      const alias = { start: "omni-start", stop: "omni-stop", status: "omni-status", health: "omni-health", models: "omni-models", dashboard: "omni-dashboard", admin: "omni-admin" };
      if (!alias[sub]) throw new Error("Usage: ignideck omniroute <init|start|stop|status|health|models|dashboard|admin>");
      return devCommand(alias[sub], o._.slice(1));
    }
    case "version": case "--version": console.log(JSON.stringify(ops.versionInfo(), null, 2)); return 0;
    default: throw new Error(`Unknown command '${cmd}'. See: ignideck --help`);
  }
}

export function run(argv) {
  return main(argv).then((code) => { process.exitCode = code ?? 0; }, (e) => {
    log.error(e.message);
    if (envVar("DEBUG")) console.error(e.stack);
    process.exitCode = 1;
  });
}

const isMain = (() => {
  try { return fileURLToPath(import.meta.url) === realpathSync(process.argv[1]); } catch { return false; }
})();
if (isMain) run(process.argv.slice(2));
