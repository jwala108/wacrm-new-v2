import type { Metadata } from 'next'

import { UploadPage } from '@/components/store/upload'

// The link is the key: no search engine may keep it, no other site may hear it.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <UploadPage token={(await params).token} />
}
