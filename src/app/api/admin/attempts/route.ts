import { NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import { buildSupabaseServerHeaders, getSupabaseServerConfig } from '@/lib/env'

export async function GET(request: Request) {
  if (!checkAdminAuth(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Database service unavailable.' }, { status: 503 })
  }

  try {
    const res = await fetch(
      `${supabaseConfig.url}/rest/v1/scan_attempts?select=id,created_at,token,student_roll,student_name,user_agent,ip_address,attempt_type&order=created_at.desc&limit=250`,
      {
        headers: buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)
      }
    )

    if (!res.ok) {
      return NextResponse.json({ error: 'Failed to fetch scan attempts.' }, { status: 500 })
    }

    const attempts = await res.json()
    return NextResponse.json({
      success: true,
      attempts: Array.isArray(attempts) ? attempts : []
    })
  } catch (error) {
    console.error('Scan attempts fetch error:', error)
    return NextResponse.json({ error: 'Server error loading attempts.' }, { status: 500 })
  }
}
