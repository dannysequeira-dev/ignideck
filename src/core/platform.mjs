// Platform detection and platform-aware paths. Every path is derived from the native home directory or an
// explicit override, so tests (and unusual setups) can relocate everything with environment variables:
//   IGNIDECK_HOME      data root (state, secrets, generated files, backups)
//   CLAUDE_CONFIG_DIR  Claude Code user directory (default ~/.claude)
// Every IGNIDECK_* variable also accepts its pre-rename WORKSTATION_* name (see envVar).
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

export const isWindows = process.platform === "win32";

export const APP_NAME = "ignideck";
export const LEGACY_APP_NAME = "claude-workstation";

// IGNIDECK_<name>, falling back to the legacy WORKSTATION_<name>. The new name wins when both are set.
export function envVar(name) {
  return process.env[`IGNIDECK_${name}`] || process.env[`WORKSTATION_${name}`] || undefined;
}

export function home() {
  return envVar("TEST_HOME") || os.homedir();
}

export function detect() {
  const shellEnv = process.env.SHELL || "";
  let shell = "unknown";
  if (process.env.PSModulePath && (isWindows || process.env.POWERSHELL_DISTRIBUTION_CHANNEL)) shell = "pwsh";
  if (/zsh$/.test(shellEnv)) shell = "zsh";
  else if (/bash$/.test(shellEnv)) shell = "bash";
  else if (isWindows) shell = "pwsh";
  return {
    os: process.platform,
    arch: process.arch,
    release: os.release(),
    shell,
    node: process.versions.node,
    distro: process.platform === "linux" ? linuxDistro() : undefined,
  };
}

export function linuxDistro() {
  try {
    const t = fs.readFileSync("/etc/os-release", "utf8");
    const get = (k) => (new RegExp(`^${k}="?([^"\\n]*)"?`, "m").exec(t) || [])[1] || "";
    const like = `${get("ID")} ${get("ID_LIKE")}`;
    const family = /arch/.test(like) ? "arch" : /debian|ubuntu/.test(like) ? "debian" : /fedora|rhel/.test(like) ? "fedora" : "other";
    return { id: get("ID"), family };
  } catch {
    return { id: "unknown", family: "other" };
  }
}

export function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(home(), ".claude");
}

function dataBase() {
  const h = home();
  if (isWindows) return process.env.LOCALAPPDATA || path.join(h, "AppData", "Local");
  if (process.platform === "darwin") return path.join(h, "Library", "Application Support");
  return process.env.XDG_DATA_HOME || path.join(h, ".local", "share");
}

// A data directory created before the rename is adopted in place, never moved: backup manifests, ownership records,
// run checkpoints, generated profiles and shell files all hold absolute paths into it.
export function dataDirInfo() {
  const override = envVar("HOME");
  if (override) return { dir: override, legacy: false };
  const current = path.join(dataBase(), APP_NAME);
  const old = path.join(dataBase(), LEGACY_APP_NAME);
  if (!fs.existsSync(current) && fs.existsSync(old)) return { dir: old, legacy: true };
  return { dir: current, legacy: false, ignored: fs.existsSync(old) ? old : undefined };
}

export const dataDir = () => dataDirInfo().dir;

export const paths = {
  get data() { return dataDir(); },
  get claude() { return claudeDir(); },
  get state() { return path.join(dataDir(), "state"); },
  get installState() { return path.join(dataDir(), "state", "install-state.json"); },
  get backups() { return path.join(dataDir(), "backups"); },
  get secrets() { return path.join(dataDir(), "secrets"); },
  get locks() { return path.join(dataDir(), "locks"); },
  get logs() { return path.join(dataDir(), "logs"); },
  get shell() { return path.join(dataDir(), "shell"); },
  get tools() { return path.join(dataDir(), "tools"); },
  get omniroute() { return path.join(dataDir(), "omniroute"); },
  get claudeAuto() { return path.join(dataDir(), "state", "claude-auto"); },
  get workspaces() { return path.join(dataDir(), "claude-auto-ws"); },
  get localConfig() { return path.join(dataDir(), "config", "local.json"); },
};

// Replace the home directory with "~" in anything shown to the user or written to a report.
export function tildify(p) {
  const h = home();
  const s = String(p ?? "");
  if (!h) return s;
  const norm = (x) => (isWindows ? x.toLowerCase().replace(/\\/g, "/") : x);
  return norm(s).startsWith(norm(h)) ? "~" + s.slice(h.length).replace(/\\/g, "/") : s;
}

export function toPosix(p) {
  return String(p).replace(/\\/g, "/");
}
