import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/capi/admin-client';
import { dispatchLeadStageEvent, type DispatchOutcome } from '@/lib/capi/dispatch';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BULK_CONTACTS = 100;

type Tally = Record<DispatchOutcome['result'], number>;

/**
 * "Send to Meta" for selected contacts: send the event mapped to each
 * contact's CURRENT stage. Body: { contact_ids: string[] } (max 100).
 *
 * The usual rules still apply (only ad leads, CAPI on, one event per
 * contact + event + click), except the backward-move rule: choosing
 * this is the agent saying "send it". Runs one contact at a time so a
 * large selection does not burst Meta's rate limit.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => null)) as { contact_ids?: unknown } | null;
    const ids = Array.isArray(body?.contact_ids) ? body.contact_ids : null;
    if (!ids || ids.length === 0 || ids.length > MAX_BULK_CONTACTS || !ids.every((id) => typeof id === 'string' && UUID.test(id))) {
      return NextResponse.json(
        { error: `Send between 1 and ${MAX_BULK_CONTACTS} contact ids` },
        { status: 400 }
      );
    }

    // RLS-scoped read: only the caller's own contacts get through.
    const { data: contacts, error } = await ctx.supabase
      .from('contacts')
      .select('id, lead_stage_id')
      .eq('account_id', ctx.accountId)
      .in('id', [...new Set(ids as string[])]);
    if (error) {
      return NextResponse.json({ error: 'Could not load contacts' }, { status: 500 });
    }

    const tally: Tally = {
      no_event: 0,
      disabled: 0,
      skipped_backward: 0,
      skipped_no_clid: 0,
      needs_value: 0,
      duplicate: 0,
      sent: 0,
      failed: 0,
    };
    const db = supabaseAdmin();
    for (const contact of (contacts ?? []) as { id: string; lead_stage_id: string | null }[]) {
      if (!contact.lead_stage_id) {
        tally.no_event += 1;
        continue;
      }
      const outcome = await dispatchLeadStageEvent({
        db,
        accountId: ctx.accountId,
        contactId: contact.id,
        stageId: contact.lead_stage_id,
        force: true,
      }).catch((err: unknown): DispatchOutcome => {
        console.error('[capi] bulk dispatch crashed:', err);
        return { result: 'failed', logId: '', error: 'crashed' };
      });
      tally[outcome.result] += 1;
      // CAPI switched off: nothing else in this batch can be sent either.
      if (outcome.result === 'disabled') break;
    }

    return NextResponse.json({ ok: true, processed: contacts?.length ?? 0, results: tally });
  } catch (error) {
    return toErrorResponse(error);
  }
}
