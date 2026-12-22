import { NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import { buildSupabaseServerHeaders, getSupabaseServerConfig } from '@/lib/env'
import { hashPassword } from '@/lib/volunteerAuth'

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
  const supabaseUrl = supabaseConfig.url
  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)

  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/volunteers?select=id,created_at,username,name,gate,is_active,is_logged_in,last_login_at&order=created_at.desc`,
      { headers: supabaseHeaders }
    )

    if (!res.ok) {
      return NextResponse.json({ error: 'Failed to fetch volunteers.' }, { status: 500 })
    }

    const volunteers = await res.json()

    const scanCounts: Record<string, number> = {}
    let scanOffset = 0
    while (true) {
      const scanCountRes = await fetch(
        `${supabaseUrl}/rest/v1/students?select=marked_by,marked_by_pm&or=(status.eq.PRESENT,status_pm.eq.PRESENT)&offset=${scanOffset}&limit=1000`,
        { headers: supabaseHeaders }
      )
      if (!scanCountRes.ok) break
      const records = await scanCountRes.json()
      if (!Array.isArray(records) || records.length === 0) break
      records.forEach((r: { marked_by?: string | null; marked_by_pm?: string | null }) => {
        if (r.marked_by) scanCounts[r.marked_by] = (scanCounts[r.marked_by] || 0) + 1
        if (r.marked_by_pm) scanCounts[r.marked_by_pm] = (scanCounts[r.marked_by_pm] || 0) + 1
      })
      if (records.length < 1000) break
      scanOffset += 1000
    }

    const sanitized = (Array.isArray(volunteers) ? volunteers : []).map(
      (v: {
        id: string
        created_at: string
        username: string
        name: string
        gate?: string
        is_active: boolean
        is_logged_in: boolean
        last_login_at?: string | null
      }) => {
        const label = `${v.name} (${v.gate || 'Gate 1'})`
        return {
          id: v.id,
          created_at: v.created_at,
          username: v.username,
          name: v.name,
          gate: v.gate,
          is_active: v.is_active,
          is_logged_in: v.is_logged_in,
          last_login_at: v.last_login_at,
          scansCount: scanCounts[label] || scanCounts[v.name] || 0
        }
      }
    )

    return NextResponse.json({ success: true, volunteers: sanitized })
  } catch (error) {
    console.error('Fetch volunteers error:', error)
    return NextResponse.json({ error: 'Failed to load volunteers.' }, { status: 500 })
  }
}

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
  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey, {
    Prefer: 'return=representation'
  })

  try {
    const body = await request.json()
    const { username, password, name, gate = 'Gate 1' } = body

    if (!username || !password || !name) {
      return NextResponse.json(
        { error: 'Username, password, and volunteer name are required.' },
        { status: 400 }
      )
    }

    const cleanUsername = String(username).trim().toLowerCase()
    const passwordHash = hashPassword(String(password))

    const insertRes = await fetch(`${supabaseUrl}/rest/v1/volunteers`, {
      method: 'POST',
      headers: supabaseHeaders,
      body: JSON.stringify({
        username: cleanUsername,
        password_hash: passwordHash,
        name: String(name).trim(),
        gate: String(gate).trim(),
        is_active: true,
        is_logged_in: false,
        current_session_token: null
      })
    })

    if (!insertRes.ok) {
      const err = await insertRes.text()
      if (err.includes('duplicate key') || err.includes('unique') || err.includes('volunteers_username_key')) {
        return NextResponse.json(
          { error: 'A volunteer with this username already exists.' },
          { status: 409 }
        )
      }
      return NextResponse.json({ error: 'Failed to create volunteer in database.' }, { status: 500 })
    }

    const created = await insertRes.json()
    const row = created?.[0]
    const safeVolunteer = row
      ? {
          id: row.id,
          created_at: row.created_at,
          username: row.username,
          name: row.name,
          gate: row.gate,
          is_active: row.is_active,
          is_logged_in: row.is_logged_in
        }
      : null

    return NextResponse.json({ success: true, volunteer: safeVolunteer }, { status: 201 })
  } catch (error) {
    console.error('Create volunteer error:', error)
    return NextResponse.json({ error: 'Failed to create volunteer.' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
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
  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey, {
    Prefer: 'return=representation'
  })

  try {
    const body = await request.json()
    const { id, action, password, gate, name } = body

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ error: 'Volunteer ID is required.' }, { status: 400 })
    }

    const updatePayload: Record<string, unknown> = {}

    if (action === 'reset_session') {
      updatePayload.is_logged_in = false
      updatePayload.current_session_token = null
    } else if (action === 'toggle_active') {
      updatePayload.is_active = Boolean(body.isActive)
      updatePayload.is_logged_in = false
      updatePayload.current_session_token = null
    } else if (action === 'update_profile') {
      if (gate) updatePayload.gate = String(gate).trim()
      if (name) updatePayload.name = String(name).trim()
      if (password) updatePayload.password_hash = hashPassword(String(password))
    }

    const patchRes = await fetch(
      `${supabaseUrl}/rest/v1/volunteers?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: supabaseHeaders,
        body: JSON.stringify(updatePayload)
      }
    )

    if (!patchRes.ok) {
      return NextResponse.json({ error: 'Failed to update volunteer.' }, { status: 500 })
    }

    const updated = await patchRes.json()
    const row = updated?.[0]
    const safeVolunteer = row
      ? {
          id: row.id,
          username: row.username,
          name: row.name,
          gate: row.gate,
          is_active: row.is_active,
          is_logged_in: row.is_logged_in
        }
      : null

    return NextResponse.json({ success: true, volunteer: safeVolunteer })
  } catch (error) {
    console.error('Update volunteer error:', error)
    return NextResponse.json({ error: 'Failed to update volunteer.' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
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
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'Volunteer ID is required.' }, { status: 400 })
    }

    const delRes = await fetch(
      `${supabaseConfig.url}/rest/v1/volunteers?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        headers: buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)
      }
    )

    if (!delRes.ok) {
      return NextResponse.json({ error: 'Failed to delete volunteer.' }, { status: 500 })
    }

    return NextResponse.json({ success: true, message: 'Volunteer removed.' })
  } catch (error) {
    console.error('Delete volunteer error:', error)
    return NextResponse.json({ error: 'Failed to remove volunteer.' }, { status: 500 })
  }
}
