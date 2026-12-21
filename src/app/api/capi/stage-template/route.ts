import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/capi/admin-client';
import { LEAD_STAGE_TEMPLATES, isLeadStageTemplateId } from '@/lib/capi/templates';

/**
 * Replace the account's lead stages with a ready-made set (admin only).
 * Body: { template: 'general' | 'real_estate' | ... }
 *
 * apply_lead_stage_template is service-role only, so the role check here
 * is what authorises it; the function itself keeps every contact on a
 * valid stage.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as { template?: unknown } | null;
    if (!body || !isLeadStageTemplateId(body.template)) {
      return NextResponse.json({ error: 'Unknown template' }, { status: 400 });
    }

    const { error } = await supabaseAdmin().rpc('apply_lead_stage_template', {
      p_account_id: ctx.accountId,
      p_stages: LEAD_STAGE_TEMPLATES[body.template],
    });
    if (error) {
      console.error('[capi] template apply failed:', error.message);
      return NextResponse.json({ error: 'Could not apply the template' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
