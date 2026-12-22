export type AttendeeCategory = 'student' | 'delegate' | 'executive' | 'corporate' | 'academic'

export interface SeatAllocation {
  seatNumber: string
  zone: string
  row: string
  seatIndex: string
  gate?: string
  fullSeatString: string
}

function secureRandomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
}

export function allocateAuditoriumSeat(category: AttendeeCategory, seed?: string): SeatAllocation {
  const hashSeed = seed || secureRandomHex(6)
  let numericHash = 0
  for (let i = 0; i < hashSeed.length; i++) {
    numericHash = (numericHash * 31 + hashSeed.charCodeAt(i)) & 0xffffffff
  }
  const positiveHash = Math.abs(numericHash)

  switch (category) {
    case 'student': {
      const studentRows = ['J', 'K', 'L', 'M', 'N']
      const row = studentRows[positiveHash % studentRows.length]
      const seatNum = ((positiveHash >> 3) % 35) + 1
      const seatPad = seatNum.toString().padStart(2, '0')
      return {
        seatNumber: `Row ${row}-${seatPad}`,
        zone: 'Balcony · Student Seating',
        row: `Row ${row}`,
        seatIndex: `Seat ${seatPad}`,
        gate: 'Gate 3 · Student Check-In',
        fullSeatString: `Balcony · Row ${row}-${seatPad}`
      }
    }

    case 'delegate':
    case 'executive':
    default: {
      const execRows = ['A', 'B', 'C', 'D', 'E', 'F']
      const row = execRows[positiveHash % execRows.length]
      const seatNum = ((positiveHash >> 3) % 28) + 1
      const seatPad = seatNum.toString().padStart(2, '0')
      return {
        seatNumber: `Row ${row}-${seatPad}`,
        zone: 'Executive & Delegate Stalls',
        row: `Row ${row}`,
        seatIndex: `Seat ${seatPad}`,
        gate: 'Gate 1 · Main Delegate Desk',
        fullSeatString: `Delegate Stalls · Row ${row}-${seatPad}`
      }
    }
  }
}

export function generateRegistrationId(category: AttendeeCategory): string {
  const prefixMap: Record<AttendeeCategory, string> = {
    student: 'GLC26-STU',
    delegate: 'GLC26-DEL',
    executive: 'GLC26-DEL',
    corporate: 'GLC26-DEL',
    academic: 'GLC26-DEL'
  }
  const prefix = prefixMap[category] || 'GLC26-DEL'
  return `${prefix}-${secureRandomHex(10)}`
}
