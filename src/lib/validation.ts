/**
 * Strict runtime input validation and sanitization helpers.
 * Zero external dependencies so validation is consistent across server routes.
 */

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string }

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/
const ROLL_NUMBER_REGEX = /^[A-Z0-9/_-]{3,32}$/
const PHONE_REGEX = /^[+()0-9\s-]{7,20}$/

export function readTrimmedString(
  value: unknown,
  fieldLabel: string,
  options: { required?: boolean; min?: number; max: number }
): ValidationResult<string> {
  if (value === undefined || value === null || value === '') {
    if (options.required) {
      return { ok: false, error: `${fieldLabel} is required.` }
    }
    return { ok: true, data: '' }
  }

  if (typeof value !== 'string') {
    return { ok: false, error: `${fieldLabel} must be a text string.` }
  }

  const trimmed = value.trim()
  if (options.required && trimmed.length === 0) {
    return { ok: false, error: `${fieldLabel} is required.` }
  }

  if (options.min !== undefined && trimmed.length < options.min) {
    return { ok: false, error: `${fieldLabel} must be at least ${options.min} characters.` }
  }

  if (trimmed.length > options.max) {
    return { ok: false, error: `${fieldLabel} must be at most ${options.max} characters.` }
  }

  return { ok: true, data: trimmed }
}

/**
 * Neutralizes spreadsheet / CSV formula injection (DDE / Excel / Google Sheets).
 */
export function sanitizeForSpreadsheet(value: string): string {
  if (!value) return ''
  return /^[=+\-@|\t\r]/.test(value.trimStart()) ? `'${value}` : value
}

export interface ValidatedRegistrationInput {
  registrationType: 'student' | 'delegate'
  fullName: string
  email: string
  phone: string
  organization: string
  designation: string
  trackPreference: string
  rollNumber: string
}

export function validateRegistrationPayload(
  raw: unknown
): ValidationResult<ValidatedRegistrationInput> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid request payload.' }
  }

  const body = raw as Record<string, unknown>
  const rawType = body.registrationType === undefined ? 'delegate' : body.registrationType

  if (rawType !== 'delegate' && rawType !== 'student') {
    return { ok: false, error: 'Invalid registration type.' }
  }

  const rawRoll = body.rollNumber ?? body.studentId
  const rollRes = readTrimmedString(rawRoll, 'College Roll Number', {
    required: rawType === 'student',
    min: rawType === 'student' ? 3 : 0,
    max: 32
  })
  if (!rollRes.ok) return rollRes

  const normalizedRoll = rollRes.data.toUpperCase()
  if (rawType === 'student' && !ROLL_NUMBER_REGEX.test(normalizedRoll)) {
    return { ok: false, error: 'Invalid Roll Number format.' }
  }

  if (rawType === 'student') {
    return {
      ok: true,
      data: {
        registrationType: 'student',
        fullName: '',
        email: '',
        phone: '',
        organization: '',
        designation: '',
        trackPreference: '',
        rollNumber: normalizedRoll
      }
    }
  }

  const fullNameRes = readTrimmedString(body.fullName, 'Full Name', { required: true, min: 2, max: 120 })
  if (!fullNameRes.ok) return fullNameRes

  const emailRes = readTrimmedString(body.email, 'Email Address', { required: true, min: 5, max: 254 })
  if (!emailRes.ok) return emailRes
  const normalizedEmail = emailRes.data.toLowerCase()
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' }
  }

  const phoneRes = readTrimmedString(body.phone, 'Phone Number', { required: false, max: 20 })
  if (!phoneRes.ok) return phoneRes
  if (phoneRes.data && !PHONE_REGEX.test(phoneRes.data)) {
    return { ok: false, error: 'Please enter a valid phone number.' }
  }

  const organizationRes = readTrimmedString(body.organization, 'Organization / Company', {
    required: true,
    min: 2,
    max: 160
  })
  if (!organizationRes.ok) return organizationRes

  const designationRes = readTrimmedString(body.designation, 'Designation', { required: false, max: 120 })
  if (!designationRes.ok) return designationRes

  const trackRes = readTrimmedString(body.trackPreference, 'Track Preference', { required: false, max: 100 })
  if (!trackRes.ok) return trackRes

  return {
    ok: true,
    data: {
      registrationType: 'delegate',
      fullName: fullNameRes.data,
      email: normalizedEmail,
      phone: phoneRes.data || 'N/A',
      organization: organizationRes.data,
      designation: designationRes.data || 'Delegate',
      trackPreference: trackRes.data || 'General Delegate',
      rollNumber: ''
    }
  }
}

export function validateScanToken(rawToken: unknown): ValidationResult<string> {
  const res = readTrimmedString(rawToken, 'Verification token', { required: true, min: 3, max: 256 })
  if (!res.ok) return res

  let candidate = res.data
  if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
    try {
      const parsed = new URL(candidate)
      const extracted = parsed.searchParams.get('token') || parsed.searchParams.get('id')
      if (extracted) {
        candidate = extracted.trim()
      }
    } catch {
      return { ok: false, error: 'Malformed QR verification URL.' }
    }
  }

  if (!/^[A-Za-z0-9._:/-]{3,128}$/.test(candidate)) {
    return { ok: false, error: 'Invalid verification token format.' }
  }

  return { ok: true, data: candidate }
}
