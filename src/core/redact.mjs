// Secret redaction shared by logs, reports, checkpoints and hooks. Patterns match the validated claude-auto
// implementation plus the provider key formats this workstation handles. Redaction is defensive: it is applied
// to every string that leaves the process, never relied on as the only protection.
const patterns = [
  // Bearer first: the generic key/value rule below would otherwise consume the word "Bearer" and keep the token.
  [/(bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[redacted]"],
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*/gi, "$1[redacted]"],
  [/\b(sk-[A-Za-z0-9_-]{8})[A-Za-z0-9_-]+/g, "$1[redacted]"],
  [/\b(gh[pousr]_)[A-Za-z0-9]{10,}/g, "$1[redacted]"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "AIza[redacted]"],
  [/\bAKIA[0-9A-Z]{12,}/g, "AKIA[redacted]"],
  [/\bgsk_[A-Za-z0-9]{12,}/g, "gsk_[redacted]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, "xox-[redacted]"],
  // key=value / key: value always; "key value" only when the value looks like a credential (long, mixed), so
  // ordinary prose such as "secret storage" survives.
  [/\b(password|passwd|secret|token|api[_-]?key|authorization)(\s*[:=]\s*)("?)[^\s"']+/gi, "$1$2$3[redacted]"],
  [/\b(password|passwd|secret|token|api[_-]?key|authorization)(\s+)("?)(?=[^\s"']*\d)(?=[^\s"']*[A-Za-z])[^\s"']{12,}/gi, "$1$2$3[redacted]"],
];

const known = new Set();

// Register exact secret values seen at runtime so they are removed even if they match no pattern.
export function registerSecret(value) {
  if (typeof value === "string" && value.length >= 6) known.add(value);
}

export function redact(input, max = Infinity) {
  let t = String(input ?? "");
  for (const v of known) t = t.split(v).join("[redacted]");
  for (const [re, rep] of patterns) t = t.replace(re, rep);
  return t.length > max ? t.slice(0, max) + "..." : t;
}

const sensitiveKey = /key$|secret|token$|password|apikey|hash|credential|cookie/i;

export function redactObject(obj) {
  return JSON.parse(
    JSON.stringify(obj, (k, v) => (typeof v === "string" ? (k && sensitiveKey.test(k) ? "[redacted]" : redact(v)) : v)),
  );
}
