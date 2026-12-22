import { NextResponse } from 'next/server'
import { buildSupabaseServerHeaders, getSupabaseServerConfig } from '@/lib/env'
import { readTrimmedString } from '@/lib/validation'

export async function POST(request: Request) {
  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 })
  }

  // Require the active sessionToken to log out (blocks unauthenticated remote logout by username)
  const tokenRes = readTrimmedString((rawBody as Record<string, unknown>).sessionToken, 'Session token', {
    required: true,
    min: 10,
    max: 256
  })
  if (!tokenRes.ok) {
    return NextResponse.json({ error: 'A valid session token is required to log out.' }, { status: 401 })
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Service unavailable.' }, { status: 503 })
  }

  try {
    await fetch(
      `${supabaseConfig.url}/rest/v1/volunteers?current_session_token=eq.${encodeURIComponent(tokenRes.data)}`,
      {
        method: 'PATCH',
        headers: buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey),
        body: JSON.stringify({
          is_logged_in: false,
          current_session_token: null
        })
      }
    )

    return NextResponse.json({ success: true, message: 'Logged out successfully.' })
  } catch (error) {
    console.error('Logout error:', error)
    return NextResponse.json({ error: 'Unexpected error during logout.' }, { status: 500 })
  }
}
