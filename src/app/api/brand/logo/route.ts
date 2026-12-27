import { NextResponse } from 'next/server';

import { brandOwner } from '@/lib/brand/brand';
import { supabaseAdmin } from '@/lib/flows/admin-client';

/** The logo of a business or an agency. Open to everyone: the sign-in page and phone alerts show it too. */
export async function GET(request: Request) {
  const owner = brandOwner(request.url);
  const { data } = owner
    ? await supabaseAdmin().from(owner.table).select('brand_logo').eq('id', owner.id).maybeSingle()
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
