import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { describeMetaError } from '@/lib/capi/dispatch';
import { decrypt } from '@/lib/whatsapp/encryption';
import { getWabaDataset } from '@/lib/whatsapp/meta-api';

/**
 * Ask Meta which dataset is linked to this account's WABA, so nobody has
 * to hunt for the ID in Events Manager. Admin only; the WhatsApp token
 * never leaves the server.
 */
export async function POST() {
  try {
    const ctx = await requireRole('admin');
    const { data: wa } = await ctx.supabase
      .from('whatsapp_config')
      .select('access_token, waba_id')
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (!wa?.access_token || !wa.waba_id) {
      return NextResponse.json(
        { error: 'Connect WhatsApp first (a WABA ID and access token are required)' },
        { status: 400 }
      );
    }

    let token: string;
    try {
      token = decrypt(wa.access_token);
    } catch {
      return NextResponse.json(
        { error: 'The stored WhatsApp access token cannot be decrypted' },
        { status: 500 }
      );
    }

    try {
      const datasetId = await getWabaDataset({
        wabaId: wa.waba_id,
        accessToken: token,
      });
      if (!datasetId) {
        return NextResponse.json(
          {
            error:
              'No dataset is linked to this WhatsApp Business Account yet. Create one in Events Manager and link it to the WABA.',
          },
          { status: 404 }
        );
      }
      return NextResponse.json({ dataset_id: datasetId });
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
