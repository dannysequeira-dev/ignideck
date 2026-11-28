// Third-party components, installed from pinned upstream sources (never vendored):
// plugin marketplaces (git commit), Graphify and Spec Kit (uv, exact version), Task Observer (git commit),
// and optional user skills from a user-supplied directory.
import fs from "node:fs";
import path from "node:path";
import { paths, tildify } from "../core/platform.mjs";
import { ensureDir, readJson, writeJson, secureDir, sha256 } from "../core/fsx.mjs";
import { run, which, version, resolveExe } from "../core/proc.mjs";
import { step } from "./common.mjs";
import { taskObserverDir, taskObserverWorkspace } from "./claude-code.mjs";
import { SECRET_TEXT } from "../claude-auto/workspace.mjs";

const git = (args, cwd) => run("git", args, { cwd, timeout: 600000 });

// Shallow fetch of one exact commit; verifies HEAD afterwards. Idempotent.
export function checkoutCommit(repo, commit, dest) {
  if (fs.existsSync(path.join(dest, ".git"))) {
    if (git(["rev-parse", "HEAD"], dest).stdout.trim() === commit) return "present";
  } else {
    ensureDir(dest);
    git(["init", "-q"], dest);
    git(["remote", "add", "origin", repo], dest);
  }
  const f = git(["-c", "protocol.version=2", "fetch", "-q", "--depth", "1", "origin", commit], dest);
  if (f.status !== 0) throw new Error(`fetch ${commit.slice(0, 12)} from ${repo} failed: ${f.stderr.trim().split("\n").at(-1)}`);
  git(["-c", "advice.detachedHead=false", "checkout", "-q", "--force", "FETCH_HEAD"], dest);
  const head = git(["rev-parse", "HEAD"], dest).stdout.trim();
  if (head !== commit) throw new Error(`commit verification failed for ${repo}: got ${head}`);
  return "fetched";
}

const claude = (args) => { const [exe, ...pre] = resolveExe("claude"); return run(exe, [...pre, ...args], { timeout: 600000 }); };
const pluginsDir = () => path.join(paths.claude, "plugins");
const knownMarketplaces = () => readJson(path.join(pluginsDir(), "known_marketplaces.json"), {});
const installedPlugins = () => readJson(path.join(pluginsDir(), "installed_plugins.json"), { plugins: {} }).plugins ?? {};

export const plugins = {
  name: "plugins",
  describe: "Claude Code plugins (Ponytail, Agent Skills, Claude Code Setup) from commit-pinned marketplaces",
  plan(ctx) {
    const { cfg, lock } = ctx;
    const steps = [];
    for (const [mpName, mp] of Object.entries(lock.plugins)) {
      const dest = path.join(paths.data, "marketplaces", mpName);
      const known = knownMarketplaces()[mpName];
      steps.push(step(`plugins.marketplace.${mpName}`, `Marketplace ${mpName} @ ${mp.commit.slice(0, 12)} (${mp.license})`, {
        network: true,
        check() {
          const pinnedRef = fs.existsSync(path.join(dest, ".git")) && git(["rev-parse", "HEAD"], dest).stdout.trim() === mp.commit;
          if (mp.registerFrom) {
            const ok = pinnedRef && known;
            return { needed: !ok, detail: ok ? `registered from ${mp.registerFrom}; plugin content verified against the audited commit` : "fetch audited reference + register" };
          }
          if (known && path.resolve(known.installLocation ?? "") !== path.resolve(dest) && !known.source?.path) {
            return { needed: false, detail: `already configured from ${known.source?.repo ?? known.source?.source} (unpinned legacy source kept; see docs/migration.md)` };
          }
          const ok = pinnedRef && known;
          return { needed: !ok, detail: ok ? "pinned and registered" : "fetch + register" };
        },
        async apply() {
          const r = checkoutCommit(mp.repo, mp.commit, dest);
          if (!knownMarketplaces()[mpName]) {
            // Reserved (official) marketplaces must be registered from their GitHub source and cannot be pinned to a
            // commit; the local checkout then serves as the audited reference for a content check after install.
            const a = claude(["plugin", "marketplace", "add", mp.registerFrom ?? dest]);
            if (a.status !== 0) throw new Error(`claude plugin marketplace add failed: ${a.stderr.trim().slice(0, 300)}`);
          }
          return r;
        },
      }));
    }
    for (const [key, p] of Object.entries(cfg.plugins)) {
      steps.push(step(`plugins.install.${key}`, `Plugin ${p.plugin} (default ${p.defaultEnabled ? "on" : "off"}; profiles enable it)`, {
        network: true,
        check: () => ({ needed: !installedPlugins()[p.plugin], detail: installedPlugins()[p.plugin] ? `installed ${installedPlugins()[p.plugin][0]?.version}` : "not installed" }),
        async apply() {
          const r = claude(["plugin", "install", p.plugin, "--scope", "user"]);
          if (r.status !== 0) throw new Error(`claude plugin install ${p.plugin} failed: ${r.stderr.trim().slice(0, 300)}`);
          // We just installed it: we own its enabled flag, which stays at the configured default.
          const f = path.join(paths.claude, "settings.json");
          const s = readJson(f, {});
          s.enabledPlugins = { ...(s.enabledPlugins ?? {}), [p.plugin]: p.defaultEnabled };
          ctx.backup.save(f);
          writeJson(f, s);
          const want = lock.plugins[p.marketplace];
          const got = installedPlugins()[p.plugin]?.[0];
          if (want.registerFrom) {
            const v = verifyPluginContent(p, want, got);
            if (!v.ok) {
              claude(["plugin", "uninstall", p.plugin, "--scope", "user"]);
              ctx.report.warnings.push(`${p.plugin} refused and removed: ${v.reason}. The lock must be re-audited before it can be installed (docs/known-limitations.md).`);
              return "refused (content differs from the audited commit)";
            }
            return `installed ${got?.version ?? "?"} (content identical to audited ${want.commit.slice(0, 12)})`;
          }
          if (got?.gitCommitSha && got.gitCommitSha !== want.commit) ctx.report.warnings.push(`${p.plugin}: installed commit ${got.gitCommitSha.slice(0, 12)} differs from lock ${want.commit.slice(0, 12)}`);
          return `installed ${got?.version ?? "?"}`;
        },
      }));
    }
    return steps;
  },
  doctor(ctx) {
    const inst = installedPlugins();
    return Object.values(ctx.cfg.plugins).map((p) => {
      const got = inst[p.plugin]?.[0];
      const want = ctx.lock.plugins[p.marketplace];
      if (want.registerFrom && got) {
        const v = verifyPluginContent(p, want, got);
        return { check: `plugins.${p.plugin}`, ok: v.ok, detail: v.ok ? `${got.version} (content identical to audited ${want.commit.slice(0, 12)})` : v.reason, severity: "warn" };
      }
      const pinned = !got?.gitCommitSha || got.gitCommitSha === want.commit;
      return { check: `plugins.${p.plugin}`, ok: !!got && pinned, detail: got ? `${got.version}${pinned ? "" : ` (commit ${got.gitCommitSha.slice(0, 12)} != lock ${want.commit.slice(0, 12)})`}` : "not installed", severity: "warn" };
    });
  },
};

// The tools' Python is pinned (lock runtime.python.tools): on a newer interpreter, transitive dependencies may lack
// wheels and fall back to native source builds (for example tree-sitter needing a C compiler on Windows).
const pyArgs = (ctx) => (ctx.lock.runtime.python?.tools ? ["--python", ctx.lock.runtime.python.tools] : []);
const uvError = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^(error|hint)\b|failed|unable/i.test(l)).slice(-4).join(" | ") || s.trim().split(/\r?\n/).slice(-2).join(" ");

function uvTool(key, bin) {
  const pkg = (ctx) => ctx.lock.tools[key];
  return {
    name: key,
    describe: `${key} (uv tool from PyPI, exact version from the lock)`,
    plan(ctx) {
      const t = pkg(ctx);
      return [step(`${key}.install`, `Install ${t.package}==${t.version} with uv`, {
        network: true,
        check() {
          const v = version(bin);
          if (v === t.version) return { needed: false, detail: `${v} installed` };
          if (v) return { needed: false, detail: `${v} installed; lock says ${t.version} (not changed automatically: ignideck update)` };
          if (!which("uv")) return { needed: false, manual: "Install uv (https://docs.astral.sh/uv/getting-started/installation/), then: ignideck repair", detail: "uv missing" };
          return { needed: true, detail: "not installed" };
        },
        async apply() {
          const r = run("uv", ["tool", "install", ...pyArgs(ctx), "--index-url", t.index, `${t.package}==${t.version}`], { timeout: 900000 });
          if (r.status !== 0) throw new Error(`uv tool install ${t.package} failed: ${uvError(r.stderr)}`);
          return `installed ${t.version}`;
        },
      })];
    },
    doctor(ctx) {
      const t = pkg(ctx), v = version(bin);
      return [{ check: `${key}.version`, ok: v === t.version, detail: v ? `${v} (lock ${t.version})` : "not installed", severity: "warn" }];
    },
    drift(ctx) { const v = version(bin), t = pkg(ctx); return v && v !== t.version ? { installed: v, locked: t.version } : null; },
    async upgrade(ctx) {
      const t = pkg(ctx);
      const r = run("uv", ["tool", "install", "--force", ...pyArgs(ctx), "--index-url", t.index, `${t.package}==${t.version}`], { timeout: 900000 });
      if (r.status !== 0) throw new Error(`uv install of ${t.package}==${t.version} failed: ${uvError(r.stderr)}`);
    },
  };
}

export const graphify = uvTool("graphify", "graphify");
export const specKit = uvTool("spec-kit", "specify");

export const taskObserver = {
  name: "task-observer",
  describe: "Task Observer (CC BY 4.0, Eoghan Henn) at a pinned commit, machine-local workspace",
  plan(ctx) {
    const t = ctx.lock.tools["task-observer"];
    const dest = taskObserverDir();
    return [
      step("task-observer.source", `Fetch Task Observer ${t.version} @ ${t.commit.slice(0, 12)}`, {
        network: true,
        check() {
          const ok = fs.existsSync(path.join(dest, ".git")) && git(["rev-parse", "HEAD"], dest).stdout.trim() === t.commit;
          return { needed: !ok, detail: ok ? "present" : "fetch" };
        },
        async apply() {
          const r = checkoutCommit(t.repo, t.commit, dest);
          const m = readJson(path.join(dest, ".claude-plugin", "plugin.json"), null);
          if (!m || m.version !== t.version) throw new Error(`Task Observer manifest version ${m?.version ?? "missing"} != ${t.version}`);
          return r;
        },
      }),
      step("task-observer.workspace", "Create the machine-local Task Observer workspace (owner-only, empty)", {
        check: () => ({ needed: !fs.existsSync(taskObserverWorkspace()), detail: fs.existsSync(taskObserverWorkspace()) ? "present" : "create" }),
        async apply() { ensureDir(taskObserverWorkspace()); secureDir(taskObserverWorkspace()); return "created"; },
      }),
    ];
  },
  doctor(ctx) {
    const t = ctx.lock.tools["task-observer"];
    const dest = taskObserverDir();
    const head = fs.existsSync(dest) ? git(["rev-parse", "HEAD"], dest).stdout.trim() : "";
    return [{ check: "task-observer.source", ok: head === t.commit, detail: head ? `${head.slice(0, 12)} (lock ${t.commit.slice(0, 12)})` : "not installed", severity: "warn" }];
  },
};

// Content pin for plugins whose marketplace cannot be pinned by commit: the installed plugin directory must be
// byte-identical to the plugin directory of the audited checkout (relative paths and file hashes).
export function verifyPluginContent(p, mp, got) {
  const ref = path.join(paths.data, "marketplaces", p.marketplace);
  const manifest = readJson(path.join(ref, ".claude-plugin", "marketplace.json"), null);
  const name = p.plugin.split("@")[0];
  const src = manifest?.plugins?.find((x) => x.name === name)?.source;
  if (typeof src !== "string" || !src.startsWith("./")) return { ok: false, reason: `no audited reference for ${name} in ${tildify(ref)}` };
  if (!got?.installPath || !fs.existsSync(got.installPath)) return { ok: false, reason: "installed plugin directory not found" };
  const a = treeHash(path.join(ref, src), { eol: true }), b = treeHash(got.installPath, { eol: true });
  return a === b ? { ok: true } : { ok: false, reason: `installed content (marketplace commit ${String(got.gitCommitSha ?? "?").slice(0, 12)}) differs from audited ${mp.commit.slice(0, 12)}` };
}

// eol: compare text with LF line endings (git core.autocrlf may differ between two checkouts of the same commit).
function treeHash(dir, { eol = false } = {}) {
  const parts = [];
  const body = (p) => { const b = fs.readFileSync(p); return eol && !b.includes(0) ? b.toString("latin1").replace(/\r\n/g, "\n") : b; };
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else parts.push(path.relative(dir, p).replace(/\\/g, "/") + ":" + sha256(body(p))); } };
  walk(dir);
  return sha256(parts.join("\n"));
}

function scanSkill(dir) {
  const hits = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (fs.statSync(p).size < 2 * 1024 * 1024 && SECRET_TEXT.test(fs.readFileSync(p, "latin1"))) hits.push(path.relative(dir, p)); } };
  walk(dir);
  return hits;
}

export const userSkills = {
  name: "user-skills",
  describe: "Copy approved user skills from --skills-source into ~/.claude/skills (duplicates skipped, secrets refused)",
  plan(ctx) {
    const src = ctx.opts.skillsSource;
    if (!src) return [step("user-skills.source", "User skills", { check: () => ({ needed: false, detail: "no --skills-source given (third-party skills are never vendored)" }) })];
    const dest = path.join(paths.claude, "skills");
    const skills = fs.existsSync(src) ? fs.readdirSync(src, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(src, e.name, "SKILL.md"))).map((e) => e.name) : [];
    return skills.map((name) => step(`user-skills.${name}`, `Skill ${name}`, {
      check() {
        const d = path.join(dest, name);
        if (!fs.existsSync(d)) return { needed: true, detail: "copy" };
        return { needed: false, detail: treeHash(d) === treeHash(path.join(src, name)) ? "identical (duplicate skipped)" : "different version present (kept; resolve manually)" };
      },
      async apply() {
        const hits = scanSkill(path.join(src, name));
        if (hits.length) { ctx.report.warnings.push(`skill ${name} refused: secret-like content in ${hits.join(", ")}`); return "refused"; }
        ctx.backup.save(path.join(dest, name));
        fs.cpSync(path.join(src, name), path.join(dest, name), { recursive: true, errorOnExist: true, force: false });
        return "copied";
      },
    }));
  },
  doctor: () => [],
};

export { tildify };
