// Secret storage backends. Contract: values travel only through stdin/stdout pipes of trusted system tools,
// never through process arguments, logs or diagnostic output.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { run, which } from "../core/proc.mjs";
import { ensureDir, readJson, writeJson, secureFile } from "../core/fsx.mjs";
import { paths, envVar, APP_NAME, LEGACY_APP_NAME } from "../core/platform.mjs";

const SERVICE = APP_NAME;
// Items stored before the rename keep the old service name: they are still read, and delete removes both.
const SERVICES = [APP_NAME, LEGACY_APP_NAME];
// Process runner, replaceable so the OS-store backends can be tested on any platform.
export const io = { run };
const safeName = (n) => {
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(n)) throw new Error(`Invalid secret name '${n}'.`);
  return n;
};

// Non-secret index of stored names (some backends cannot enumerate).
const indexFile = () => path.join(paths.secrets, "index.json");
const index = {
  list: () => readJson(indexFile(), { names: [] }).names,
  add(n) { const s = new Set(index.list()); s.add(n); writeJson(indexFile(), { names: [...s].sort() }); },
  remove(n) { writeJson(indexFile(), { names: index.list().filter((x) => x !== n) }); },
};

// ---- Windows: DPAPI (CurrentUser) through PowerShell SecureString / Export-Clixml. Same format as the
// validated installation, so legacy *.clixml credentials can be adopted by copying the file.
function psExe() { return which("pwsh") ? "pwsh" : which("powershell") ? "powershell" : null; }
export const dpapi = {
  name: "dpapi",
  file: (n) => path.join(paths.secrets, `${safeName(n)}.clixml`),
  available() {
    if (process.platform !== "win32") return { ok: false, reason: "DPAPI exists only on Windows." };
    if (!psExe()) return { ok: false, reason: "PowerShell is required for DPAPI storage.", setup: "Install PowerShell 7: winget install Microsoft.PowerShell" };
    return { ok: true };
  },
  set(n, v) {
    ensureDir(paths.secrets, { secure: true });
    const f = dpapi.file(n);
    const r = run(psExe(), ["-NoProfile", "-NonInteractive", "-Command",
      "$v=[Console]::In.ReadToEnd(); ConvertTo-SecureString -AsPlainText -Force $v | Export-Clixml -LiteralPath $env:WS_SECRET_FILE -Force"],
      { input: v, env: { WS_SECRET_FILE: f } });
    if (r.status !== 0) throw new Error(`DPAPI store failed for ${n}.`);
    secureFile(f);
    index.add(n);
  },
  get(n) {
    const f = dpapi.file(n);
    if (!fs.existsSync(f)) return null;
    const r = run(psExe(), ["-NoProfile", "-NonInteractive", "-Command",
      "[Console]::Out.Write([Net.NetworkCredential]::new('', (Import-Clixml -LiteralPath $env:WS_SECRET_FILE)).Password)"],
      { env: { WS_SECRET_FILE: f } });
    if (r.status !== 0) throw new Error(`DPAPI read failed for ${n} (was it created by another Windows user?).`);
    return r.stdout;
  },
  delete(n) { fs.rmSync(dpapi.file(n), { force: true }); index.remove(n); },
  list: () => index.list(),
};

// ---- macOS: login Keychain via `security -i` (commands read from stdin; password passed hex-encoded with -X).
export const keychain = {
  name: "keychain",
  available() {
    if (process.platform !== "darwin") return { ok: false, reason: "Keychain exists only on macOS." };
    if (!which("security")) return { ok: false, reason: "/usr/bin/security not found." };
    return { ok: true };
  },
  set(n, v) {
    safeName(n);
    const hex = Buffer.from(v, "utf8").toString("hex");
    const r = io.run("security", ["-i"], { input: `add-generic-password -U -a ${n} -s ${SERVICE} -l ${SERVICE}:${n} -X ${hex}\n` });
    if (r.status !== 0 || /error/i.test(r.stderr)) throw new Error(`Keychain store failed for ${n}. Unlock the login keychain and retry.`);
    ensureDir(paths.secrets, { secure: true });
    index.add(n);
  },
  get(n) {
    for (const s of SERVICES) {
      const r = io.run("security", ["find-generic-password", "-a", safeName(n), "-s", s, "-w"]);
      if (r.status === 44) continue;
      if (r.status !== 0) throw new Error(`Keychain read failed for ${n}.`);
      return r.stdout.replace(/\n$/, "");
    }
    return null;
  },
  delete(n) { for (const s of SERVICES) io.run("security", ["delete-generic-password", "-a", safeName(n), "-s", s]); index.remove(n); },
  list: () => index.list(),
};

// ---- Linux: Secret Service (GNOME Keyring, KWallet, KeePassXC) through libsecret's secret-tool (stdin).
export const secretService = {
  name: "secret-service",
  available() {
    if (process.platform !== "linux") return { ok: false, reason: "Secret Service is used on Linux only." };
    const setup = "Install libsecret tools and a keyring: Debian/Ubuntu `sudo apt install libsecret-tools gnome-keyring`; Arch `sudo pacman -S libsecret gnome-keyring`. Headless: use --secret-backend vault.";
    if (!which("secret-tool")) return { ok: false, reason: "secret-tool not found.", setup };
    if (!process.env.DBUS_SESSION_BUS_ADDRESS) return { ok: false, reason: "No D-Bus session (headless shell?).", setup };
    const probe = `probe-${crypto.randomBytes(4).toString("hex")}`;
    const s = run("secret-tool", ["store", `--label=${SERVICE} probe`, "service", SERVICE, "name", probe], { input: "x", timeout: 15000 });
    run("secret-tool", ["clear", "service", SERVICE, "name", probe], { timeout: 15000 });
    return s.status === 0 ? { ok: true } : { ok: false, reason: "The Secret Service did not accept a test item (locked or missing keyring).", setup };
  },
  set(n, v) {
    const r = io.run("secret-tool", ["store", `--label=${SERVICE}:${safeName(n)}`, "service", SERVICE, "name", n], { input: v });
    if (r.status !== 0) throw new Error(`Secret Service store failed for ${n}.`);
    ensureDir(paths.secrets, { secure: true });
    index.add(n);
  },
  get(n) {
    for (const s of SERVICES) {
      const r = io.run("secret-tool", ["lookup", "service", s, "name", safeName(n)]);
      if (r.status === 0 && r.stdout !== "") return r.stdout;
    }
    return null;
  },
  delete(n) { for (const s of SERVICES) io.run("secret-tool", ["clear", "service", s, "name", safeName(n)]); index.remove(n); },
  list: () => index.list(),
};

// ---- Encrypted local vault (explicit opt-in for headless Linux or when no OS store exists). AES-256-GCM with a
// scrypt-derived key; the passphrase comes from IGNIDECK_VAULT_PASSPHRASE (the caller's choice) only.
const vaultFile = () => path.join(paths.secrets, "vault.json");
function vaultKey(salt) {
  const p = envVar("VAULT_PASSPHRASE");
  if (!p || p.length < 12) throw new Error("Vault backend needs IGNIDECK_VAULT_PASSPHRASE (12+ characters).");
  return crypto.scryptSync(p, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}
function vaultLoad() { return readJson(vaultFile(), { v: 1, salt: crypto.randomBytes(16).toString("base64"), items: {} }); }
function vaultSave(vlt) { ensureDir(paths.secrets, { secure: true }); writeJson(vaultFile(), vlt, { mode: 0o600 }); secureFile(vaultFile()); }
export const vault = {
  name: "vault",
  available() {
    if (!envVar("VAULT_PASSPHRASE")) return { ok: false, reason: "IGNIDECK_VAULT_PASSPHRASE is not set.", setup: "Export IGNIDECK_VAULT_PASSPHRASE (12+ characters) in the installing shell only." };
    return { ok: true };
  },
  set(n, v) {
    const vlt = vaultLoad();
    const key = vaultKey(Buffer.from(vlt.salt, "base64"));
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(Buffer.from(safeName(n)));
    const data = Buffer.concat([c.update(v, "utf8"), c.final()]);
    vlt.items[n] = { iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
    vaultSave(vlt);
    index.add(n);
  },
  get(n) {
    const vlt = vaultLoad();
    const it = vlt.items[safeName(n)];
    if (!it) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", vaultKey(Buffer.from(vlt.salt, "base64")), Buffer.from(it.iv, "base64"));
    d.setAAD(Buffer.from(n));
    d.setAuthTag(Buffer.from(it.tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(it.data, "base64")), d.final()]).toString("utf8");
  },
  delete(n) { const vlt = vaultLoad(); delete vlt.items[n]; vaultSave(vlt); index.remove(n); },
  list: () => index.list(),
};

// ---- Test-only plaintext store: refused unless both test guards are set. Never selectable by configuration.
export const testPlain = {
  name: "test-plain",
  file: () => path.join(paths.secrets, "TEST-ONLY-plain.json"),
  available() {
    return envVar("ALLOW_INSECURE_TEST_BACKEND") === "1" && process.env.NODE_ENV === "test"
      ? { ok: true } : { ok: false, reason: "test backend disabled" };
  },
  set(n, v) { const s = readJson(testPlain.file(), {}); s[safeName(n)] = v; ensureDir(paths.secrets); writeJson(testPlain.file(), s, { mode: 0o600 }); index.add(n); },
  get: (n) => readJson(testPlain.file(), {})[n] ?? null,
  delete(n) { const s = readJson(testPlain.file(), {}); delete s[n]; writeJson(testPlain.file(), s); index.remove(n); },
  list: () => index.list(),
};

export const backends = { dpapi, keychain, "secret-service": secretService, vault, "test-plain": testPlain };
