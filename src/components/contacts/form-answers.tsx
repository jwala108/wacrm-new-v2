'use client'

import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { Fold } from '@/components/leads/panel-parts'
import { safeReferralUrl } from '@/lib/contacts/referral-source'
import { questionText, type Answer } from '@/lib/meta-pages/lead'
import { readRules } from '@/lib/meta-pages/rules'
import { createClient } from '@/lib/supabase/client'

export interface FormLead {
  id: string
  form_id: string
  form_name: string | null
  /** With the question as people saw it. */
  answers: (Answer & { label?: string })[]
  lead_at: string
  ad_name: string | null
  /** Meta's words: fb, ig. */
  platform: string | null
  source: string
  /** 'landing' for our own pages. */
  page_id: string
  /** Only from a landing page. */
  web: { url?: string | null; consent?: string; google?: string | null } | null
  /** The AI agent reads this form too. */
  aiReads: boolean
}

/** The forms somebody filled in, the newest first, with the questions as people saw them. */
export async function loadFormLeads(contactId: string, limit: number): Promise<FormLead[] | null> {
  const db = createClient()
  const { data } = await db.from('form_leads').select('id, form_id, form_name, answers, lead_at, ad_name, platform, source, page_id, web')
    .eq('contact_id', contactId).order('lead_at', { ascending: false }).limit(limit)
  if (!data?.length) return data && []
  const { data: forms } = await db.from('meta_forms').select('form_id, questions, rules').in('form_id', data.map((lead) => lead.form_id))
  return (data as unknown as FormLead[]).map((lead) => {
    const form = forms?.find((f) => f.form_id === lead.form_id)
    const label = (key: string) => (form?.questions as { key: string; label: string }[] | undefined)?.find((q) => q.key === key)?.label
    return {
      ...lead,
      answers: lead.answers.map((a) => ({ ...a, label: label(a.name) ?? questionText(a.name) })),
      aiReads: Boolean(form && readRules(form.rules).ai_reads),
    }
  })
}

/** What this person wrote in Meta lead forms and landing pages. Nothing when there is no form. */
export function FormAnswers({ contactId, version, open, onToggle }: { contactId: string; version: number; open: boolean; onToggle: () => void }) {
  const t = useTranslations('Contacts.formAnswers')
  const format = useFormatter()
  const [leads, setLeads] = useState<{ contactId: string; rows: FormLead[] } | null>(null)

  useEffect(() => {
    void loadFormLeads(contactId, 5).then((rows) => setLeads({ contactId, rows: rows ?? [] }))
  }, [contactId, version])

  if (leads?.contactId !== contactId || !leads.rows.length) return null
  return (
    <Fold title={t('title')} hint={leads.rows[0].form_name} open={open} onToggle={onToggle}>
      {leads.rows.map((lead) => (
        <div key={lead.id} className="border-border not-first:border-t not-first:pt-3">
          <p className="text-xs text-muted-foreground">
            {[lead.form_name, format.dateTime(new Date(lead.lead_at), { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(', ')}
          </p>
          <Answers lead={lead} />
        </div>
      ))}
    </Fold>
  )
}

export function Answers({ lead }: { lead: Pick<FormLead, 'answers' | 'web' | 'ad_name' | 'platform' | 'aiReads'> }) {
  const t = useTranslations('Contacts.formAnswers')
  const rows: FormLead['answers'] = [
    ...lead.answers,
    ...(lead.ad_name ? [{ name: t('ad'), value: lead.ad_name }] : []),
    ...(lead.platform ? [{ name: t('from'), value: { ig: 'Instagram', fb: 'Facebook' }[lead.platform] ?? lead.platform }] : []),
  ]
  return (
    <>
      <dl className="mt-1.5 space-y-1.5 text-sm">
        {rows.map((row, i) => (
          <div key={i}>
            <dt className="text-xs text-muted-foreground">{row.label ?? row.name}</dt>
            <dd className="break-words text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
      {lead.aiReads && <p className="mt-1.5 text-xs text-muted-foreground">{t('aiReads')}</p>}
      {lead.web && <CameThrough web={lead.web} />}
    </>
  )
}

/** The landing page, the campaign in its link, and the line the person agreed to. */
function CameThrough({ web }: { web: NonNullable<FormLead['web']> }) {
  const t = useTranslations('Contacts.formAnswers')
  const url = safeReferralUrl(web.url)
  const page = url ? new URL(url) : null
  const campaign = page?.searchParams.get('utm_campaign')
  return (
    <dl className="mt-1.5 space-y-1.5 text-sm">
      {page && (
        <div>
          <dt className="text-xs text-muted-foreground">{t('page')}</dt>
          <dd><a href={page.origin + page.pathname} target="_blank" rel="noopener noreferrer" className="break-all text-foreground underline underline-offset-2 hover:text-primary">{page.host + page.pathname}</a></dd>
        </div>
      )}
      {campaign && (
        <div>
          <dt className="text-xs text-muted-foreground">{t('campaign')}</dt>
          <dd className="break-words text-foreground">{campaign}</dd>
        </div>
      )}
      {web.consent && (
        <div>
          <dt className="text-xs text-muted-foreground">{t('consent')}</dt>
          <dd className="break-words text-foreground">{web.consent}</dd>
        </div>
      )}
    </dl>
  )
}
