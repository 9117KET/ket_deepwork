"use node"
/**
 * convex/passwordLegacy.ts
 *
 * Checks a password against an old lucia Scrypt hash with Node's native scrypt
 * (about 80 ms), which the 1-second auth mutation cannot do in pure JavaScript.
 * Internal: only `auth.ts` calls it, from the sign-in action, and a match is
 * followed at once by re-hashing the password with PBKDF2.
 */
import { scrypt, timingSafeEqual } from "node:crypto"
import { v } from "convex/values"
import { internalAction } from "./_generated/server"
import { isLegacyScryptHash, UNICODE_FORM } from "./_shared/passwordHash"

// lucia 3 Scrypt: N=16384, r=16, p=1, 64-byte key, the salt's hex text as bytes.
const N = 16384
const R = 16
const P = 1
const KEY_LEN = 64

export const verifyLegacyScrypt = internalAction({
  args: { password: v.string(), hash: v.string() },
  returns: v.boolean(),
  handler: async (_ctx, { password, hash }) => {
    if (!isLegacyScryptHash(hash)) return false
    const [salt, keyHex] = hash.split(":")
    const derived = await new Promise<Buffer>((resolve, reject) =>
      scrypt(
        password.normalize(UNICODE_FORM),
        Buffer.from(salt, "utf8"),
        KEY_LEN,
        { N, r: R, p: P, maxmem: 256 * N * R },
        (err, key) => (err ? reject(err) : resolve(key)),
      ),
    )
    return timingSafeEqual(derived, Buffer.from(keyHex, "hex"))
  },
})
