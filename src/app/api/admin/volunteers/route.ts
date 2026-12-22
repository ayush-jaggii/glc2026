import { NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import { buildSupabaseServerHeaders, getSupabaseServerConfig } from '@/lib/env'
import { readTrimmedString } from '@/lib/validation'
import { hashPassword } from '@/lib/volunteerAuth'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/
const ALLOWED_ACTIONS = new Set(['reset_session', 'toggle_active', 'update_profile'])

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
  const userRes = readTrimmedString(body.username, 'Username', { required: true, min: 3, max: 40 })
  if (!userRes.ok) return NextResponse.json({ error: userRes.error }, { status: 400 })
  const cleanUsername = userRes.data.toLowerCase()
  if (!USERNAME_REGEX.test(cleanUsername)) {
    return NextResponse.json(
      { error: 'Username must be 3–40 characters (letters, numbers, dot, underscore, hyphen).' },
      { status: 400 }
    )
  }

  const nameRes = readTrimmedString(body.name, 'Volunteer Name', { required: true, min: 2, max: 80 })
  if (!nameRes.ok) return NextResponse.json({ error: nameRes.error }, { status: 400 })

  const gateRes = readTrimmedString(body.gate ?? 'Gate 1', 'Gate', { required: true, min: 2, max: 40 })
  if (!gateRes.ok) return NextResponse.json({ error: gateRes.error }, { status: 400 })

  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 256) {
    return NextResponse.json(
      { error: 'Password must be between 8 and 256 characters.' },
      { status: 400 }
    )
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Database service unavailable.' }, { status: 503 })
  }
  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey, {
    Prefer: 'return=representation'
  })

  try {
    const passwordHash = await hashPassword(body.password)

    const insertRes = await fetch(`${supabaseConfig.url}/rest/v1/volunteers`, {
      method: 'POST',
      headers: supabaseHeaders,
      body: JSON.stringify({
        username: cleanUsername,
        password_hash: passwordHash,
        name: nameRes.data,
        gate: gateRes.data,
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
  const { id, action } = body

  if (typeof id !== 'string' || !UUID_REGEX.test(id)) {
    return NextResponse.json({ error: 'A valid Volunteer UUID is required.' }, { status: 400 })
  }

  if (typeof action !== 'string' || !ALLOWED_ACTIONS.has(action)) {
    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 })
  }

  const updatePayload: Record<string, unknown> = {}

  if (action === 'reset_session') {
    updatePayload.is_logged_in = false
    updatePayload.current_session_token = null
  } else if (action === 'toggle_active') {
    if (typeof body.isActive !== 'boolean') {
      return NextResponse.json({ error: 'isActive must be a boolean.' }, { status: 400 })
    }
    updatePayload.is_active = body.isActive
    updatePayload.is_logged_in = false
    updatePayload.current_session_token = null
  } else if (action === 'update_profile') {
    if (body.gate !== undefined) {
      const gateRes = readTrimmedString(body.gate, 'Gate', { required: true, min: 2, max: 40 })
      if (!gateRes.ok) return NextResponse.json({ error: gateRes.error }, { status: 400 })
      updatePayload.gate = gateRes.data
    }
    if (body.name !== undefined) {
      const nameRes = readTrimmedString(body.name, 'Volunteer Name', { required: true, min: 2, max: 80 })
      if (!nameRes.ok) return NextResponse.json({ error: nameRes.error }, { status: 400 })
      updatePayload.name = nameRes.data
    }
    if (body.password !== undefined && body.password !== '') {
      if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 256) {
        return NextResponse.json(
          { error: 'Password must be between 8 and 256 characters.' },
          { status: 400 }
        )
      }
      updatePayload.password_hash = await hashPassword(body.password)
      // Invalidate any active session whenever a volunteer's password changes
      updatePayload.is_logged_in = false
      updatePayload.current_session_token = null
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json({ error: 'No fields provided to update.' }, { status: 400 })
    }
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Database service unavailable.' }, { status: 503 })
  }

  try {
    const patchRes = await fetch(
      `${supabaseConfig.url}/rest/v1/volunteers?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey, {
          Prefer: 'return=representation'
        }),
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

  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')

  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ error: 'A valid Volunteer UUID is required.' }, { status: 400 })
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Database service unavailable.' }, { status: 503 })
  }

  try {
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
