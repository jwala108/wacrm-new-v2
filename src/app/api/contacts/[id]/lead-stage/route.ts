import { NextResponse, after } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/capi/admin-client';
import { dispatchLeadStageEvent, hasSentPurchase, previewLeadStageEvent } from '@/lib/capi/dispatch';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LEAD_VALUE = 999_999_999.99;

/**
 * Set a contact's lead stage and/or the lead value used for Purchase
 * events. Moving into a stage mapped to a Meta event fires it in the
 * background, so the dropdown never waits on Meta.
 *
 * When the account turned on "confirm before sending" and the move
 * would send an event, the first call changes nothing and answers
 * 409 { needs_confirm: true, event }; the client asks the agent and
 * repeats the call with confirmed: true.
 *
 * A Purchase without an amount is held back: the answer carries
 * needs_value: true, and saving the amount afterwards sends the event.
 *
 * Body: { stage_id?: string, lead_value?: number | null, confirmed?: boolean }
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id: contactId } = await params;
    if (!UUID.test(contactId)) {
      return NextResponse.json({ error: 'Invalid contact id' }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as {
      stage_id?: unknown;
      lead_value?: unknown;
      confirmed?: unknown;
    } | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const update: Record<string, unknown> = {};

    if (body.stage_id !== undefined) {
      if (typeof body.stage_id !== 'string' || !UUID.test(body.stage_id)) {
        return NextResponse.json({ error: 'Invalid stage_id' }, { status: 400 });
      }
      update.lead_stage_id = body.stage_id;
    }

    if (body.lead_value !== undefined) {
      if (body.lead_value === null) {
        update.lead_value = null;
      } else {
        const n = Number(body.lead_value);
        if (!Number.isFinite(n) || n < 0 || n > MAX_LEAD_VALUE) {
          return NextResponse.json({ error: 'Invalid lead_value' }, { status: 400 });
        }
        update.lead_value = Math.round(n * 100) / 100;
      }
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    // Read first: we only fire an event on a real stage CHANGE.
    const { data: current, error: readError } = await ctx.supabase
      .from('contacts')
      .select('id, lead_stage_id')
      .eq('id', contactId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (readError || !current) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    const movingStage =
      typeof update.lead_stage_id === 'string' &&
      update.lead_stage_id !== current.lead_stage_id;

    // A new amount can release a Purchase that was waiting for it.
    const amountOnly = !movingStage && update.lead_value != null;
    const eventStageId = movingStage
      ? (update.lead_stage_id as string)
      : amountOnly
        ? (current.lead_stage_id as string | null)
        : null;

    let preview: Awaited<ReturnType<typeof previewLeadStageEvent>> = null;
    if (eventStageId) {
      preview = await previewLeadStageEvent({
        db: supabaseAdmin(),
        accountId: ctx.accountId,
        contactId,
        stageId: eventStageId,
        previousStageId: movingStage ? current.lead_stage_id : null,
        leadValue: update.lead_value as number | null | undefined,
      });
    }
    if (
      amountOnly &&
      preview &&
      (!preview.sale ||
        (await hasSentPurchase(supabaseAdmin(), ctx.accountId, contactId, preview.event ?? undefined)))
    ) {
      preview = null;
    }

    // A sale without its amount waits, but the stages before it do not.
    if (preview?.confirm && (!preview.needsValue || preview.earlier.length > 0) && body.confirmed !== true) {
      return NextResponse.json(
        { needs_confirm: true, event: [...preview.earlier, preview.event].filter(Boolean).join(', ') },
        { status: 409 }
      );
    }

    // The 071 trigger rejects a stage from another account (42501).
    const { error: updateError } = await ctx.supabase
      .from('contacts')
      .update(update)
      .eq('id', contactId)
      .eq('account_id', ctx.accountId);
    if (updateError) {
      const status = updateError.code === '42501' ? 400 : 500;
      return NextResponse.json(
        { error: status === 400 ? 'Invalid stage' : 'Could not update contact' },
        { status }
      );
    }

    // A stage move always goes through dispatch, which also logs organic
    // leads; an amount on its own only when it releases a Purchase.
    if (eventStageId && (movingStage || (preview && !preview.needsValue))) {
      after(async () => {
        try {
          await dispatchLeadStageEvent({
            db: supabaseAdmin(),
            accountId: ctx.accountId,
            contactId,
            stageId: eventStageId,
            previousStageId: movingStage ? current.lead_stage_id : null,
          });
        } catch (error) {
          console.error('[capi] dispatch crashed:', error);
        }
      });
    }

    return NextResponse.json({
      ok: true,
      stage_changed: movingStage,
      needs_value: preview?.needsValue === true,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
