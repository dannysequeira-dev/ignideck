// Legacy migration with SYNTHETIC fixtures only: a fake legacy OmniRoute directory, Claude Auto module, policies and
// PowerShell profile line in a sandboxed home. No real legacy installation, credential or container is involved.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, ws, readJson } from "../helpers.mjs";

const FAKE_ENV = { INITIAL_PASSWORD: "test-initial-password-0001", JWT_SECRET: "test-jwt-secret-0002", API_KEY_SECRET: "test-api-key-secret-0003", STORAGE_ENCRYPTION_KEY: "test-storage-key-0004" };

function legacyFixture(sb) {
  const tools = path.join(sb.home, ".claude", "tools");
  fs.mkdirSync(path.join(tools, "omniroute", "keys"), { recursive: true });
  fs.writeFileSync(path.join(tools, "omniroute", "compose.yaml"), "name: omniroute\nservices: {}\n");
  fs.writeFileSync(path.join(tools, "omniroute", "omniroute.env"), Object.entries(FAKE_ENV).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  fs.mkdirSync(path.join(tools, "claude-auto"), { recursive: true });
  fs.writeFileSync(path.join(tools, "claude-auto", "ClaudeAuto.psm1"), "$script:Protected = '(?i)fabrikam|northwind'   # synthetic\n");
  const state = path.join(sb.home, ".claude", "state", "claude-auto");
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, "policies.json"), JSON.stringify({ schema: 1, workspaces: { "c:/synthetic/public-lib": { policy: "public-fallback", autoContinue: false, combo: "coding-fast" } } }));
  fs.writeFileSync(path.join(sb.home, "pwsh-profile.ps1"), '. "$HOME/.claude/scripts/claude-profiles.ps1"\n');
  return tools;
}

const snapshot = (dir) => {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, "utf8"); } };
  walk(dir);
  return out;
};

test("legacy migration (synthetic): dry run changes nothing; apply adopts secrets, policies and protected names; legacy files untouched", () => {
  const sb = sandbox("migrate");
  try {
    const tools = legacyFixture(sb);
    const before = snapshot(tools);
    const dry = ws(["migrate", "--from-legacy", "--dry-run"], sb);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /protected-workspace patterns \(2\)/);
    assert.ok(!fs.existsSync(path.join(sb.data, "config", "local.json")), "dry run writes nothing");
    assert.ok(!dry.out.includes(FAKE_ENV.JWT_SECRET));

    const r = ws(["migrate", "--from-legacy", "--yes", "--offline", "--components", "claude-auto,shell", "--shells", "pwsh"], sb);
    assert.equal(r.code, 0, r.out);
    for (const v of Object.values(FAKE_ENV)) assert.ok(!r.out.includes(v), "secret values are never printed");
    const store = readJson(path.join(sb.data, "secrets", "TEST-ONLY-plain.json"));
    for (const [k, v] of Object.entries(FAKE_ENV)) assert.equal(store[`omniroute.${k}`], v);
    assert.deepEqual(readJson(path.join(sb.data, "config", "local.json")).protectedPatterns, ["fabrikam", "northwind"]);
    assert.equal(readJson(path.join(sb.data, "state", "claude-auto", "policies.json")).workspaces["c:/synthetic/public-lib"].policy, "public-fallback");
    const profile = fs.readFileSync(path.join(sb.home, "pwsh-profile.ps1"), "utf8");
    assert.match(profile, /^# disabled by ignideck migration: \. "\$HOME\/\.claude\/scripts\/claude-profiles\.ps1"/m);
    assert.match(profile, /ignideck.ps1/);
    assert.deepEqual(snapshot(tools), before, "legacy files are never modified");
    for (const f of fs.readdirSync(path.join(sb.data, "logs"))) {
      const t = fs.readFileSync(path.join(sb.data, "logs", f), "utf8");
      for (const v of Object.values(FAKE_ENV)) assert.ok(!t.includes(v), `${f} contains a secret value`);
    }

    // Rollback restores the profile; re-running the migration is idempotent.
    assert.equal(ws(["rollback"], sb).code, 0);
    assert.equal(fs.readFileSync(path.join(sb.home, "pwsh-profile.ps1"), "utf8"), '. "$HOME/.claude/scripts/claude-profiles.ps1"\n');
    const again = ws(["migrate", "--from-legacy", "--yes", "--offline", "--components", "claude-auto,shell", "--shells", "pwsh", "--restart"], sb);
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(readJson(path.join(sb.data, "config", "local.json")).protectedPatterns, ["fabrikam", "northwind"]);
  } finally { sb.cleanup(); }
});
