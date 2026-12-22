import { NextResponse } from 'next/server'
import { createAdminToken, verifySecretTimingSafe } from '@/lib/adminAuth'
import { getAdminPassword } from '@/lib/env'
import { readTrimmedString } from '@/lib/validation'

export async function POST(request: Request) {
  let expectedPassword: string
  try {
    expectedPassword = getAdminPassword()
  } catch {
    return NextResponse.json(
      { error: 'Admin authentication is not configured on the server.' },
      { status: 503 }
    )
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

  const passRes = readTrimmedString((rawBody as Record<string, unknown>).password, 'Password', {
    required: true,
    min: 1,
    max: 256
  })
  if (!passRes.ok) {
    return NextResponse.json({ error: passRes.error }, { status: 400 })
  }

  if (!verifySecretTimingSafe(passRes.data, expectedPassword.trim())) {
    return NextResponse.json({ error: 'Invalid administrator password.' }, { status: 401 })
  }

  try {
    // Signed, expiring token — NEVER embeds ADMIN_PASSWORD
    const adminToken = createAdminToken()
    return NextResponse.json({
      success: true,
      token: adminToken,
      message: 'Authenticated as Core Administrator.'
    })
  } catch {
    return NextResponse.json(
      { error: 'Admin session signing is not configured on the server.' },
      { status: 503 }
    )
  }
}
