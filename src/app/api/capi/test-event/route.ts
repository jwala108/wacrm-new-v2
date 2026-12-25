import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { describeMetaError } from '@/lib/capi/dispatch';
import { buildCtwaEvent, isMetaEvent } from '@/lib/capi/events';
import { decrypt } from '@/lib/whatsapp/encryption';
import { sendConversionEvents } from '@/lib/whatsapp/meta-api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Send one TEST event for a stage's mapped Meta event using the account's
 * Test event code. Nothing is written to the log and no contact is
 * changed: the event only appears in Events Manager → Test events.
 * Body: { stage_id }
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as { stage_id?: unknown } | null;
    if (!body || typeof body.stage_id !== 'string' || !UUID.test(body.stage_id)) {
      return NextResponse.json({ error: 'Invalid stage_id' }, { status: 400 });
    }

    const { data: stage } = await ctx.supabase
      .from('lead_stages')
      .select('id, meta_event, meta_event_enabled')
      .eq('id', body.stage_id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (!stage || !isMetaEvent(stage.meta_event) || stage.meta_event_enabled === false) {
      return NextResponse.json(
        { error: 'Map an enabled Meta event to this stage first' },
        { status: 400 }
      );
    }

    const [{ data: capi }, { data: wa }] = await Promise.all([
      ctx.supabase
        .from('meta_capi_config')
        .select('dataset_id, test_event_code')
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
      ctx.supabase
        .from('whatsapp_config')
        .select('access_token, waba_id')
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
    ]);
    if (!capi?.dataset_id) {
      return NextResponse.json(
        { error: 'Set a Dataset ID in Meta settings first' },
        { status: 400 }
      );
    }
    if (!capi.test_event_code) {
      return NextResponse.json(
        { error: 'Set a Test event code in Meta settings first' },
        { status: 400 }
      );
    }
    if (!wa?.access_token || !wa.waba_id) {
      return NextResponse.json(
        { error: 'Connect WhatsApp first (a WABA ID and access token are required)' },
        { status: 400 }
      );
    }

    // Business messaging events need a real click id; use the newest ad
    // lead's. It is only used to shape the request — nothing is updated.
    const { data: lead } = await ctx.supabase
      .from('contacts')
      .select('ctwa_clid')
      .eq('account_id', ctx.accountId)
      .not('ctwa_clid', 'is', null)
      // Other kinds of clicks, see clickKind().
      .not('ctwa_clid', 'like', 'fb.%')
      .not('ctwa_clid', 'like', 'lead:%')
      .not('ctwa_clid', 'like', 'gclid:%')
      .not('ctwa_clid', 'like', 'gbraid:%')
      .not('ctwa_clid', 'like', 'wbraid:%')
      .not('ctwa_clid', 'like', 'glead:%')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!lead?.ctwa_clid) {
      return NextResponse.json(
        { error: 'Test events need at least one click-to-WhatsApp ad lead' },
        { status: 400 }
      );
    }

    let accessToken: string;
    try {
      accessToken = decrypt(wa.access_token);
    } catch {
      return NextResponse.json(
        { error: 'The stored WhatsApp access token cannot be decrypted' },
        { status: 500 }
      );
    }

    try {
      const result = await sendConversionEvents({
        datasetId: capi.dataset_id,
        accessToken,
        testEventCode: capi.test_event_code,
        events: [
          buildCtwaEvent({
            eventName: stage.meta_event,
            eventId: `test-${randomUUID()}`,
            eventTime: new Date(),
            wabaId: wa.waba_id,
            ctwaClid: lead.ctwa_clid,
            value: 0,
            currency: null,
          }),
        ],
      });
      return NextResponse.json({
        ok: result.eventsReceived > 0,
        events_received: result.eventsReceived,
        fbtrace_id: result.fbtraceId,
      });
    } catch (error) {
      return NextResponse.json(
        { error: describeMetaError(error).message },
        { status: 502 }
      );
    }
  } catch (error) {
    return toErrorResponse(error);
  }
}
