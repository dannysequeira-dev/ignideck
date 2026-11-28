// Native model strategy through the real CLI in a sandboxed home (Claude Code test double; no model is called).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, ws, git, syntheticRepo, readJson, repo } from "../helpers.mjs";
import { checkModels } from "../../src/core/models.mjs";
import { BLOCK_BEGIN } from "../../src/components/model-strategy.mjs";
import { loadConfig, migrateState } from "../../src/core/config.mjs";
import { SECRET_TEXT } from "../../src/claude-auto/workspace.mjs";

const LOCAL = ["--components", "claude-code,claude-auto", "--yes"];
const NAMES = ["Explore", "implementer", "architect"];
const agent = (sb, n) => path.join(sb.claude, "agents", `${n}.md`);
const settings = (sb) => readJson(path.join(sb.claude, "settings.json"));
const instructions = (sb) => fs.readFileSync(path.join(sb.claude, "CLAUDE.md"), "utf8");
const write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const localConfig = (sb, models) => write(path.join(sb.data, "config", "local.json"), JSON.stringify({ schemaVersion: 1, claude: { models } }));
const install = (sb, extra = []) => { const r = ws(["install", ...LOCAL, ...extra], sb); assert.equal(r.code, 0, r.out); return r; };
const doctor = (sb) => {
  const d = ws(["doctor", "--json", ...LOCAL], sb);
  return Object.fromEntries(JSON.parse(d.stdout.slice(d.stdout.indexOf("["))).map((c) => [c.check, c]));
};
const front = (file, key) => new RegExp(`^${key}: (.+)$`, "m").exec(fs.readFileSync(file, "utf8"))?.[1];
const withSandbox = (name, fn) => () => { const sb = sandbox(name); try { fn(sb); } finally { sb.cleanup(); } };

test("fresh install enables the strategy: opusplan, three agents with the assigned models, delegation block", withSandbox("ms-fresh", (sb) => {
  install(sb);
  assert.equal(settings(sb).model, "opusplan");
  assert.deepEqual(NAMES.map((n) => front(agent(sb, n), "model")), ["haiku", "sonnet", "opus"]);
  for (const n of ["Explore", "architect"]) assert.equal(front(agent(sb, n), "tools"), "Read, Glob, Grep", `${n} is read-only`);
  assert.equal(front(agent(sb, "implementer"), "disallowedTools"), "Agent");
  assert.ok(instructions(sb).includes(BLOCK_BEGIN));
  assert.match(instructions(sb), /Do trivial work yourself/);
  const checks = doctor(sb);
  for (const k of ["claude-models.default", "claude-models.delegation", "claude-models.overrides", ...NAMES.map((n) => `claude-models.agent.${n}`)]) assert.ok(checks[k].ok, `${k}: ${checks[k].detail}`);
  assert.ok(!/^\s+APPLY/m.test(install(sb).out), "idempotent");
  assert.equal(instructions(sb).split(BLOCK_BEGIN).length, 2);
}));

test("an existing model preference wins, is reported by doctor, and changes only with --force-settings", withSandbox("ms-pref", (sb) => {
  write(path.join(sb.claude, "settings.json"), JSON.stringify({ model: "sonnet" }));
  const r = install(sb);
  assert.equal(settings(sb).model, "sonnet");
  assert.match(r.out, /model preference 'sonnet' kept/);
  assert.equal(ws(["repair", ...LOCAL], sb).code, 0);
  assert.equal(settings(sb).model, "sonnet", "repair never replaces it");
  const c = doctor(sb)["claude-models.default"];
  assert.equal(c.ok, false);
  assert.equal(c.severity, "warn");
  assert.match(c.detail, /conflict.*model=sonnet.*opusplan/);
  assert.equal(ws(["uninstall", ...LOCAL], sb).code, 0);
  assert.equal(settings(sb).model, "sonnet", "never ours, never removed");
  install(sb, ["--force-settings"]);
  assert.equal(settings(sb).model, "opusplan");
}));

test("a model the user removes is not re-added", withSandbox("ms-removed", (sb) => {
  install(sb);
  const s = settings(sb); delete s.model;
  write(path.join(sb.claude, "settings.json"), JSON.stringify(s));
  assert.equal(ws(["repair", ...LOCAL], sb).code, 0);
  assert.equal(settings(sb).model, undefined);
}));

test("disabled before install: nothing is written; disabled afterwards: only unchanged managed items are removed", withSandbox("ms-off", (sb) => {
  write(path.join(sb.claude, "CLAUDE.md"), "# mine\n");
  localConfig(sb, { enabled: false });
  install(sb);
  assert.equal(settings(sb).model, undefined);
  assert.ok(!fs.existsSync(path.join(sb.claude, "agents")));
  assert.equal(instructions(sb), "# mine\n");
  assert.equal(doctor(sb)["claude-models.strategy"].detail, "disabled");

  localConfig(sb, { enabled: true });
  install(sb);
  fs.appendFileSync(agent(sb, "architect"), "\nmy extra rule\n");
  localConfig(sb, { enabled: false });
  install(sb);
  assert.equal(settings(sb).model, undefined);
  assert.ok(!fs.existsSync(agent(sb, "Explore")) && !fs.existsSync(agent(sb, "implementer")));
  assert.match(fs.readFileSync(agent(sb, "architect"), "utf8"), /my extra rule/);
  assert.equal(instructions(sb), "# mine\n");
}));

test("local overrides reconfigure managed values; invalid or routed identifiers are refused", withSandbox("ms-cfg", (sb) => {
  install(sb);
  localConfig(sb, { default: "sonnet", architecture: "fable" });
  install(sb);
  assert.equal(settings(sb).model, "sonnet");
  assert.equal(front(agent(sb, "architect"), "model"), "fable");
  assert.match(instructions(sb), /`architect` \(fable,/);
  localConfig(sb, { exploration: "coding-fast" });
  const r = ws(["install", ...LOCAL], sb);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /claude\.models: exploration must be one of/);
}));

test("user agents are never overwritten or adopted, even by repair or --force", withSandbox("ms-user", (sb) => {
  const mine = "---\nname: Explore\nmodel: opus\n---\nmine\n";
  write(agent(sb, "Explore"), mine);
  const elsewhere = path.join(sb.claude, "agents", "team", "planner.md");
  write(elsewhere, "---\nname: architect\n---\nmine too\n");
  const identical = fs.readFileSync(path.join(repo, "assets/claude/agents/implementer.md"), "utf8").replace(/\r\n/g, "\n").replace("{{MODEL}}", "sonnet");
  write(agent(sb, "implementer"), identical);
  install(sb, ["--force"]);
  assert.equal(ws(["repair", ...LOCAL], sb).code, 0);
  assert.equal(fs.readFileSync(agent(sb, "Explore"), "utf8"), mine);
  assert.ok(!fs.existsSync(agent(sb, "architect")), "no second agent with the same name");
  const c = doctor(sb);
  assert.match(c["claude-models.agent.Explore"].detail, /your own agent kept/);
  assert.match(c["claude-models.agent.architect"].detail, /already exists/);
  assert.ok(c["claude-models.agent.implementer"].ok);
  assert.equal(ws(["uninstall", ...LOCAL], sb).code, 0);
  for (const f of [agent(sb, "Explore"), agent(sb, "implementer"), elsewhere]) assert.ok(fs.existsSync(f), `${path.basename(f)} survives uninstall`);
}));

test("safe uninstall: unchanged managed items go, customized ones stay, user instructions are restored byte for byte", withSandbox("ms-un", (sb) => {
  for (const original of ["# mine\n\nkeep this\n", "# mine\r\nkeep this\r\n"]) {
    write(path.join(sb.claude, "CLAUDE.md"), original);
    install(sb);
    fs.appendFileSync(agent(sb, "implementer"), "customized\n");
    install(sb, ["--force"]);
    assert.match(fs.readFileSync(agent(sb, "implementer"), "utf8"), /customized/);
    const r = ws(["uninstall", ...LOCAL], sb);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /agent implementer: kept \(modified\)/);
    assert.ok(!fs.existsSync(agent(sb, "Explore")) && !fs.existsSync(agent(sb, "architect")));
    assert.ok(fs.existsSync(agent(sb, "implementer")));
    assert.equal(instructions(sb), original);
    assert.ok(!fs.existsSync(path.join(sb.claude, "settings.json")) || settings(sb).model === undefined);
    fs.rmSync(sb.data, { recursive: true, force: true });
    fs.rmSync(sb.claude, { recursive: true, force: true });
    fs.mkdirSync(sb.claude, { recursive: true });
  }
}));

test("an edited delegation block and the user's own delegation section are both left alone", withSandbox("ms-block", (sb) => {
  write(path.join(sb.claude, "CLAUDE.md"), "# Model delegation\n\nmy rules\n");
  install(sb);
  assert.ok(!instructions(sb).includes(BLOCK_BEGIN));
  write(path.join(sb.claude, "CLAUDE.md"), "# other\n");
  install(sb);
  const edited = instructions(sb).replace("Do trivial work yourself", "Delegate nothing");
  write(path.join(sb.claude, "CLAUDE.md"), edited);
  install(sb, ["--force"]);
  assert.equal(instructions(sb), edited);
  assert.equal(ws(["uninstall", ...LOCAL], sb).code, 0);
  assert.equal(instructions(sb), edited);
}));

test("instructions created by Ignideck are removed completely on uninstall", withSandbox("ms-own", (sb) => {
  install(sb);
  assert.equal(ws(["uninstall", ...LOCAL], sb).code, 0);
  assert.ok(!fs.existsSync(path.join(sb.claude, "CLAUDE.md")));
}));

test("rollback restores ownership records, so a later install applies the strategy again", withSandbox("ms-rb", (sb) => {
  install(sb);
  assert.equal(ws(["rollback"], sb).code, 0);
  assert.ok(!fs.existsSync(agent(sb, "Explore")));
  assert.deepEqual(readJson(path.join(sb.data, "state", "install-state.json")).managed.settings, {});
  install(sb, ["--restart"]);
  assert.equal(settings(sb).model, "opusplan");
  assert.ok(fs.existsSync(agent(sb, "Explore")));
}));

test("an installation made before the strategy existed is not changed until the owner opts in", withSandbox("ms-up", (sb) => {
  write(path.join(sb.data, "state", "install-state.json"), JSON.stringify({ schemaVersion: 2, components: { "claude-code": {} }, runs: [], managed: { settings: {}, files: {} } }));
  const r = install(sb);
  assert.match(r.out, /not enabled automatically/);
  assert.equal(settings(sb).model, undefined);
  assert.ok(!fs.existsSync(agent(sb, "Explore")));
  assert.match(doctor(sb)["claude-models.strategy"].detail, /opt in/);
  localConfig(sb, { enabled: true });
  install(sb);
  assert.equal(settings(sb).model, "opusplan");
  assert.equal(migrateState({ schemaVersion: 2, components: {}, managed: {} }).modelStrategyOptIn, false);
}));

test("native sessions get no injected model flag or variable: Claude Code resolves the user's settings", withSandbox("ms-native", (sb) => {
  install(sb);
  const r = syntheticRepo(sb);
  const cap = path.join(sb.root, "cap.jsonl");
  assert.equal(ws(["run", "claude-auto", "-p", "x"], sb, { cwd: r, env: { FAKE_CLAUDE_CAPTURE: cap } }).code, 0);
  const seen = JSON.parse(fs.readFileSync(cap, "utf8").trim().split("\n")[0]);
  assert.ok(!seen.argv.includes("--model"));
  assert.deepEqual(seen.env.models, {});
  assert.ok(seen.env.CLAUDE_CONFIG_DIR === sb.claude, "native uses the user's configuration directory");
  assert.equal(git(r, "status", "--porcelain").includes(".claude"), false);
}));

test("manifest strategy and templates: supported aliases, generic text, no secrets or home paths", () => {
  const m = loadConfig().claude.models;
  assert.deepEqual(m, { enabled: true, default: "opusplan", exploration: "haiku", implementation: "sonnet", architecture: "opus" });
  for (const bad of [{ default: "gemini/gemini-3.8-flash" }, { default: "coding-fast" }, { implementation: "opusplan" }, { exploration: "" }, { enabled: "yes" }, { extra: 1 }]) {
    assert.throws(() => checkModels({ ...m, ...bad }), /claude\.models/, JSON.stringify(bad));
  }
  assert.ok(checkModels({ ...m, default: "fable", architecture: "claude-opus-5-5" }));
  const files = ["delegation.md", ...NAMES.map((n) => `agents/${n}.md`)].map((f) => fs.readFileSync(path.join(repo, "assets/claude", f), "utf8"));
  for (const t of files) {
    assert.ok(!SECRET_TEXT.test(t) && !/[A-Za-z]:\\Users|\/home\/|\/Users\//.test(t));
    assert.ok(!/claude-(opus|sonnet|haiku|fable)-\d/.test(t), "no dated or versioned model ids");
  }
});
