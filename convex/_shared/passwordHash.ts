/**
 * convex/_shared/passwordHash.ts
 *
 * How passwords are hashed. Convex Auth checks a password inside a mutation,
 * which has a 1-second limit. Its default (lucia's Scrypt, pure JavaScript)
 * measured 14.5 s on the Convex runtime on 19 Dec 2026, so every sign-up and
 * sign-in timed out. PBKDF2-SHA256 runs natively through WebCrypto: 600,000
 * iterations (OWASP's figure) measured 77 ms there.
 *
 * Stored form: `pbkdf2_sha256$<iterations>$<salt b64>$<hash b64>`. Anything
 * else is either an old Scrypt hash (`<salt hex>:<key hex>`, upgraded at the
 * next sign-in by `upgradeLegacyPassword` in `auth.ts`) or the disabled marker,
 * and `verifyPassword` refuses it, so a failed attempt is still counted.
 */

export const PBKDF2_PREFIX = "pbkdf2_sha256"
export const PBKDF2_ITERATIONS = 600_000
const MAX_ITERATIONS = 2_000_000
const SALT_BYTES = 16
const KEY_BITS = 256
/** Same normal form lucia used, so a password typed two ways hashes one way. */
export const UNICODE_FORM = "NFKC"

function toB64(bytes: Uint8Array): string {
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromB64(text: string): Uint8Array | null {
  try {
    const s = atob(text)
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password.normalize(UNICODE_FORM)),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    KEY_BITS,
  )
  return new Uint8Array(bits)
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const key = await derive(password, salt, PBKDF2_ITERATIONS)
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${toB64(salt)}$${toB64(key)}`
}

/** True only for a PBKDF2 hash this module wrote that matches. Never throws. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$")
  if (parts.length !== 4 || parts[0] !== PBKDF2_PREFIX) return false
  const iterations = Number(parts[1])
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) return false
  const salt = fromB64(parts[2])
  const expected = fromB64(parts[3])
  if (!salt || !expected || expected.length !== KEY_BITS / 8) return false
  return equalBytes(await derive(password, salt, iterations), expected)
}

/** lucia's Scrypt form: 32 hex characters of salt, a colon, 128 of key. */
export function isLegacyScryptHash(stored: string | undefined): stored is string {
  return typeof stored === "string" && /^[0-9a-f]{32}:[0-9a-f]{128}$/.test(stored)
}
