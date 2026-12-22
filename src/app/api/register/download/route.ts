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

  const body = rawBody as Record<string, unknown>
  const idRes = readTrimmedString(body.identifier ?? body.regId ?? body.rollNumber, 'Identifier', {
    required: true,
    min: 3,
    max: 128
  })
  if (!idRes.ok) {
    return NextResponse.json({ error: idRes.error }, { status: 400 })
  }

  if (!/^[A-Za-z0-9._:/-]+$/.test(idRes.data)) {
    return NextResponse.json({ error: 'Invalid identifier format.' }, { status: 400 })
  }

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json({ error: 'Service temporarily unavailable.' }, { status: 503 })
  }

  try {
    const rpcRes = await fetch(`${supabaseConfig.url}/rest/v1/rpc/record_pass_download`, {
      method: 'POST',
      headers: buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey),
      body: JSON.stringify({
        p_identifier: idRes.data
      })
    })

    if (!rpcRes.ok) {
      return NextResponse.json({ error: 'Failed to record pass download.' }, { status: 500 })
    }

    // Do not echo raw RPC output or enumerate student records
    return NextResponse.json({ success: true }, { status: 200 })
  } catch {
    console.error('Track download error')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
