import type { MetadataRoute } from 'next'

/** Lets the CRM be put on the home screen; iPhones need that for push. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'WACRM',
    short_name: 'WACRM',
    start_url: '/inbox',
    display: 'standalone',
    background_color: '#020617',
    theme_color: '#020617',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
