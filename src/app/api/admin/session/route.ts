import { NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import { buildSupabaseServerHeaders, getSupabaseServerConfig } from '@/lib/env'

// GET /api/admin/session - get active session ('AM' or 'PM')
export async function GET() {
  try {
    const supabaseConfig = getSupabaseServerConfig()
    const res = await fetch(`${supabaseConfig.url}/rest/v1/app_settings?key=eq.active_session&select=value`, {
      headers: buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)
    })

    if (!res.ok) {
      return NextResponse.json({ activeSession: 'AM' })
    }

    const data = await res.json()
    const activeSession = (Array.isArray(data) && data.length > 0 && data[0]?.value) ? data[0].value : 'AM'
    return NextResponse.json({ success: true, activeSession })
  } catch (err) {
    console.error('Failed to get active session:', err)
    return NextResponse.json({ activeSession: 'AM' })
  }
}

// POST /api/admin/session - toggle active session ('AM' or 'PM') [Admin Protected]
export async function POST(request: Request) {
  if (!checkAdminAuth(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Database service unavailable.' }, { status: 503 })
  }
  const supabaseUrl = supabaseConfig.url
  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)

  try {
    const body = await request.json()
    const session = String(body.session || '').toUpperCase().trim()
    if (session !== 'AM' && session !== 'PM') {
      return NextResponse.json({ error: 'Invalid session. Must be AM or PM.' }, { status: 400 })
    }

    const res = await fetch(`${supabaseUrl}/rest/v1/app_settings?key=eq.active_session`, {
      method: 'PATCH',
      headers: {
        ...supabaseHeaders,
        Prefer: 'return=representation'
      },
      body: JSON.stringify({
        value: session,
        updated_at: new Date().toISOString()
      })
    })

    if (!res.ok) {
      const insRes = await fetch(`${supabaseUrl}/rest/v1/app_settings`, {
        method: 'POST',
        headers: supabaseHeaders,
        body: JSON.stringify({
          key: 'active_session',
          value: session,
          updated_at: new Date().toISOString()
        })
      })

      if (!insRes.ok) {
        return NextResponse.json({ error: 'Failed to update active session.' }, { status: 500 })
      }
    }

    return NextResponse.json({
      success: true,
      activeSession: session,
      message: `Active session switched to ${session === 'AM' ? 'Morning (AM)' : 'After Lunch / Afternoon (PM)'}.`
    })
  } catch (err) {
    console.error('Failed to set active session:', err)
    return NextResponse.json({ error: 'Server error updating session.' }, { status: 500 })
  }
}
