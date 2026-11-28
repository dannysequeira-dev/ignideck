import { test } from "node:test";
import assert from "node:assert/strict";
import { merge, unmerge } from "../../src/core/merge.mjs";
import { redact, redactObject, registerSecret } from "../../src/core/redact.mjs";

test("merge adds missing keys, keeps user values, reports conflicts", () => {
  const user = { theme: "light", permissions: { allow: ["Bash(ls)"] }, enabledPlugins: { "x@y": true }, env: { MINE: "1" } };
  const tpl = { theme: "dark", env: { PONYTAIL_MAP: "0" }, enabledPlugins: { "ponytail@ponytail": false } };
  const m = merge(user, tpl);
  assert.equal(m.result.theme, "light");
  assert.deepEqual(m.conflicts, ["/theme"]);
  assert.equal(m.result.env.MINE, "1");
  assert.equal(m.result.env.PONYTAIL_MAP, "0");
  assert.equal(m.result.enabledPlugins["x@y"], true);
  assert.deepEqual(m.result.permissions, user.permissions);
  assert.deepEqual(merge(m.result, tpl, { managed: m.managed }).added, [], "idempotent");
});

test("merge updates values it owns; force replaces user values", () => {
  const m1 = merge({}, { a: 1 });
  assert.deepEqual(merge(m1.result, { a: 2 }, { managed: m1.managed }).result, { a: 2 });
  assert.deepEqual(merge({ a: 5 }, { a: 2 }, { force: true }).result, { a: 2 });
});

test("unmerge removes only unchanged managed keys and prunes empty objects", () => {
  const m = merge({ keep: true }, { env: { A: "1", B: "2" }, theme: "dark" });
  const edited = structuredClone(m.result);
  edited.env.B = "user changed";
  const u = unmerge(edited, m.managed);
  assert.deepEqual(u.result, { keep: true, env: { B: "user changed" } });
  assert.deepEqual(u.kept, ["/env/B"]);
  const u2 = unmerge(m.result, m.managed);
  assert.deepEqual(u2.result, { keep: true });
});

test("redaction covers provider keys, tokens and private keys", () => {
  const s = [
    "AIzaSyA1234567890abcdefghijklmnopqrstu", "sk-or-v1-0123456789abcdef0123456789", "gsk_abcdefghijklmnopqrstuvwx",
    "ghp_abcdefghijklmnopqrstuvwxyz0123", "Authorization: Bearer eyJhbGciOi.payload.sig", "password=hunter2",
    "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END", "AKIAABCDEFGHIJKLMNOP",
  ];
  for (const x of s) assert.ok(!/hunter2|1234567890abcdef|abcdefghijklmnopqrstuvwx|eyJhbGciOi|AAAA|ABCDEFGHIJKLMNOP/.test(redact(x)), x);
  assert.equal(redact("Initialise platform secret storage"), "Initialise platform secret storage");
  registerSecret("plainvalue-without-pattern");
  assert.equal(redact("x plainvalue-without-pattern y"), "x [redacted] y");
  assert.deepEqual(redactObject({ apiKey: "abc", nested: { token: "t", text: "ok" } }), { apiKey: "[redacted]", nested: { token: "[redacted]", text: "ok" } });
});
