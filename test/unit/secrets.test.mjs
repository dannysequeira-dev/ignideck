import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, useSandbox, repo } from "../helpers.mjs";
import { parseEnv, readSecretsFile, importSecrets, openStore, selectBackend } from "../../src/secrets/index.mjs";
import { vault, testPlain } from "../../src/secrets/backends.mjs";
import { loadConfig } from "../../src/core/config.mjs";
import { clean } from "../../src/core/log.mjs";

const cfg = loadConfig();

test("env parser: comments, export, quotes, inline comments; no interpolation", () => {
  const v = parseEnv('# c\nexport A=1\nB="two words"\nC=\'$HOME\'\nD=x # note\n\nbad line\n');
  assert.deepEqual(v, { A: "1", B: "two words", C: "$HOME", D: "x" });
});

test("secrets file inside the repository is refused", () => {
  const f = path.join(repo, "tmp-secrets-test.env");
  fs.writeFileSync(f, "GEMINI_API_KEY=x\n");
  try { assert.throws(() => readSecretsFile(f), /outside the repository/); } finally { fs.rmSync(f); }
});

test("import stores recognised keys, skips placeholders, ignores unknown names, never returns values", () => {
  const sb = sandbox("sec"); const restore = useSandbox(sb);
  try {
    const store = openStore(cfg);
    const r = importSecrets(store, cfg, { GEMINI_API_KEY: "AIzaSyREALLOOKINGVALUE000000000000000000", GROQ_API_KEY: "your-groq-key", OPENROUTER_API_KEY: "", MISTRAL_API_KEY: "m-123456789", OTHER: "x", OMNIROUTE_INITIAL_PASSWORD: "pw-1234567890" });
    assert.deepEqual(r.imported, ["GEMINI_API_KEY", "MISTRAL_API_KEY", "OMNIROUTE_INITIAL_PASSWORD"]);
    assert.deepEqual(r.skipped.sort(), ["GROQ_API_KEY", "OPENROUTER_API_KEY"]);
    assert.deepEqual(r.ignored, ["OTHER"]);
    assert.equal(store.get("GEMINI_API_KEY"), "AIzaSyREALLOOKINGVALUE000000000000000000");
    assert.equal(store.get("omniroute.INITIAL_PASSWORD"), "pw-1234567890");
    assert.ok(!JSON.stringify(r).includes("AIzaSy"));
    // Once read, the value is registered for redaction everywhere.
    assert.ok(!clean("leak? pw-1234567890").includes("pw-1234567890"));
  } finally { restore(); sb.cleanup(); }
});

test("vault backend: AES-GCM round trip, wrong passphrase fails, file holds no plaintext", () => {
  const sb = sandbox("vault"); const restore = useSandbox(sb);
  const old = process.env.IGNIDECK_VAULT_PASSPHRASE;
  try {
    process.env.IGNIDECK_VAULT_PASSPHRASE = "correct horse battery staple";
    vault.set("GEMINI_API_KEY", "secret-value-123");
    assert.equal(vault.get("GEMINI_API_KEY"), "secret-value-123");
    assert.ok(!fs.readFileSync(path.join(sb.data, "secrets", "vault.json"), "utf8").includes("secret-value-123"));
    process.env.IGNIDECK_VAULT_PASSPHRASE = "wrong passphrase entirely";
    assert.throws(() => vault.get("GEMINI_API_KEY"));
  } finally { if (old === undefined) delete process.env.IGNIDECK_VAULT_PASSPHRASE; else process.env.IGNIDECK_VAULT_PASSPHRASE = old; restore(); sb.cleanup(); }
});

test("backend selection fails safe with setup instructions; the test store is unusable outside tests", () => {
  const sb = sandbox("sel"); const restore = useSandbox(sb);
  try {
    assert.throws(() => selectBackend(cfg, "vault"), (e) => e.code === "NO_SECRET_BACKEND" && /IGNIDECK_VAULT_PASSPHRASE/.test(e.message));
    const other = process.platform === "darwin" ? "dpapi" : "keychain";
    assert.throws(() => selectBackend(cfg, other), (e) => e.code === "NO_SECRET_BACKEND");
    process.env.NODE_ENV = "production";
    assert.equal(testPlain.available().ok, false);
  } finally { restore(); sb.cleanup(); }
});

test("the native backend of this platform works when available (DPAPI on Windows)", { skip: process.platform !== "win32" }, async () => {
  const sb = sandbox("dpapi"); const restore = useSandbox(sb);
  try {
    const store = openStore(cfg, "dpapi");
    store.set("TEST_SECRET", "dpapi-roundtrip-Ω-value");
    assert.equal(store.get("TEST_SECRET"), "dpapi-roundtrip-Ω-value");
    const blob = fs.readFileSync(path.join(sb.data, "secrets", "TEST_SECRET.clixml"), "utf8");
    assert.ok(!blob.includes("dpapi-roundtrip"));
    store.delete("TEST_SECRET");
    assert.equal(store.get("TEST_SECRET"), null);
  } finally { restore(); sb.cleanup(); }
});
