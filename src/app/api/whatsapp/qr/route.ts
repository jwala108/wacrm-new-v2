import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { connectedNumber, createQr, deleteQr, metaRefused, notConnected } from '@/lib/whatsapp/phone-tools'

const COLUMNS = 'id, name, message, link, image, created_at'

/** The codes made here, each with the leads it brought. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const number = await connectedNumber(supabaseAdmin(), accountId)
    if (!number) return notConnected()
    const [codes, counted] = await Promise.all([
      supabase.from('whatsapp_qr_codes').select(COLUMNS).eq('account_id', accountId)
        .eq('phone_number_id', number.phoneId).order('created_at', { ascending: false }),
      supabase.rpc('qr_code_leads'),
    ])
    const error = codes.error ?? counted.error
    if (error) throw new Error(error.message)
    const leads = new Map((counted.data as { id: string; leads: number }[]).map((row) => [row.id, Number(row.leads)]))
    return NextResponse.json({ codes: (codes.data ?? []).map((code) => ({ ...code, leads: leads.get(code.id) ?? 0 })) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as { name?: unknown; message?: unknown }
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!name || name.length > 60 || !message || message.length > 140) {
      return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    }
    const number = await connectedNumber(supabaseAdmin(), accountId)
    if (!number) return notConnected()

    // Two codes with one text could not be told apart by the first message.
    const { data: others, error: readError } = await supabase
      .from('whatsapp_qr_codes').select('message').eq('account_id', accountId).eq('phone_number_id', number.phoneId)
    if (readError) throw new Error(readError.message)
    if (others.some((o) => o.message.toLowerCase() === message.toLowerCase())) {
      return NextResponse.json({ error: 'same_message' }, { status: 409 })
    }

    let made
    try {
      made = await createQr(number.token, number.phoneId, message)
    } catch (err) {
      return metaRefused('whatsapp/qr', err)
    }
    const { data, error } = await supabaseAdmin()
      .from('whatsapp_qr_codes')
      .insert({ account_id: accountId, phone_number_id: number.phoneId, name, message, ...made })
      .select(COLUMNS)
      .single()
    if (error) {
      await deleteQr(number.token, number.phoneId, made.code).catch(() => {})
      throw new Error(error.message)
    }
    return NextResponse.json({ code: { ...data, leads: 0 } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Printed codes stop working, so Meta goes first and the row only after it. */
export async function DELETE(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const id = new URL(request.url).searchParams.get('id') ?? ''
    const [number, { data: row }] = await Promise.all([
      connectedNumber(supabaseAdmin(), accountId),
      supabase.from('whatsapp_qr_codes').select('id, code, phone_number_id').eq('id', id).eq('account_id', accountId).maybeSingle(),
    ])
    if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    if (!number || number.phoneId !== row.phone_number_id) return notConnected()
    try {
      await deleteQr(number.token, number.phoneId, row.code)
    } catch (err) {
      return metaRefused('whatsapp/qr', err)
    }
    const { error } = await supabaseAdmin().from('whatsapp_qr_codes').delete().eq('id', row.id)
    if (error) throw new Error(error.message)
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
