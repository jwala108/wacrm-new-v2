import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { asValueMode } from '@/lib/capi/dispatch';

const MAX_FIXED_VALUE = 999_999_999.99;

/** Meta Conversions settings for the caller's account (admin only). */
export async function GET() {
  try {
    const ctx = await requireRole('admin');
    const { data } = await ctx.supabase
      .from('meta_capi_config')
      .select('dataset_id, is_enabled, test_event_code, value_mode, fixed_value, confirm_before_send, skip_backward_moves')
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    return NextResponse.json({
      dataset_id: data?.dataset_id ?? '',
      is_enabled: data?.is_enabled ?? false,
      test_event_code: data?.test_event_code ?? '',
      value_mode: asValueMode(data?.value_mode),
      fixed_value: data?.fixed_value == null ? null : Number(data.fixed_value),
      confirm_before_send: data?.confirm_before_send === true,
      skip_backward_moves: data?.skip_backward_moves !== false,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as {
      dataset_id?: unknown;
      is_enabled?: unknown;
      test_event_code?: unknown;
      value_mode?: unknown;
      fixed_value?: unknown;
      confirm_before_send?: unknown;
      skip_backward_moves?: unknown;
    } | null;
    if (!body) {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const datasetId =
      typeof body.dataset_id === 'string' ? body.dataset_id.trim() : '';
    if (datasetId && !/^[0-9]{5,32}$/.test(datasetId)) {
      return NextResponse.json(
        { error: 'Dataset ID must be the numeric ID from Events Manager' },
        { status: 400 }
      );
    }
    const isEnabled = body.is_enabled === true;
    if (isEnabled && !datasetId) {
      return NextResponse.json(
        { error: 'Enter a Dataset ID before turning this on' },
        { status: 400 }
      );
    }
    const testCode =
      typeof body.test_event_code === 'string'
        ? body.test_event_code.trim().slice(0, 64)
        : '';

    const valueMode = asValueMode(body.value_mode);
    let fixedValue: number | null = null;
    if (body.fixed_value !== undefined && body.fixed_value !== null && body.fixed_value !== '') {
      const n = Number(body.fixed_value);
      if (!Number.isFinite(n) || n < 0 || n > MAX_FIXED_VALUE) {
        return NextResponse.json({ error: 'Invalid fixed value' }, { status: 400 });
      }
      fixedValue = Math.round(n * 100) / 100;
    }
    if (valueMode === 'fixed' && fixedValue === null) {
      return NextResponse.json(
        { error: 'Enter the fixed Purchase value' },
        { status: 400 }
      );
    }

    const { error } = await ctx.supabase.from('meta_capi_config').upsert(
      {
        account_id: ctx.accountId,
        dataset_id: datasetId || null,
        is_enabled: isEnabled,
        test_event_code: testCode || null,
        value_mode: valueMode,
        fixed_value: fixedValue,
        confirm_before_send: body.confirm_before_send === true,
        skip_backward_moves: body.skip_backward_moves !== false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' }
    );
    if (error) {
      console.error('[capi] config save failed:', error.message);
      return NextResponse.json({ error: 'Could not save settings' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
