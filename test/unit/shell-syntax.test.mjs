// The POSIX syntax validator. [mocked] tests replace the process runner to stand in for WSL Bash, Git Bash and broken
// interpreters; [real] tests use the shells that PATH resolves to on the machine running the suite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkShellSyntax, requiredShells, syntaxVerdict } from "../../src/core/shell-syntax.mjs";
import { which } from "../../src/core/proc.mjs";

const WSL = String.raw`C:\Windows\System32\bash.exe`;
const GIT_BASH = String.raw`C:\Program Files\Git\bin\bash.exe`;
const SPACED = String.raw`cli='D:\Dev Drive\My Projects\ignideck\bin\ignideck.mjs'
f() { node "$cli" "$@"; }
`;
const reply = (status, extra = {}) => ({ status, stdout: "", stderr: "", error: undefined, ...extra });
// A working interpreter: answers the probe, then answers the syntax check with `check`.
function interpreter(check = reply(0)) {
  const calls = [];
  const exec = (exe, args, opts) => { calls.push({ exe, args, input: opts.input }); return args[0] === "-s" ? reply(42) : check; };
  return { calls, exec };
}

for (const [name, exe, shell] of [["WSL Bash", WSL, "bash"], ["Git Bash", GIT_BASH, "bash"], ["Zsh", "/usr/bin/zsh", "zsh"]]) {
  test(`[mocked] ${name}: only fixed flags are arguments; the script, with Windows paths, goes through stdin`, () => {
    const { calls, exec } = interpreter();
    const r = checkShellSyntax(shell, SPACED, { exe, exec });
    assert.equal(r.state, "valid");
    assert.deepEqual(calls.map((c) => [c.exe, c.args]), [[exe, ["-s"]], [exe, ["-n"]]]);
    assert.equal(calls[1].input, SPACED, "byte for byte");
  });
}

test("[mocked] exit status is propagated; 1 and 2 are syntax errors, anything else is an execution failure", () => {
  const cases = [[1, "invalid"], [2, "invalid"], [126, "error"], [127, "error"], [4294967295, "error"], [null, "error"]];
  for (const [status, state] of cases) {
    const r = checkShellSyntax("bash", "x\n", { exe: WSL, exec: interpreter(reply(status, { stderr: "boom" })).exec });
    assert.deepEqual([r.state, r.status], [state, status]);
    assert.match(r.detail, /boom/);
    assert.equal(syntaxVerdict(r, []), "fail", `status ${status} fails even where the interpreter is optional`);
  }
  const timeout = reply(-1, { error: new Error("spawnSync ETIMEDOUT") });
  const r = checkShellSyntax("bash", "x\n", { exe: GIT_BASH, exec: interpreter(timeout).exec });
  assert.equal(r.state, "error");
  assert.match(r.detail, /ETIMEDOUT/);
});

test("[mocked] missing or unusable interpreters are unavailable, never valid", () => {
  const missing = checkShellSyntax("zsh", "x\n", { exe: null, exec: () => assert.fail("nothing to run") });
  assert.deepEqual([missing.state, missing.detail], ["unavailable", "zsh is not on PATH"]);
  const utf16 = [..."no installed distributions"].join("\0");
  const broken = {
    "WSL without a distribution": reply(1, { stdout: utf16 }),
    "stub that always succeeds": reply(0),
    "cannot be spawned": reply(-1, { error: new Error("spawnSync ENOENT") }),
  };
  for (const [name, answer] of Object.entries(broken)) {
    const calls = [];
    const r = checkShellSyntax("bash", "x\n", { exe: WSL, exec: (_, args) => { calls.push(args); return answer; } });
    assert.equal(r.state, "unavailable", name);
    assert.deepEqual(calls, [["-s"]], `${name}: the syntax result is never asked for`);
  }
  assert.match(checkShellSyntax("bash", "x\n", { exe: WSL, exec: () => broken["WSL without a distribution"] }).detail, /no installed distributions/);
});

test("CI requires bash everywhere and zsh outside Windows; only an optional unavailable shell goes unvalidated", () => {
  assert.deepEqual(requiredShells({}, "linux"), []);
  assert.deepEqual(requiredShells({ CI: "false" }, "linux"), []);
  assert.deepEqual(requiredShells({ CI: "true" }, "win32"), ["bash"]);
  for (const os of ["linux", "darwin"]) assert.deepEqual(requiredShells({ CI: "true" }, os), ["bash", "zsh"]);
  const gone = { shell: "bash", state: "unavailable" };
  assert.equal(syntaxVerdict(gone, []), "unvalidated");
  assert.equal(syntaxVerdict(gone, ["bash"]), "fail");
  assert.equal(syntaxVerdict({ shell: "bash", state: "invalid" }, []), "fail");
});

test("CRLF line endings are invalid whichever interpreter is installed, or none", () => {
  for (const exe of [WSL, GIT_BASH, null]) {
    const r = checkShellSyntax("bash", "echo a\r\n", { exe, exec: () => assert.fail("rejected before running") });
    assert.equal(r.state, "invalid");
    assert.match(r.detail, /CRLF/);
  }
});

test("[real] an executable that is missing or is not a shell is unavailable", () => {
  for (const exe of [String.raw`C:\no such dir\bash.exe`, process.execPath]) {
    assert.equal(checkShellSyntax("bash", "x\n", { exe }).state, "unavailable", exe);
  }
});

for (const shell of ["bash", "zsh"]) {
  test(`[real] ${shell}: valid and invalid syntax are told apart`, (t) => {
    // `exit 3` would change the status if -n executed the script.
    const valid = checkShellSyntax(shell, `${SPACED}exit 3\n`);
    if (syntaxVerdict(valid) === "unvalidated") return t.skip(`NOT VALIDATED: ${valid.detail}`);
    assert.deepEqual([valid.state, valid.status], ["valid", 0], `${which(shell)}: ${valid.detail}`);
    for (const bad of ["if true; then\n", "f() {\n", "echo 'unterminated\n", "fi\n"]) {
      const r = checkShellSyntax(shell, bad);
      assert.equal(r.state, "invalid", `${JSON.stringify(bad)}: ${r.state} ${r.detail}`);
      assert.ok(r.status > 0 && r.detail, "interpreter status and message are kept");
    }
  });
}
