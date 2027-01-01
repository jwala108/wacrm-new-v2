'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { postJson } from '@/components/agency/post-json';
import { useLoad } from '@/components/agency/use-load';
import { BrandLogo } from '@/components/brand/brand';
import { Box } from '@/components/drip/parts';
import { DomainBox } from '@/components/landing/domain-box';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import { BRAND_NAME_MAX, DEFAULT_BRAND_NAME } from '@/lib/brand/brand';
import { logoFromFile } from '@/lib/brand/logo-file';

interface Saved { name: string; logo: string | null; domain: { domain: string; is_ok: boolean } | null }

/** The agency's name, logo and address, for clients without a brand of their own. */
export default function AgencyBrandPage() {
  const t = useTranslations('Agency.brand');
  const { data, failed, load } = useLoad<Saved>('/api/admin/brand');
  const { agency } = useAgencyAccess();
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  return (
    <div className="max-w-2xl space-y-5">
      <PageHead title={t('title')} text={t('text')} />
      {!agency?.panel.brand && <BrandBox key={`${data.name}${data.logo?.length}`} saved={data} onSaved={load} />}
      {!agency?.panel.domain && <DomainBox saved={data.domain} onSaved={load} url="/api/admin/domain" text={t('domainText')} placeholder="crm.example.com" />}
    </div>
  );
}

function BrandBox({ saved, onSaved }: { saved: Saved; onSaved: () => Promise<void> }) {
  const t = useTranslations('Agency.brand');
  const tBrand = useTranslations('Settings.business.brand');
  const tAgency = useTranslations('Agency');
  const { refreshProfile } = useAuth();
  const router = useRouter();
  const [name, setName] = useState(saved.name);
  const [logo, setLogo] = useState(saved.logo);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  async function save() {
    setBusy(true);
    const { ok, data } = await postJson('/api/admin/brand', { name, logo }, 'PUT').catch(() => ({ ok: false, data: {} as { error?: string } }));
    if (!ok) toast.error(data.error ?? tAgency('actionFailed'));
    else {
      toast.success(t('saved'));
      await Promise.all([onSaved(), refreshProfile()]);
      router.refresh();
    }
    setBusy(false);
  }
  async function pick(input: HTMLInputElement) {
    const chosen = input.files?.[0];
    input.value = '';
    if (!chosen) return;
    await logoFromFile(chosen).then(setLogo, () => toast.error(tBrand('badFile')));
  }

  return (
    <Box title={t('nameAndLogo')}>
      <div className="flex flex-wrap items-center gap-3">
        <BrandLogo logo={logo} className="size-14" />
        <input ref={file} type="file" hidden aria-label={tBrand('upload')} accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => void pick(e.target)} />
        <Button type="button" variant="outline" className="h-10" onClick={() => file.current?.click()}><Upload /> {tBrand('upload')}</Button>
        {logo && <Button type="button" variant="ghost" className="h-10" onClick={() => setLogo(null)}>{tBrand('remove')}</Button>}
      </div>
      <div className="space-y-2">
        <Label htmlFor="agency-brand">{tBrand('name')}</Label>
        <Input id="agency-brand" className="h-10" value={name} maxLength={BRAND_NAME_MAX} placeholder={DEFAULT_BRAND_NAME} onChange={(e) => setName(e.target.value)} />
      </div>
      <Button className="h-10" disabled={busy || (name.trim() === saved.name && logo === saved.logo)} onClick={() => void save()}>
        {busy && <Loader2 className="animate-spin" />}
        {tAgency('setup.save')}
      </Button>
    </Box>
  );
}
