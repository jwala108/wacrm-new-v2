import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';

/** Meta Conversions settings for the caller's account (admin only). */
export async function GET() {
  try {
    const ctx = await requireRole('admin');
    const { data } = await ctx.supabase
      .from('meta_capi_config')
      .select('dataset_id, is_enabled, test_event_code')
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    return NextResponse.json({
      dataset_id: data?.dataset_id ?? '',
      is_enabled: data?.is_enabled ?? false,
      test_event_code: data?.test_event_code ?? '',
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

    const { error } = await ctx.supabase.from('meta_capi_config').upsert(
      {
        account_id: ctx.accountId,
        dataset_id: datasetId || null,
        is_enabled: isEnabled,
        test_event_code: testCode || null,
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
