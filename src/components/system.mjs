// Prerequisites, secret storage, OmniRoute installation steps and Claude Auto state.
import fs from "node:fs";
import path from "node:path";
import { paths, detect, tildify, envVar, dataDirInfo } from "../core/platform.mjs";
import { ensureDir, secureDir, isOwnerOnly } from "../core/fsx.mjs";
import { run, which, version } from "../core/proc.mjs";
import { gte } from "../core/semver.mjs";
import { step, writeManaged, removeManaged } from "./common.mjs";
import { selectBackend, readSecretsFile, importSecrets } from "../secrets/index.mjs";
import * as OR from "./omniroute.mjs";
import { healthy } from "./omniroute-client.mjs";
import { routedPlatformCheck, claudeSupportsIsolation } from "../claude-auto/engine.mjs";
import { stateRoot } from "../claude-auto/state.mjs";

export function detectPrereqs(lock) {
  const rt = lock.runtime;
  const d = OR.dockerStatus();
  const item = (name, v, min, required, hint) => ({ name, version: v, min, ok: !!v && (!min || gte(v, min)), required, hint });
  return [
    item("git", version("git"), rt.git.min, true, "Install Git: https://git-scm.com/downloads"),
    item("node", process.versions.node, rt.node.min, true, "Install Node.js LTS: https://nodejs.org"),
    item("npm", version("npm"), null, false, "Bundled with Node.js"),
    item("pwsh", version("pwsh"), rt.pwsh.min, process.platform === "win32", "Install PowerShell 7: winget install Microsoft.PowerShell"),
    item("docker", d.server ? d.version : null, rt.docker.min, false, d.docker ? d.reason ?? "" : "Docker is optional (OmniRoute only). Install Docker Desktop or Docker Engine yourself; it is never installed automatically."),
    item("docker-compose", d.compose ?? null, rt.dockerCompose.min, false, "Docker Compose v2.24+ (bundled with Docker Desktop; docker-compose-plugin on Linux)"),
    item("uv", version("uv"), rt.uv.min, false, "Optional (Graphify, Spec Kit): https://docs.astral.sh/uv/getting-started/installation/"),
    item("claude", version("claude"), lock.claudeCode.minimum, true, `Official install: ${(lock.claudeCode.officialInstall[process.platform] ?? []).concat(lock.claudeCode.officialInstall.any).join("  |  ")}`),
  ];
}

export const prerequisites = {
  name: "prerequisites",
  describe: "Platform, Git, Node.js, PowerShell (Windows), Docker (optional), uv (optional), Claude Code",
  plan(ctx) {
    const items = detectPrereqs(ctx.lock);
    ctx.facts.platform = detect();
    ctx.facts.prereqs = items;
    const steps = [step("prerequisites.detect", `Detect platform (${process.platform}/${process.arch}) and prerequisites`, {
      check() {
        const missing = items.filter((i) => i.required && !i.ok && i.name !== "claude");
        if (missing.length) return { needed: false, blocker: `missing required: ${missing.map((m) => `${m.name} (${m.hint})`).join("; ")}`, detail: "blocked" };
        for (const i of items.filter((x) => !x.required && !x.ok && x.hint)) ctx.report.notes.push(`${i.name}: ${i.version ? `${i.version} < ${i.min}` : "not available"}. ${i.hint}`);
        return { needed: false, detail: items.map((i) => `${i.name}=${i.version ?? "-"}`).join(" ") };
      },
    })];
    const c = items.find((i) => i.name === "claude");
    steps.push(step("prerequisites.claude", "Claude Code CLI", {
      network: true,
      check() {
        if (c.ok) return { needed: false, detail: `${c.version}` };
        if (!ctx.opts.installMissing || !which("npm")) return { needed: false, manual: `Install Claude Code ${ctx.lock.claudeCode.version}: ${c.hint}. Then sign in: claude auth login`, detail: c.version ? `${c.version} too old` : "missing" };
        return { needed: true, detail: `install ${ctx.lock.claudeCode.automatedInstall.package}@${ctx.lock.claudeCode.version} with npm (authorized by --install-missing)` };
      },
      async apply() {
        const a = ctx.lock.claudeCode.automatedInstall;
        const r = run(which("npm"), ["install", "-g", `${a.package}@${a.version}`], { timeout: 900000 });
        if (r.status !== 0) throw new Error(`npm install of Claude Code failed (no privilege escalation attempted): ${r.stderr.trim().split(/\r?\n/).at(-1)}`);
        return `installed ${a.version}`;
      },
    }));
    return steps;
  },
  doctor(ctx) {
    const d = dataDirInfo();
    const data = d.legacy ? [{ check: "ignideck.data-dir", ok: true, detail: `pre-rename data directory adopted in place (${tildify(d.dir)})`, severity: "info" }]
      : d.ignored ? [{ check: "ignideck.data-dir", ok: false, detail: `both data directories exist; ${tildify(d.ignored)} is ignored (docs/migration.md)`, severity: "warn" }] : [];
    return data.concat(detectPrereqs(ctx.lock).map((i) => ({ check: `prereq.${i.name}`, ok: i.ok || !i.required, detail: i.version ? `${i.version}${i.min ? ` (min ${i.min})` : ""}` : `missing. ${i.hint}`, severity: i.required ? "error" : i.ok ? "info" : "warn" })));
  },
};

export const secrets = {
  name: "secrets",
  describe: "Secret storage backend and import from a user-supplied secrets file",
  plan(ctx) {
    const needs = ctx.opts.secretsFile || ctx.enabled.includes("omniroute");
    if (!needs) return [];
    const steps = [step("secrets.backend", "Initialise platform secret storage", {
      check() {
        try { const b = selectBackend(ctx.cfg, ctx.opts.secretBackend); return { needed: false, detail: b.name }; }
        catch (e) { return { needed: false, blocker: e.message, detail: "unavailable" }; }
      },
    })];
    if (ctx.opts.secretsFile) {
      steps.push(step("secrets.import", "Import provider keys from the secrets file into the secret store", {
        check: () => ({ needed: true, detail: tildify(ctx.opts.secretsFile) }),
        async apply() {
          const { vars, warnings } = readSecretsFile(ctx.opts.secretsFile);
          ctx.report.warnings.push(...warnings);
          const r = importSecrets(ctx.store(), ctx.cfg, vars);
          if (r.skipped.length) ctx.report.notes.push(`placeholders skipped: ${r.skipped.join(", ")}`);
          if (r.ignored.length) ctx.report.notes.push(`unrecognised keys ignored: ${r.ignored.join(", ")}`);
          return `imported ${r.imported.join(", ") || "nothing"}`;
        },
      }));
    }
    return steps;
  },
  doctor(ctx) {
    try { const b = selectBackend(ctx.cfg, ctx.opts.secretBackend); return [{ check: "secrets.backend", ok: true, detail: b.name, severity: "error" }]; }
    catch (e) { return [{ check: "secrets.backend", ok: false, detail: e.message, severity: ctx.enabled.includes("omniroute") ? "error" : "warn" }]; }
  },
};

export const omniroute = {
  name: "omniroute",
  describe: "OmniRoute gateway (optional): pinned image, loopback-only, allowlisted egress gate, fresh credentials",
  plan(ctx) {
    const legacy = OR.legacyInstall();
    if (legacy && !ctx.opts.migrateLegacy) {
      return [step("omniroute.legacy", "Existing OmniRoute installation detected", {
        check: () => ({ needed: false, detail: `legacy install at ${tildify(legacy)} left untouched`, manual: "Keep using the legacy OmniRoute, or adopt it: ignideck migrate --from-legacy (docs/migration.md)" }),
      })];
    }
    const files = OR.renderFiles(ctx.cfg, ctx.lock);
    const plat = OR.dockerArch();
    const steps = [
      step("omniroute.files", "Generate compose project, egress gate and allowlist from the manifest", {
        check() { const n = files.filter(([f, c]) => !fs.existsSync(f) || fs.readFileSync(f, "utf8") !== c).length; return { needed: n > 0, detail: n ? `${n} file(s)` : "up to date" }; },
        async apply() { ensureDir(OR.omnirouteDir(), { secure: true }); return files.map(([f, c]) => `${path.basename(f)}:${writeManaged(ctx, f, c, { force: true })}`).join(", "); },
      }),
      step("omniroute.secrets", "Generate fresh local gateway secrets (per installation)", {
        check: () => ({ needed: true, detail: "generated only when missing" }),
        async apply() { const m = OR.ensureSecrets(ctx.store()); return m.length ? `generated ${m.join(", ")}` : "already present"; },
      }),
      step("omniroute.image", `Verify the pinned image for ${plat ?? process.arch}`, {
        network: true,
        check() {
          if (!plat || !ctx.lock.images.omniroute.platforms[plat]) return { needed: false, blocker: `no pinned OmniRoute image for ${process.arch}; routed execution unavailable on this machine`, detail: "unsupported" };
          const d = OR.dockerStatus();
          if (!d.server) return { needed: false, manual: `Docker: ${d.reason}. Install/start it yourself (never installed automatically), then: omni-start`, detail: "docker unavailable" };
          const have = run("docker", ["image", "inspect", `${ctx.lock.images.omniroute.repository}@${ctx.lock.images.omniroute.index}`]).status === 0;
          return { needed: !have, detail: have ? "present" : "pull by digest" };
        },
        async apply() {
          const img = ctx.lock.images.omniroute;
          const r = run("docker", ["pull", "--platform", plat, `${img.repository}@${img.index}`], { timeout: 1800000 });
          if (r.status !== 0) throw new Error(`docker pull failed: ${r.stderr.trim().split(/\r?\n/).at(-1)}`);
          return "pulled (content-addressed digest verified by Docker)";
        },
      }),
    ];
    if (ctx.opts.startOmniroute) {
      steps.push(step("omniroute.init", "Start, harden, mint credentials, import providers, apply routing profiles", {
        network: true,
        check: () => ({ needed: true, detail: "explicitly requested (--start-omniroute)" }),
        async apply() { return initGateway(ctx); },
      }));
    } else {
      ctx.report.manual.push("OmniRoute is installed but not started (by design). When Docker is running: ignideck omniroute init");
    }
    return steps;
  },
  doctor(ctx) {
    const out = [];
    const legacy = OR.legacyInstall();
    if (legacy) out.push({ check: "omniroute.legacy", ok: true, detail: `legacy installation present at ${tildify(legacy)}`, severity: "info" });
    const f = OR.composeFile();
    if (!fs.existsSync(f)) { out.push({ check: "omniroute.installed", ok: !ctx.enabled.includes("omniroute") || !!legacy, detail: "not installed", severity: "warn" }); return out; }
    const text = fs.readFileSync(f, "utf8");
    out.push({ check: "omniroute.digest", ok: text.includes(ctx.lock.images.omniroute.index), detail: "compose pins the locked index digest", severity: "error" });
    out.push({ check: "omniroute.loopback", ok: text.includes(`"${ctx.cfg.omniroute.bind}:${ctx.cfg.omniroute.port}:20128"`) && !/ports:.*0\.0\.0\.0/.test(text), detail: `${ctx.cfg.omniroute.bind}:${ctx.cfg.omniroute.port}`, severity: "error" });
    const allow = fs.readFileSync(path.join(OR.omnirouteDir(), "allow", "egress-allowlist.txt"), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
    const want = Object.values(ctx.cfg.providers).map((p) => p.egressHost).filter(Boolean);
    out.push({ check: "omniroute.allowlist", ok: JSON.stringify(allow) === JSON.stringify(want), detail: allow.join(", "), severity: "error" });
    return out;
  },
  async uninstall(ctx) {
    const done = [];
    if (fs.existsSync(OR.composeFile()) && OR.dockerStatus().server) { try { OR.omniStop(ctx); done.push("containers removed (volume kept)"); } catch {} }
    for (const [f] of OR.renderFiles(ctx.cfg, ctx.lock)) done.push(`${path.basename(f)}: ${removeManaged(ctx, f)}`);
    if (ctx.opts.purgeVolumes) {
      const r = run("docker", ["volume", "rm", `${ctx.cfg.omniroute.projectName}_data`]);
      done.push(r.status === 0 ? "data volume removed (--purge-volumes)" : "data volume not removed");
    }
    return done;
  },
};

// First start: start (with isolation verification), bootstrap hardening, mint credentials, import providers
// through the documented API, apply routing profiles. Each step is idempotent.
export async function initGateway(ctx) {
  const lines = [];
  await OR.omniStart(ctx);
  OR.omniAdmin(ctx, ["bootstrap"]); lines.push("hardening applied");
  const store = ctx.store();
  for (const w of ["read", "inference"]) if (!store.get(`omniroute.${w}`)) { OR.mintCredential(ctx, w); lines.push(`minted ${w}`); }
  const imp = OR.importProviders(ctx);
  lines.push(...imp.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => `provider ${l}`));
  for (const p of imp.manual) ctx.report.manual.push(`Connect ${p} in the dashboard (omni-dashboard → Providers); copy the key with: ignideck secrets copy ${ctx.cfg.providers[p]?.secret}`);
  if (ctx.cfg.providers.groq) ctx.report.manual.push("In the dashboard, turn OFF 'importFreeModelsOnly' for Gemini and Groq (OmniRoute reads list prices as paid and empties their catalogues; the routed key's allowlist is the real filter).");
  ctx.report.manual.push("Optional privacy hardening (owner decision): OpenRouter account setting 'no training' for free models; Groq ZDR toggle.");
  try { OR.omniAdmin(ctx, ["profiles"]); lines.push("routing profiles applied"); }
  catch (e) { ctx.report.warnings.push(`routing profiles not applied: ${e.message} (models are never replaced automatically)`); }
  return lines.join("; ");
}

export const claudeAuto = {
  name: "claude-auto",
  describe: "Claude Auto: native-first runs with checkpoints, policy-gated isolated routed fallback",
  plan(ctx) {
    return [
      step("claude-auto.state", "Create owner-only state and sanitized-workspace roots", {
        check: () => ({ needed: !fs.existsSync(stateRoot()) || !fs.existsSync(paths.workspaces), detail: fs.existsSync(stateRoot()) ? "present" : "create" }),
        async apply() {
          ensureDir(stateRoot(), { secure: true }); ensureDir(path.join(stateRoot(), "runs"));
          ensureDir(paths.workspaces, { secure: true });
          return "created (default policy native-only for every unclassified workspace)";
        },
      }),
      step("claude-auto.platform", "Routed execution availability on this platform", {
        check() {
          const p = routedPlatformCheck(ctx.cfg);
          if (!p.ok) ctx.report.notes.push(`claude-auto: ${p.reason}`);
          return { needed: false, detail: p.ok ? `routed allowed (${p.basis})` : "routed disabled (native-only on this platform)" };
        },
      }),
    ];
  },
  doctor(ctx) {
    const out = [];
    const root = stateRoot();
    out.push({ check: "claude-auto.state", ok: fs.existsSync(root) && isOwnerOnly(root), detail: fs.existsSync(root) ? (isOwnerOnly(root) ? "owner-only" : "PERMISSIONS TOO OPEN") : "missing", severity: "error" });
    out.push({ check: "claude-auto.node", ok: !!which("node"), detail: which("node") ? "node on PATH (hooks)" : "node not on PATH: hooks cannot run", severity: "error" });
    const p = routedPlatformCheck(ctx.cfg);
    out.push({ check: "claude-auto.routed-platform", ok: true, detail: p.ok ? `allowed (${p.basis})` : "disabled on this platform (native-only)", severity: "info" });
    if (which("claude") || envVar("CLAUDE_BIN")) {
      const iso = claudeSupportsIsolation(ctx.cfg);
      out.push({ check: "claude-auto.isolation-flags", ok: iso.ok, detail: iso.ok ? "Claude Code exposes the isolation flags" : iso.reason, severity: p.ok ? "error" : "warn" });
    }
    return out;
  },
};

export { secureDir, healthy };
