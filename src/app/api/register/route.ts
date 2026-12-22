import { NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { allocateAuditoriumSeat, generateRegistrationId, AttendeeCategory } from '@/lib/seatAllocator'
import { buildSupabaseServerHeaders, getSheetsWebhookConfig, getSupabaseServerConfig } from '@/lib/env'
import { sanitizeForSpreadsheet, validateRegistrationPayload } from '@/lib/validation'

interface StudentPassRow {
  roll_number: string
  full_name: string
  qr_token: string
  has_downloaded_pass?: boolean | null
  download_count?: number | null
  first_downloaded_at?: string | null
}

// In-memory debounce cache to prevent rapid double-clicks from creating duplicate rows
const recentDelegateSubmissions = new Map<string, number>()

export async function GET() {
  // Security fix (C4): Unauthenticated GET lookup by roll number exposed student PII
  // (full name, email, download status) and enabled roster enumeration.
  return NextResponse.json(
    { error: 'Method not allowed. Please contact the PACE Helpdesk for pass assistance.' },
    { status: 405 }
  )
}

export async function POST(request: Request) {
  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const validation = validateRegistrationPayload(rawBody)
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 })
  }

  const input = validation.data

  let supabaseConfig: { url: string; serviceRoleKey: string }
  try {
    supabaseConfig = getSupabaseServerConfig()
  } catch {
    return NextResponse.json(
      { error: 'Registration service is temporarily unavailable.' },
      { status: 503 }
    )
  }

  const supabaseHeaders = buildSupabaseServerHeaders(supabaseConfig.serviceRoleKey)

  try {
    // ==========================================
    // 1. STUDENT PASS RETRIEVAL ENGINE (SUPABASE, SERVICE ROLE)
    // ==========================================
    if (input.registrationType === 'student') {
      const checkRes = await fetch(
        `${supabaseConfig.url}/rest/v1/students?roll_number=eq.${encodeURIComponent(input.rollNumber)}&select=roll_number,full_name,qr_token,has_downloaded_pass,download_count,first_downloaded_at`,
        {
          headers: supabaseHeaders,
          signal: AbortSignal.timeout(6000)
        }
      )

      if (!checkRes.ok) {
        console.error('Supabase student lookup failed with status:', checkRes.status)
        return NextResponse.json(
          { error: 'Unable to retrieve student pass right now. Please try again.' },
          { status: 503 }
        )
      }

      const existing = (await checkRes.json()) as StudentPassRow[]
      const studentRecord = Array.isArray(existing) && existing.length > 0 ? existing[0] : null

      if (!studentRecord) {
        return NextResponse.json(
          { error: 'Roll number not found, please check roll no or contact Nexora or the CE team' },
          { status: 404 }
        )
      }

      const nowIso = new Date().toISOString()
      const firstDownloaded = studentRecord.first_downloaded_at || nowIso
      const newDownloadCount = (studentRecord.download_count || 0) + 1

      // Track pass download via service_role RPC (non-blocking)
      try {
        await fetch(`${supabaseConfig.url}/rest/v1/rpc/record_pass_download`, {
          method: 'POST',
          headers: supabaseHeaders,
          body: JSON.stringify({ p_identifier: studentRecord.roll_number }),
          signal: AbortSignal.timeout(4000)
        })
      } catch {
        console.warn('Failed to update student download tracking')
      }

      const verificationUrl = `https://www.tapmiblrglc.in/verify?token=${encodeURIComponent(studentRecord.qr_token)}`
      const qrDataUrl = await QRCode.toDataURL(verificationUrl, {
        margin: 1,
        width: 320,
        color: {
          dark: '#000000',
          light: '#ffffff'
        }
      })

      return NextResponse.json({
        success: true,
        message: 'Your official GLC 2026 student pass has been retrieved.',
        registrationId: studentRecord.qr_token,
        passDetails: {
          regId: studentRecord.qr_token,
          name: studentRecord.full_name,
          category: 'Student Pass',
          categoryKey: 'student',
          affiliation: 'TAPMI Bengaluru, MAHE',
          roleOrProgram: `Roll No: ${studentRecord.roll_number}`,
          date: 'Saturday, 10 October 2026',
          time: '09:00 AM IST',
          venue: 'Dr. Ramdas M. Pai Auditorium',
          campus: 'MAHE Bengaluru',
          qrDataUrl,
          submittedAt: firstDownloaded,
          hasDownloadedBefore: Boolean(studentRecord.has_downloaded_pass),
          downloadCount: newDownloadCount
        }
      })
    }

    const resolvedCategory: AttendeeCategory = 'delegate'
    const registrationId = generateRegistrationId(resolvedCategory)
    const seatAllocation = allocateAuditoriumSeat(resolvedCategory, registrationId)
    const submittedAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })

    // Debounce rapid double-clicks (within 15 seconds for exact same email)
    const now = Date.now()
    const lastSubmission = recentDelegateSubmissions.get(input.email)
    if (lastSubmission && now - lastSubmission < 15000) {
      return NextResponse.json(
        {
          success: true,
          message: 'Registration received. Our team will get in touch with you shortly.',
          registrationId,
          passDetails: {
            regId: registrationId,
            name: input.fullName,
            category: 'Delegate Pass',
            categoryKey: resolvedCategory,
            affiliation: input.organization,
            roleOrProgram: input.designation,
            seat: seatAllocation.seatNumber,
            zone: seatAllocation.zone,
            fullSeatString: seatAllocation.fullSeatString,
            date: 'Saturday, 10 October 2026',
            time: '09:00 AM IST',
            venue: 'Dr. Ramdas M. Pai Auditorium',
            campus: 'MAHE Bengaluru',
            submittedAt
          }
        },
        { status: 200 }
      )
    }
    recentDelegateSubmissions.set(input.email, now)

    if (recentDelegateSubmissions.size > 2000) {
      const cutoff = now - 60000
      recentDelegateSubmissions.forEach((timestamp, key) => {
        if (timestamp < cutoff) recentDelegateSubmissions.delete(key)
      })
    }

    // 1. Persist delegate registration to Supabase database (service_role only)
    const sbRes = await fetch(`${supabaseConfig.url}/rest/v1/delegates`, {
      method: 'POST',
      headers: {
        ...supabaseHeaders,
        Prefer: 'return=minimal'
      },
      body: JSON.stringify({
        full_name: input.fullName,
        email: input.email,
        phone: input.phone,
        company: input.organization,
        designation: input.designation,
        track_preference: input.trackPreference,
        submitted_at: submittedAt
      }),
      signal: AbortSignal.timeout(6000)
    })

    if (!sbRes.ok) {
      console.error('Supabase delegate insert failed with status:', sbRes.status)
      return NextResponse.json(
        { error: 'Unable to save your registration right now. Please try again.' },
        { status: 503 }
      )
    }

    // 2. Forward sanitized values to Google Sheets webhook (Single dispatch, no hardcoded URL)
    const webhookConfig = getSheetsWebhookConfig()
    if (webhookConfig) {
      try {
        const sheetPayload = {
          registrationId: '',
          registrationType: '',
          category: resolvedCategory,
          passType: '',
          fullName: sanitizeForSpreadsheet(input.fullName),
          email: sanitizeForSpreadsheet(input.email),
          phone: sanitizeForSpreadsheet(input.phone),
          affiliation: sanitizeForSpreadsheet(input.organization),
          company: sanitizeForSpreadsheet(input.organization),
          roleOrProgram: sanitizeForSpreadsheet(input.designation),
          designation: sanitizeForSpreadsheet(input.designation),
          trackPreference: sanitizeForSpreadsheet(input.trackPreference),
          seatNumber: '',
          seatZone: '',
          seatGate: '',
          fullSeatString: '',
          submittedAt,
          source: 'GLC 2026 Official Flagship Portal',
          ...(webhookConfig.secret ? { webhookSecret: webhookConfig.secret } : {})
        }

        const upstream = await fetch(webhookConfig.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sheetPayload),
          redirect: 'follow',
          signal: AbortSignal.timeout(12000)
        })

        if (!upstream.ok) {
          console.warn(`Google Sheets webhook returned status ${upstream.status}`)
        }
      } catch {
        console.warn('Google Sheets webhook notice (single dispatch completed)')
      }
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Registration confirmed. Our team will get in touch with you shortly.',
        registrationId,
        passDetails: {
          regId: registrationId,
          name: input.fullName,
          category: 'Delegate Pass',
          categoryKey: resolvedCategory,
          affiliation: input.organization,
          roleOrProgram: input.designation,
          seat: seatAllocation.seatNumber,
          zone: seatAllocation.zone,
          fullSeatString: seatAllocation.fullSeatString,
          date: 'Saturday, 10 October 2026',
          time: '09:00 AM IST',
          venue: 'Dr. Ramdas M. Pai Auditorium',
          campus: 'MAHE Bengaluru',
          submittedAt
        }
      },
      { status: 200 }
    )
  } catch {
    console.error('Registration processing error')
    return NextResponse.json(
      { error: 'An unexpected system error occurred while processing registration. Please try again.' },
      { status: 500 }
    )
  }
}
