import { NextResponse } from 'next/server';

import { isAccountId } from '@/lib/brand/brand';
import { supabaseAdmin } from '@/lib/flows/admin-client';

/** A business's logo. Open to everyone: the sign-in page and phone alerts show it too. */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('a');
  const { data } = isAccountId(id)
    ? await supabaseAdmin().from('accounts').select('brand_logo').eq('id', id).maybeSingle()
    : { data: null };
  const base64 = (data?.brand_logo as string | null | undefined)?.split(',')[1];
  if (!base64) return NextResponse.redirect(new URL('/icons/icon-192.png', request.url));
  return new NextResponse(Buffer.from(base64, 'base64'), {
    headers: {
      'Content-Type': 'image/png',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
