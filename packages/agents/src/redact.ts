const PATTERNS: Array<[RegExp, string | ((match: string) => string)]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED_PRIVATE_KEY]"],
  [/\bcapy_[A-Za-z0-9_-]{16,}/g, "[REDACTED_KEY]"],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "[REDACTED_KEY]"],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, "[REDACTED_KEY]"],
  [/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED_GH_TOKEN]"],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, "[REDACTED_KEY]"],
  [/\bnpm_[A-Za-z0-9]{30,}/g, "[REDACTED_KEY]"],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, "[REDACTED_AWS]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[REDACTED_SLACK]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "[REDACTED_JWT]"],
  [/\b(bearer|basic|token)(\s+)[A-Za-z0-9._~+/=-]{16,}/gi, "$1$2[REDACTED]"],
  [
    /((?:api[_-]?key|apikey|secret|token|password|passwd|pwd|auth|credential|private[_-]?key|client[_-]?secret)[A-Za-z0-9_]*["']?\s*[:=]\s*["']?)[^\s"',;&]{8,}/gi,
    "$1[REDACTED]",
  ],
  [/(https?:\/\/[^/\s:@]+:)[^@\s/]{6,}@/g, "$1[REDACTED]@"],
  [
    /\b[A-Za-z0-9_-]{40,}\b/g,
    (match) => (/^[0-9a-f]{40,64}$/.test(match) || (match.match(/-/g)?.length ?? 0) > 3 ? match : "[REDACTED_LONG]"),
  ],
];

export function redactText(text: string, secrets: Iterable<string> = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 6) out = out.split(secret).join("[REDACTED]");
  }
  for (const [pattern, replacement] of PATTERNS) {
    out = typeof replacement === "string" ? out.replace(pattern, replacement) : out.replace(pattern, replacement);
  }
  return out;
}

export function redactDeep<T>(value: T, secrets: Iterable<string> = []): T {
  const list = [...secrets];
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return redactText(node, list);
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node === "object" && node !== null) {
      return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, walk(child)]));
    }
    return node;
  };
  return walk(value) as T;
}

const SECRET_ENV_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION|PRIVATE)/i;

export function secretEnvValues(env: Record<string, string | undefined>): string[] {
  return Object.entries(env)
    .filter(([name, value]) => SECRET_ENV_NAME.test(name) && value !== undefined && value.length >= 8)
    .map(([, value]) => value as string);
}
