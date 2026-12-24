import { redirect } from 'next/navigation'

/** The ad report moved into Ads; old links keep their dates. */
export default async function OldAdReportPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  redirect(`/ads/reports?${new URLSearchParams(await searchParams)}`)
}
