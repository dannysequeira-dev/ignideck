// Refresh a repository's local Graphify code graph (AST only: no LLM, no HTML, no Git hooks). Portable port of
// graphify-refresh.ps1: skips when no code changed, refuses to run twice at once, restores the previous graph on
// failure. Exit codes: 0 refreshed or up to date, 1 failed (previous graph kept), 2 another refresh is running.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { run, which, resolveExe } from "../core/proc.mjs";
import { acquireLock } from "../core/fsx.mjs";

const SKIP = /\.(md|mdx|txt|css|scss|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp4|webm|mp3|pdf|lock)$/i;

export async function graphRefresh(argv) {
  const o = { path: ".", force: false };
  for (let i = 0; i < argv.length; i++) {
    if (/^-(-)?path$/i.test(argv[i])) o.path = argv[++i];
    else if (/^-(-)?force$/i.test(argv[i])) o.force = true;
  }
  for (const t of ["git", "graphify"]) if (!which(t)) { console.error(`${t} is not on PATH.`); return 1; }
  const g = (args) => run("git", ["-C", o.path, "-c", "core.quotePath=false", ...args]);
  const top = g(["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) { console.error(`Not a Git repository: ${o.path}`); return 1; }
  const root = path.resolve(top.stdout.trim());
  const out = path.join(root, "graphify-out"), graph = path.join(out, "graph.json"), stamp = path.join(out, ".refresh-fingerprint"), backup = path.join(out, ".refresh-backup");
  const graphify = (args) => { const [exe, ...pre] = resolveExe("graphify"); return run(exe, [...pre, ...args], { cwd: root, env: { PYTHONIOENCODING: "utf-8" }, timeout: 1800000 }); };

  // Keep generated output out of Git without touching the shared .gitignore.
  if (run("git", ["-C", root, "check-ignore", "-q", "graphify-out/graph.json"]).status !== 0) {
    const ex = run("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude"]).stdout.trim();
    fs.mkdirSync(path.dirname(ex), { recursive: true });
    fs.appendFileSync(ex, "\n/graphify-out/\n");
  }
  fs.mkdirSync(out, { recursive: true });

  const fingerprint = () => {
    const files = [...new Set(run("git", ["-C", root, "-c", "core.quotePath=false", "ls-files", "-co", "--exclude-standard"]).stdout.split(/\r?\n/).filter((f) => f && !SKIP.test(f)))].sort();
    const lines = [graphify(["--version"]).stdout.split(/\r?\n/)[0]];
    for (const f of files) { const p = path.join(root, f); try { lines.push(`${f} ${crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")}`); } catch {} }
    return crypto.createHash("sha256").update(lines.join("\n")).digest("hex");
  };
  const nodes = () => (JSON.parse(fs.readFileSync(graph, "utf8")).nodes ?? []).length;
  const restore = () => {
    for (const f of fs.readdirSync(out, { withFileTypes: true })) if (f.isFile()) fs.rmSync(path.join(out, f.name), { force: true });
    for (const f of fs.readdirSync(backup)) if (f !== ".complete") fs.copyFileSync(path.join(backup, f), path.join(out, f));
    fs.rmSync(backup, { recursive: true, force: true });
  };

  let release;
  try { release = acquireLock("graph-refresh", { dir: path.join(out, ".locks"), timeoutMs: 0 }); }
  catch { console.error("Another graph refresh is running."); return 2; }
  try {
    if (fs.existsSync(backup)) {
      // A previous run was killed. Only a fully written backup may replace the current files.
      if (fs.existsSync(path.join(backup, ".complete"))) { restore(); console.log("Recovered the graph of an interrupted refresh."); }
      else fs.rmSync(backup, { recursive: true, force: true });
    }
    const now = fingerprint();
    if (!o.force && fs.existsSync(graph) && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8").trim() === now) { console.log("Graph is up to date; no code changed."); return 0; }
    const before = fs.existsSync(graph) ? nodes() : 0;
    fs.mkdirSync(backup, { recursive: true });
    for (const f of fs.readdirSync(out, { withFileTypes: true })) if (f.isFile()) fs.copyFileSync(path.join(out, f.name), path.join(backup, f.name));
    fs.writeFileSync(path.join(backup, ".complete"), "");
    try {
      for (const cmd of [["extract", ".", "--code-only"], ["cluster-only", ".", "--no-label", "--no-viz"]]) {
        const r = graphify(cmd);
        if (r.status !== 0) throw new Error(`graphify ${cmd[0]} failed (${r.status}):\n${(r.stdout + r.stderr).split(/\r?\n/).slice(-5).join("\n")}`);
      }
      const after = nodes();
      if (after === 0 || (after < before / 2 && !o.force)) throw new Error(`Suspicious result: ${before} -> ${after} nodes. Use --force if this is intended.`);
      if (fs.existsSync(path.join(out, "graph.html"))) throw new Error("Unexpected graph.html.");
      fs.writeFileSync(stamp, now);
      fs.rmSync(backup, { recursive: true, force: true });
      console.log(`Graph refreshed: ${before} -> ${after} nodes.`);
      return 0;
    } catch (e) {
      restore();
      console.error(`Refresh failed; previous graph kept. ${e.message}`);
      return 1;
    }
  } finally { release(); }
}
