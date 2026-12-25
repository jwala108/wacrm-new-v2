'use client'

import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { LeadSourceIcon } from '@/components/contacts/lead-source-icon'
import { safeReferralUrl } from '@/lib/contacts/referral-source'
import type { LeadSource } from '@/lib/contacts/lead-source'
import type { Answer } from '@/lib/meta-pages/lead'
import { readRules } from '@/lib/meta-pages/rules'
import { createClient } from '@/lib/supabase/client'

interface FormLead {
  id: string
  form_name: string | null
  answers: Answer[]
  lead_at: string
  form_id: string
  ad_name: string | null
  /** Meta's words: fb, ig. */
  platform: string | null
  source: LeadSource
  /** Only from a landing page. */
  web: { url: string | null; consent: string } | null
  contacts: { lead_source: LeadSource; ctwa_clid_at: string | null }
}

interface Form { form_id: string; questions: { key: string; label: string }[]; rules: unknown }

/** "what_is_your_budget?" is how Meta names a question. */
const question = (name: string) => {
  const words = name.replaceAll('_', ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** What this person wrote in Meta lead forms and landing pages. Nothing when there is no form. */
export function FormAnswers({ contactId, className }: { contactId: string; className?: string }) {
  const t = useTranslations('Contacts.formAnswers')
  const tSource = useTranslations('Contacts.sources')
  const format = useFormatter()
  const [leads, setLeads] = useState<{ contactId: string; rows: FormLead[]; forms: Form[] } | null>(null)

  useEffect(() => {
    void (async () => {
      const supabase = createClient()
      const { data } = await supabase
        .from('form_leads').select('id, form_id, form_name, answers, lead_at, source, web, ad_name, platform, contacts(lead_source, ctwa_clid_at)').eq('contact_id', contactId)
        .order('lead_at', { ascending: false }).limit(5)
      const rows = (data ?? []) as unknown as FormLead[]
      const { data: forms } = rows.length
        ? await supabase.from('meta_forms').select('form_id, questions, rules').in('form_id', rows.map((row) => row.form_id))
        : { data: [] }
      setLeads({ contactId, rows, forms: (forms ?? []) as Form[] })
    })()
  }, [contactId])

  if (leads?.contactId !== contactId || !leads.rows.length) return null
  const [newest] = leads.rows
  const formOf = (lead: FormLead) => leads.forms.find((form) => form.form_id === lead.form_id)
  const { lead_source: first, ctwa_clid_at: clickedAt } = newest.contacts
  // An ad clicked after the last form is the newest thing that brought them.
  const latest = clickedAt && Date.parse(clickedAt) > Date.parse(newest.lead_at) ? 'meta' : newest.source
  return (
    <section aria-label={t('title')} className={className}>
      <dl className="mb-3 grid grid-cols-2 gap-2 px-1 text-sm">
        {([['first', first], ['latest', latest]] as const).map(([key, source]) => (
          <div key={key}>
            <dt className="text-xs text-muted-foreground">{t(key)}</dt>
            <dd className="mt-0.5 flex items-center gap-1.5"><LeadSourceIcon source={source} /><span aria-hidden>{tSource(source)}</span></dd>
          </div>
        ))}
      </dl>
      <p className="px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('title')}</p>
      {leads.rows.map((lead) => (
        <div key={lead.id} className="mt-2 px-1">
          <p className="text-xs text-muted-foreground">
            {[lead.form_name, format.dateTime(new Date(lead.lead_at), { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(', ')}
          </p>
          <dl className="mt-1.5 space-y-1.5 text-sm">
            {lead.answers.map((answer, i) => (
              <div key={i}>
                <dt className="text-xs text-muted-foreground">{formOf(lead)?.questions.find((q) => q.key === answer.name)?.label ?? question(answer.name)}</dt>
                <dd className="break-words text-foreground">{answer.value}</dd>
              </div>
            ))}
            {lead.ad_name && (
              <div>
                <dt className="text-xs text-muted-foreground">{t('ad')}</dt>
                <dd className="break-words text-foreground">{lead.ad_name}</dd>
              </div>
            )}
            {lead.platform && (
              <div>
                <dt className="text-xs text-muted-foreground">{t('from')}</dt>
                <dd className="text-foreground">{{ ig: 'Instagram', fb: 'Facebook' }[lead.platform] ?? lead.platform}</dd>
              </div>
            )}
          </dl>
          {lead === newest && lead.source === 'meta' && readRules(formOf(lead)?.rules).ai_reads && (
            <p className="mt-1.5 text-xs text-muted-foreground">{t('aiReads')}</p>
          )}
          {lead.web && <CameThrough web={lead.web} />}
        </div>
      ))}
    </section>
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
      <div>
        <dt className="text-xs text-muted-foreground">{t('consent')}</dt>
        <dd className="break-words text-foreground">{web.consent}</dd>
      </div>
    </dl>
  )
}
