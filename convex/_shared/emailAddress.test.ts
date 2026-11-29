import { describe, expect, test } from 'vitest'
import { canonicalEmail, isSingleEmailAddress, signUpEmailProblem } from './emailAddress'

describe('isSingleEmailAddress', () => {
  test('one plain address', () => {
    expect(isSingleEmailAddress('kin@example.com')).toBe(true)
    expect(isSingleEmailAddress('kin.lo+tag@mail.example.co')).toBe(true)
  })
  test('a list, a display name, spaces, line breaks and non-strings are refused', () => {
    for (const bad of [
      'a@x.com, b@y.com',
      'a@x.com;b@y.com',
      'a@x.com b@y.com',
      'Kin <kin@example.com>',
      '"a@x.com" <b@y.com>',
      ' kin@example.com',
      'kin@example.com\nBcc: b@y.com',
      'kin@example',
      'kin',
      '',
      `${'a'.repeat(250)}@x.com`,
      undefined,
      42,
    ]) {
      expect(isSingleEmailAddress(bad), String(bad)).toBe(false)
    }
  })
})

describe('signUpEmailProblem', () => {
  test('a canonical address is fine', () => {
    expect(signUpEmailProblem('kin@example.com')).toBeNull()
  })
  test('a case variant is not a new account', () => {
    expect(signUpEmailProblem('Kin@Example.com')).toBe('Enter your email address in lower case')
  })
  test('a list is refused', () => {
    expect(signUpEmailProblem('a@x.com, b@y.com')).toBe('Enter one valid email address')
  })
  test('canonicalEmail trims and lowers', () => {
    expect(canonicalEmail('  Kin@Example.COM ')).toBe('kin@example.com')
  })
})
