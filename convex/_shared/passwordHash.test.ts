import { describe, expect, test } from 'vitest'
import { Scrypt } from 'lucia'
import { hashPassword, isLegacyScryptHash, PBKDF2_ITERATIONS, verifyPassword } from './passwordHash'
import { DISABLED_PASSWORD_SECRET } from './authUsers'

describe('passwordHash', () => {
  test('a hash verifies its own password and no other', async () => {
    const h = await hashPassword('correct horse 1')
    expect(h.startsWith(`pbkdf2_sha256$${PBKDF2_ITERATIONS}$`)).toBe(true)
    expect(h.split('$')).toHaveLength(4)
    expect(await verifyPassword('correct horse 1', h)).toBe(true)
    expect(await verifyPassword('correct horse 2', h)).toBe(false)
  })

  test('the same password gets a different salt each time', async () => {
    expect(await hashPassword('same-password')).not.toBe(await hashPassword('same-password'))
  })

  test('unicode forms that look the same verify the same (NFKC, as lucia did)', async () => {
    const h = await hashPassword('caf\u00e9-password')
    expect(await verifyPassword('cafe\u0301-password', h)).toBe(true)
  })

  test('an old Scrypt hash, the disabled marker and junk are refused without throwing', async () => {
    const legacy = await new Scrypt().hash('old-password-1')
    expect(await verifyPassword('old-password-1', legacy)).toBe(false)
    expect(await verifyPassword('x', DISABLED_PASSWORD_SECRET)).toBe(false)
    expect(await verifyPassword('x', '')).toBe(false)
    expect(await verifyPassword('x', 'pbkdf2_sha256$abc$!!$!!')).toBe(false)
    expect(await verifyPassword('x', 'pbkdf2_sha256$99999999$AAAA$AAAA')).toBe(false)
  })

  test('only lucia Scrypt hashes count as legacy', async () => {
    expect(isLegacyScryptHash(await new Scrypt().hash('p'))).toBe(true)
    expect(isLegacyScryptHash(await hashPassword('p'))).toBe(false)
    expect(isLegacyScryptHash(DISABLED_PASSWORD_SECRET)).toBe(false)
    expect(isLegacyScryptHash(undefined)).toBe(false)
  })
})
