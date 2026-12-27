import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { describeMetaError } from '@/lib/capi/dispatch';
import { decrypt } from '@/lib/whatsapp/encryption';
import { getOrCreateWabaDataset } from '@/lib/whatsapp/meta-api';
import { supabaseAdmin } from '@/lib/flows/admin-client';

/**
 * Ask Meta for the dataset linked to this account's WABA, creating it when
 * there is none, so nobody has to set one up in Events Manager. Admin only;
 * the WhatsApp token never leaves the server.
 */
export async function POST() {
  try {
    const ctx = await requireRole('admin');
    const { data: wa } = await supabaseAdmin()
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
      const datasetId = await getOrCreateWabaDataset({
        wabaId: wa.waba_id,
        accessToken: token,
      });
      if (!datasetId) {
        return NextResponse.json(
          {
            error:
              'Meta did not return a dataset ID. Create one in Events Manager, link it to the WhatsApp Business Account and paste its ID here.',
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
