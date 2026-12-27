import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { signupSetup } from '@/lib/whatsapp/embedded-signup'

/** GET → { setup }: what the Connect WhatsApp button needs; null while the platform has not set it up. */
export async function GET() {
  try {
    await requireRole('admin')
    return NextResponse.json({ setup: signupSetup() })
  } catch (err) {
    return toErrorResponse(err)
  }
}
