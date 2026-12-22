import crypto from 'node:crypto'

const SCRYPT_KEY_LENGTH = 64

/**
 * Hashes new/updated volunteer passwords using per-user salted scrypt.
 * Format: scrypt$<hex-salt>$<hex-derived-key>
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password.trim(), salt, SCRYPT_KEY_LENGTH).toString('hex')
  return `scrypt$${salt}$${derived}`
}

/**
 * Verifies a password against either:
 *  - Modern per-user salted scrypt hash (`scrypt$<salt>$<hash>`)
 *  - Legacy HMAC-SHA256 hash (only if VOLUNTEER_AUTH_SALT env var is set)
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (!storedHash || typeof storedHash !== 'string') return false

    if (storedHash.startsWith('scrypt$')) {
      const parts = storedHash.split('$')
      if (parts.length !== 3) return false
      const [, salt, expectedHex] = parts
      if (!salt || !expectedHex) return false

      const derived = crypto.scryptSync(password.trim(), salt, SCRYPT_KEY_LENGTH)
      const expected = Buffer.from(expectedHex, 'hex')
      if (derived.length !== expected.length) return false
      return crypto.timingSafeEqual(derived, expected)
    }

    // Legacy fallback (requires explicit env var; no hardcoded salt fallback)
    const legacySalt = process.env.VOLUNTEER_AUTH_SALT?.trim()
    if (!legacySalt) return false

    const legacyHash = crypto
      .createHmac('sha256', legacySalt)
      .update(password.trim())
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
