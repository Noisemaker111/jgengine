const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export type JwtClaims = { sub?: string; iss?: string; aud?: string | string[]; exp?: number; iat?: number; nbf?: number; [claim: string]: unknown };

export function decodeJwt(token: string): { header: Record<string, unknown>; claims: JwtClaims; signingInput: Uint8Array; signature: Uint8Array } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return {
      header: JSON.parse(decoder.decode(base64UrlDecode(parts[0]!))) as Record<string, unknown>,
      claims: JSON.parse(decoder.decode(base64UrlDecode(parts[1]!))) as JwtClaims,
      signingInput: encoder.encode(`${parts[0]}.${parts[1]}`),
      signature: base64UrlDecode(parts[2]!),
    };
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signHs256(claims: JwtClaims, secret: string): Promise<string> {
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = base64UrlEncode(encoder.encode(JSON.stringify(claims)));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(`${header}.${body}`)));
  return `${header}.${body}.${base64UrlEncode(signature)}`;
}

function timeValid(claims: JwtClaims, nowMs: number): boolean {
  const now = nowMs / 1000;
  if (typeof claims.exp === "number" && claims.exp <= now) return false;
  if (typeof claims.nbf === "number" && claims.nbf > now + 60) return false;
  return true;
}

export async function verifyHs256(token: string, secret: string, nowMs: number): Promise<JwtClaims | null> {
  const decoded = decodeJwt(token);
  if (!decoded || decoded.header["alg"] !== "HS256") return null;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), decoded.signature as BufferSource, decoded.signingInput as BufferSource);
  return ok && timeValid(decoded.claims, nowMs) ? decoded.claims : null;
}

/** An extra token issuer whose RS256 tokens identify callers, such as LLMville's bot keys. */
export type JwtIssuer = { issuer: string; audience?: string; keys: JsonWebKey[] };

export async function verifyRs256(token: string, issuers: readonly JwtIssuer[], nowMs: number): Promise<JwtClaims | null> {
  const decoded = decodeJwt(token);
  if (!decoded || decoded.header["alg"] !== "RS256") return null;
  const issuer = issuers.find((candidate) => candidate.issuer === decoded.claims.iss);
  if (!issuer) return null;
  if (issuer.audience !== undefined) {
    const audiences = Array.isArray(decoded.claims.aud) ? decoded.claims.aud : [decoded.claims.aud];
    if (!audiences.includes(issuer.audience)) return null;
  }
  const kid = decoded.header["kid"];
  for (const jwk of issuer.keys) {
    if (kid !== undefined && (jwk as { kid?: string }).kid !== undefined && (jwk as { kid?: string }).kid !== kid) continue;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decoded.signature as BufferSource, decoded.signingInput as BufferSource)) {
      return timeValid(decoded.claims, nowMs) ? decoded.claims : null;
    }
  }
  return null;
}

/** Workers' WebCrypto refuses more PBKDF2 iterations than this. */
const PBKDF2_ITERATIONS = 100_000;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${base64UrlEncode(salt)}$${base64UrlEncode(await pbkdf2(password, salt, PBKDF2_ITERATIONS))}`;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** Checks a stored hash; `legacy` verifies hash formats imported from elsewhere (better-auth's scrypt). */
export async function verifyPassword(password: string, stored: string, legacy?: (password: string, stored: string) => Promise<boolean>): Promise<boolean> {
  const parts = stored.split("$");
  if (parts[0] === "pbkdf2" && parts.length === 4) {
    const expected = base64UrlDecode(parts[3]!);
    return equalBytes(await pbkdf2(password, base64UrlDecode(parts[2]!), Number(parts[1])), expected);
  }
  return legacy ? legacy(password, stored) : false;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
