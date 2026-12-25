import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/capi/admin-client';
import { claimLoggedEvent, deliverLoggedEvent, isStalePending } from '@/lib/capi/dispatch';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Retry a FAILED event (or one stuck in `pending` because its background
 * send died) once, synchronously, and return the outcome.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    if (!UUID.test(id)) {
      return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
    }

    // RLS-scoped read proves the row belongs to the caller's account.
    const { data: row } = await ctx.supabase
      .from('capi_events_log')
      .select('*')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (!row) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }
    if (row.status !== 'failed' && !isStalePending(row)) {
      return NextResponse.json(
        { error: 'Only failed events can be retried' },
        { status: 409 }
      );
    }

    // Two clicks on Retry must not send twice: Meta does not dedupe.
    const db = supabaseAdmin();
    const claimed = await claimLoggedEvent(db, id);
    if (!claimed) {
      return NextResponse.json(
        { error: 'This event is already being sent' },
        { status: 409 }
      );
    }

    const outcome = await deliverLoggedEvent(db, claimed);
    return NextResponse.json({ ok: outcome.result === 'sent' || outcome.result === 'waiting', outcome });
  } catch (error) {
    return toErrorResponse(error);
  }
}
