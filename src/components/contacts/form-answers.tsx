'use client'

import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import type { Answer } from '@/lib/meta-pages/lead'
import { createClient } from '@/lib/supabase/client'

interface FormLead { id: string; form_name: string | null; answers: Answer[]; lead_at: string }

/** "what_is_your_budget?" is how Meta names a question. */
const question = (name: string) => {
  const words = name.replaceAll('_', ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** What this person wrote in the Meta lead forms. Nothing when there is no form. */
export function FormAnswers({ contactId, className }: { contactId: string; className?: string }) {
  const t = useTranslations('Contacts.formAnswers')
  const format = useFormatter()
  const [leads, setLeads] = useState<{ contactId: string; rows: FormLead[] } | null>(null)

  useEffect(() => {
    void createClient()
      .from('form_leads').select('id, form_name, answers, lead_at').eq('contact_id', contactId)
      .order('lead_at', { ascending: false }).limit(5)
      .then(({ data }) => setLeads({ contactId, rows: (data ?? []) as FormLead[] }))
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
        </div>
      ))}
    </section>
  )
}
