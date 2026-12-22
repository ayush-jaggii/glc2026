import { NextResponse } from 'next/server'
import { buildSupabaseServerHeaders, getSupabaseServerConfig } from '@/lib/env'
import { readTrimmedString } from '@/lib/validation'
import { verifyPassword, generateSessionToken } from '@/lib/volunteerAuth'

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

  const record = rawBody as Record<string, unknown>
  const userRes = readTrimmedString(record.username, 'Username', { required: true, min: 1, max: 80 })
  if (!userRes.ok) return NextResponse.json({ error: userRes.error }, { status: 400 })

  const passRes = readTrimmedString(record.password, 'Password', { required: true, min: 1, max: 256 })
  if (!passRes.ok) return NextResponse.json({ error: passRes.error }, { status: 400 })

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Authentication service unavailable.' }, { status: 503 })
  }
  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)

  try {
    const res = await fetch(
      `${supabaseConfig.url}/rest/v1/volunteers?username=eq.${encodeURIComponent(userRes.data.toLowerCase())}&select=id,username,name,gate,password_hash,is_active,is_logged_in,current_session_token`,
      { headers: supabaseHeaders }
    )

    if (!res.ok) {
      return NextResponse.json({ error: 'Database lookup failed.' }, { status: 500 })
    }

    const volunteers = await res.json()
    if (!Array.isArray(volunteers) || volunteers.length === 0) {
      return NextResponse.json(
        { error: 'Invalid volunteer username or password.' },
        { status: 401 }
      )
    }

    const volunteer = volunteers[0]

    if (!(await verifyPassword(passRes.data, volunteer.password_hash))) {
      return NextResponse.json(
        { error: 'Invalid volunteer username or password.' },
        { status: 401 }
      )
    }

    if (!volunteer.is_active) {
      return NextResponse.json(
        { error: 'This volunteer account is deactivated. Contact an administrator.' },
        { status: 403 }
      )
    }

    if (volunteer.is_logged_in && volunteer.current_session_token) {
      return NextResponse.json(
        {
          error:
            'This volunteer ID is already active on another phone. Please log out from the previous device first, or ask an administrator to reset your session.',
          code: 'DEVICE_CONFLICT'
        },
        { status: 409 }
      )
    }

    const sessionToken = generateSessionToken()

    // Atomic conditional PATCH prevents concurrent logins from bypassing single-device lock
    const updateRes = await fetch(
      `${supabaseConfig.url}/rest/v1/volunteers?id=eq.${encodeURIComponent(volunteer.id)}&is_logged_in=eq.false`,
      {
        method: 'PATCH',
        headers: {
          ...supabaseHeaders,
          Prefer: 'return=representation'
        },
        body: JSON.stringify({
          is_logged_in: true,
          current_session_token: sessionToken,
          last_login_at: new Date().toISOString()
        })
      }
    )

    if (!updateRes.ok) {
      return NextResponse.json({ error: 'Failed to initialize session.' }, { status: 500 })
    }

    const updatedRows = await updateRes.json()
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      return NextResponse.json(
        {
          error:
            'This volunteer ID is already active on another phone. Please log out from the previous device first, or ask an administrator to reset your session.',
          code: 'DEVICE_CONFLICT'
        },
        { status: 409 }
      )
    }

    return NextResponse.json({
      success: true,
      sessionToken,
      volunteer: {
        id: volunteer.id,
        username: volunteer.username,
        name: volunteer.name,
        gate: volunteer.gate
      }
    })
  } catch (error) {
    console.error('Volunteer login error:', error)
    return NextResponse.json({ error: 'Unexpected login error.' }, { status: 500 })
  }
}
