import { NextResponse } from 'next/server'
import { buildSupabaseServerHeaders, getSupabaseServerConfig } from '@/lib/env'
import { validateScanToken } from '@/lib/validation'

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

  const body = rawBody as Record<string, unknown>
  const rawToken = body.token
  const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken.trim() : ''
  const sessionParam = typeof body.session === 'string' ? body.session.toUpperCase().trim() : ''

  if (!rawToken || typeof rawToken !== 'string') {
    return NextResponse.json({ error: 'Verification token / QR code is required.' }, { status: 400 })
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Attendance service temporarily unavailable.' }, { status: 503 })
  }
  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)

  try {
    let effectiveVolunteerName = 'Volunteer'
    let isAuthenticated = false

    // 1. Authenticate exclusively via active individual Volunteer session token
    if (sessionToken) {
      const vRes = await fetch(
        `${supabaseConfig.url}/rest/v1/volunteers?current_session_token=eq.${encodeURIComponent(sessionToken)}&select=id,name,gate,is_active`,
        { headers: supabaseHeaders }
      )
      if (vRes.ok) {
        const vData = await vRes.json()
        if (Array.isArray(vData) && vData.length > 0 && vData[0].is_active) {
          isAuthenticated = true
          effectiveVolunteerName = `${vData[0].name} (${vData[0].gate || 'Gate 1'})`
        }
      }
    }

    // 2. Reject unauthorized requests without leaking student PII
    if (!isAuthenticated) {
      try {
        const userAgent = request.headers.get('user-agent') || ''
        const ipAddress =
          request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
          request.headers.get('x-real-ip') ||
          ''

        await fetch(`${supabaseConfig.url}/rest/v1/scan_attempts`, {
          method: 'POST',
          headers: supabaseHeaders,
          body: JSON.stringify({
            token: rawToken === 'PING_CHECK' ? 'PING_CHECK' : rawToken.slice(0, 128),
            student_roll: null,
            student_name: null,
            user_agent: userAgent.slice(0, 500),
            ip_address: ipAddress.slice(0, 64),
            attempt_type: 'SELF_SCAN_BLOCKED'
          })
        })
      } catch {
        // Non-blocking audit log failure
      }

      return NextResponse.json(
        {
          success: false,
          code: 'UNAUTHORIZED_SELF_SCAN',
          error: 'Unauthorized: Please sign in with an active volunteer account to record attendance.'
        },
        { status: 401 }
      )
    }

    if (rawToken === 'PING_CHECK') {
      return NextResponse.json({ success: true, message: 'Authorized.' })
    }

    const tokenRes = validateScanToken(rawToken)
    if (!tokenRes.ok) {
      return NextResponse.json({ error: tokenRes.error }, { status: 400 })
    }

    const validSession = sessionParam === 'AM' || sessionParam === 'PM' ? sessionParam : null

    const rpcRes = await fetch(`${supabaseConfig.url}/rest/v1/rpc/mark_student_attendance`, {
      method: 'POST',
      headers: supabaseHeaders,
      body: JSON.stringify({
        p_qr_token: tokenRes.data,
        p_volunteer_name: effectiveVolunteerName,
        p_session: validSession
      }),
      signal: AbortSignal.timeout(8000)
    })

    if (!rpcRes.ok) {
      console.error('Attendance RPC failed with status:', rpcRes.status)
      return NextResponse.json(
        { error: 'Unable to record attendance right now. Please try again.' },
        { status: 502 }
      )
    }

    const result: unknown = await rpcRes.json()
    return NextResponse.json(result, { status: 200 })
  } catch {
    console.error('Unexpected scan error')
    return NextResponse.json({ error: 'Unexpected server error while scanning.' }, { status: 500 })
  }
}
