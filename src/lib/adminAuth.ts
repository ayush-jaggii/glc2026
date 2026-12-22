import { createHmac, timingSafeEqual } from 'node:crypto'
import { getSessionSecret } from './env'

const ADMIN_TOKEN_TTL_SECONDS = 60 * 60 * 12 // 12 hours

interface AdminTokenPayload {
  role: 'admin'
  exp: number
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

function base64UrlDecode(input: string): string {
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/')
  const padLength = (4 - (normalized.length % 4)) % 4
  return Buffer.from(normalized + '='.repeat(padLength), 'base64').toString('utf8')
}

export function verifySecretTimingSafe(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')

  if (a.length !== b.length) {
    timingSafeEqual(b, b)
    return false
  }

  return timingSafeEqual(a, b)
}

function sign(encodedPayload: string, secret: string): string {
  return base64UrlEncode(createHmac('sha256', secret).update(encodedPayload).digest())
}

/**
 * Creates a signed, expiring admin token (NEVER embeds ADMIN_PASSWORD).
 */
export function createAdminToken(): string {
  const secret = getSessionSecret()
  const payload: AdminTokenPayload = {
    role: 'admin',
    exp: Math.floor(Date.now() / 1000) + ADMIN_TOKEN_TTL_SECONDS
  }
  const encodedPayload = base64UrlEncode(JSON.stringify(payload))
  const signature = sign(encodedPayload, secret)
  return `${encodedPayload}.${signature}`
}

export function verifyAdminToken(token: string | null | undefined): boolean {
  if (!token) return false

  const parts = token.trim().split('.')
  if (parts.length !== 2) return false

  const [encodedPayload, signature] = parts
  if (!encodedPayload || !signature) return false

  let secret: string
  try {
    secret = getSessionSecret()
  } catch {
    return false
  }

  const expectedSignature = sign(encodedPayload, secret)
  if (!verifySecretTimingSafe(signature, expectedSignature)) {
    return false
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as Partial<AdminTokenPayload>
    if (parsed.role !== 'admin' || typeof parsed.exp !== 'number') {
      return false
    }
    return parsed.exp > Math.floor(Date.now() / 1000)
  } catch {
    return false
  }
}

export function checkAdminAuth(request: Request): boolean {
  const authHeader = request.headers.get('authorization')
  if (!authHeader) return false
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
  if (!match) return false
  return verifyAdminToken(match[1])
}
