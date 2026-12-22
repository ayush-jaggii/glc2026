/**
 * Server-only environment variable helpers.
 * Fails closed instead of falling back to hardcoded credentials or URLs.
 */

function requireEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

export function getSupabaseServerConfig(): { url: string; serviceRoleKey: string } {
  const url = requireEnv('NEXT_PUBLIC_SUPABASE_URL')
  const serviceRoleKey = requireEnv('SUPABASE_SERVICE_ROLE_KEY')

  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) {
    throw new Error('Invalid NEXT_PUBLIC_SUPABASE_URL format.')
  }

  return { url, serviceRoleKey }
}

/**
 * Builds PostgREST headers compatible with both Supabase's new `sb_secret_...`
 * API keys and legacy `service_role` JWT keys (retired in early 2027).
 */
export function buildSupabaseServerHeaders(
  serviceRoleKey: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceRoleKey,
    ...extra
  }
  if (!serviceRoleKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceRoleKey}`
  }
  return headers
}

export function getAdminPassword(): string {
  return requireEnv('ADMIN_PASSWORD')
}

export function getSessionSecret(): string {
  const secret = requireEnv('SESSION_SECRET')
  if (secret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters long.')
  }
  return secret
}

export function getSheetsWebhookConfig(): { url: string; secret?: string } | null {
  const url = process.env.GOOGLE_SHEETS_WEBHOOK_URL?.trim()
  if (!url) return null

  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/i.test(url)) {
    throw new Error('Invalid GOOGLE_SHEETS_WEBHOOK_URL format.')
  }

  const secret = process.env.GOOGLE_SHEETS_WEBHOOK_SECRET?.trim() || undefined
  return { url, secret }
}
