'use client'

import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { safeReferralUrl } from '@/lib/contacts/referral-source'
import type { Answer } from '@/lib/meta-pages/lead'
import { createClient } from '@/lib/supabase/client'

interface FormLead {
  id: string
  form_name: string | null
  answers: Answer[]
  lead_at: string
  /** Only from a landing page. */
  web: { url: string | null; consent: string } | null
}

/** "what_is_your_budget?" is how Meta names a question. */
const question = (name: string) => {
  const words = name.replaceAll('_', ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** What this person wrote in Meta lead forms and landing pages. Nothing when there is no form. */
export function FormAnswers({ contactId, className }: { contactId: string; className?: string }) {
  const t = useTranslations('Contacts.formAnswers')
  const format = useFormatter()
  const [leads, setLeads] = useState<{ contactId: string; rows: FormLead[] } | null>(null)

  useEffect(() => {
    void createClient()
      .from('form_leads').select('id, form_name, answers, lead_at, web').eq('contact_id', contactId)
      .order('lead_at', { ascending: false }).limit(5)
      .then(({ data }) => setLeads({ contactId, rows: (data ?? []) as unknown as FormLead[] }))
  }, [contactId])

  if (leads?.contactId !== contactId || !leads.rows.length) return null
  return (
    <section aria-label={t('title')} className={className}>
      <p className="px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('title')}</p>
      {leads.rows.map((lead) => (
        <div key={lead.id} className="mt-2 px-1">
          <p className="text-xs text-muted-foreground">
            {[lead.form_name, format.dateTime(new Date(lead.lead_at), { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(', ')}
          </p>
          <dl className="mt-1.5 space-y-1.5 text-sm">
            {lead.answers.map((answer, i) => (
              <div key={i}>
                <dt className="text-xs text-muted-foreground">{question(answer.name)}</dt>
                <dd className="break-words text-foreground">{answer.value}</dd>
              </div>
            ))}
          </dl>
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
