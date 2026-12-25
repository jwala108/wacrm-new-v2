import { NextResponse } from 'next/server';

import { isAccountId, NO_BRAND } from '@/lib/brand/brand';
import { readBrand } from '@/lib/brand/server';

/** Lets the CRM be put on the home screen; iPhones need that for push. */
export async function GET(request: Request) {
  // In the address, because browsers ask for this file without cookies.
  const id = new URL(request.url).searchParams.get('a');
  const { name, logo } = isAccountId(id) ? await readBrand(id) : NO_BRAND;
  return NextResponse.json(
    {
      name,
      short_name: name,
      start_url: '/inbox',
      display: 'standalone',
      background_color: '#fcfcfd',
      theme_color: '#fcfcfd',
      icons: logo
        ? [{ src: logo, sizes: '512x512', type: 'image/png' }]
        : [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
    },
    { headers: { 'Content-Type': 'application/manifest+json' } },
  );
}
