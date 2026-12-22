import crypto from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions
) => Promise<Buffer>

const SCRYPT_KEY_LENGTH = 64
const SCRYPT_OPTIONS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 }

/**
 * Hashes new/updated volunteer passwords using per-user salted async scrypt.
 * Format: scrypt$<hex-salt>$<hex-derived-key>
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, SCRYPT_OPTIONS)
  return `scrypt$${salt}$${derived.toString('hex')}`
}

/**
 * Verifies a password against either:
 *  - Modern per-user salted scrypt hash (`scrypt$<salt>$<hash>`)
 *  - Legacy HMAC-SHA256 hash (only if VOLUNTEER_AUTH_SALT env var is set)
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  try {
    if (!storedHash || typeof storedHash !== 'string') return false

    if (storedHash.startsWith('scrypt$')) {
      const parts = storedHash.split('$')
      if (parts.length !== 3) return false
      const [, salt, expectedHex] = parts
      if (!salt || !expectedHex) return false

      const derived = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, SCRYPT_OPTIONS)
      const expected = Buffer.from(expectedHex, 'hex')
      if (derived.length !== expected.length) return false
      return crypto.timingSafeEqual(derived, expected)
    }

    // Legacy fallback (requires explicit env var; no hardcoded salt fallback)
    const legacySalt = process.env.VOLUNTEER_AUTH_SALT?.trim()
    if (!legacySalt) return false

    const legacyHash = crypto
      .createHmac('sha256', legacySalt)
      .update(password)
      .digest('hex')

    const a = Buffer.from(legacyHash, 'utf8')
    const b = Buffer.from(storedHash, 'utf8')
    if (a.length !== b.length) return false
    return crypto.timingSafeEqual(a, b)
  } catch {
    return false
  }
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}
