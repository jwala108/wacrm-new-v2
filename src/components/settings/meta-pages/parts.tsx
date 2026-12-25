'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { CircleAlert, Check, ChevronLeft, ChevronRight, Clock, type LucideIcon } from 'lucide-react'

import { Chip, Pick } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { canTakeLeads, memberName, useMembers } from '@/hooks/use-members'
import type { MetaPage } from '@/lib/meta-pages/pages'
import type { GiveTo } from '@/lib/meta-pages/rules'
import { cn } from '@/lib/utils'

/** One Page the token has; the rest is there once something was switched on. */
export type Page = { page_id: string; name: string } & Partial<MetaPage>
export type SavePage = (values: Partial<MetaPage>) => Promise<boolean>

export async function ask(url: string, method = 'GET', body?: unknown) {
  const response = await fetch(url, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  }).catch(() => null)
  const answer = (await response?.json().catch(() => null)) ?? {}
  return { ok: response?.ok ?? false, answer }
}

/** A setting: what it is on the left, its control on the right. */
export function SettingRow({ title, text, children, className }: { title: string; text?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-border px-5 py-4 first:border-t-0', className)}>
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm font-medium">{title}</p>
        {text && <p className="max-w-[62ch] text-sm text-muted-foreground">{text}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

export function SwitchRow({ title, text, on, busy, onChange, className }: {
  title: string; text?: string; on: boolean; busy?: boolean; onChange: (on: boolean) => void; className?: string
}) {
  return (
    <label className={cn('flex items-center justify-between gap-6 border-t border-border px-5 py-4 first:border-t-0', className)}>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        {text && <span className="block max-w-[62ch] text-sm text-muted-foreground">{text}</span>}
      </span>
      <Switch checked={on} disabled={busy} onCheckedChange={onChange} aria-label={title} />
    </label>
  )
}

/** The same inside a sheet, where the room around it is the sheet's. */
export function SwitchLine(props: Parameters<typeof SwitchRow>[0]) {
  return <SwitchRow {...props} className="border-0 p-0" />
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-sm text-muted-foreground">{hint}</span>}
    </label>
  )
}

export function Two({ children }: { children: ReactNode }) {
  return <div className="grid items-start gap-4 sm:grid-cols-2">{children}</div>
}

export function Problem({ title, reason }: { title: string; reason: string }) {
  return (
    <p role="alert" className="text-sm text-[#b42828] dark:text-status-critical">
      {title} <span className="text-muted-foreground">{reason}</span>
    </p>
  )
}

const DOT = { good: 'bg-emerald-500', warn: 'bg-amber-500', off: 'bg-muted-foreground/40' }
export type DotTone = keyof typeof DOT

export function Dot({ tone, label }: { tone: DotTone; label: string }) {
  return <span role="img" aria-label={label} title={label} className={cn('inline-block size-2 shrink-0 rounded-full', DOT[tone])} />
}

const STEP = {
  ok: { Icon: Check, tone: 'text-emerald-600 dark:text-emerald-400' },
  no: { Icon: CircleAlert, tone: 'text-[#b42828] dark:text-status-critical' },
  wait: { Icon: Clock, tone: 'text-muted-foreground' },
}
export interface StepLine { state: keyof typeof STEP; title: string; text?: ReactNode }

export function Steps({ steps }: { steps: StepLine[] }) {
  return (
    <ul className="space-y-3.5">
      {steps.map(({ state, title, text }, i) => {
        const { Icon, tone } = STEP[state]
        return (
          <li key={i} className="flex gap-3">
            <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone)} />
            <span className="min-w-0">
              <span className="block text-sm">{title}</span>
              {text && <span className="block break-words text-sm text-muted-foreground">{text}</span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** A sheet with its own head, a body that scrolls, and buttons that stay in view. */
export function SideSheet({ title, sub, aside, footer, children, onClose }: {
  title: string; sub?: ReactNode; aside?: ReactNode; footer?: ReactNode; children: ReactNode; onClose: () => void
}) {
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <div className="flex items-center gap-4 border-b border-border py-4 pr-14 pl-5">
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate text-base font-semibold">{title}</SheetTitle>
            {sub && <SheetDescription>{sub}</SheetDescription>}
          </div>
          {aside}
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </SheetContent>
    </Sheet>
  )
}

/** One line of a list that opens something, with room for a switch beside it. */
export function OpenRow({ title, text, off, aside, onOpen, children }: {
  title: ReactNode; text: ReactNode; off?: boolean; aside?: ReactNode; onOpen: () => void; children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-4 border-t border-border pr-5 transition-colors hover:bg-muted/50">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 py-3.5 pl-5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span className={cn('min-w-0 flex-1', off && 'opacity-60')}>
          <span className="block truncate text-sm font-medium">{title}</span>
          <span className="block text-sm text-muted-foreground">{text}</span>
        </span>
        {aside && <span className="shrink-0 text-sm text-muted-foreground">{aside}</span>}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {children}
    </div>
  )
}

export function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 pt-5 pb-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  )
}

/** Who a lead or a chat goes to: the sharing rules, one person, several in turns, or nobody. */
export function GiveToPick({ label, value, disabled, onChange }: {
  label: string; value: GiveTo; disabled?: boolean; onChange: (next: GiveTo) => void
}) {
  const t = useTranslations('Settings.metaPages.giveTo')
  const members = useMembers().filter((m) => canTakeLeads(m) || value.people.includes(m.user_id))
  return (
    <div className="space-y-2.5">
      <Pick
        aria-label={label}
        className="w-full"
        disabled={disabled}
        value={value.kind === 'person' ? value.people[0] : value.kind}
        onChange={(e) => {
          const kind = e.target.value
          onChange(kind === 'rules' || kind === 'turns' || kind === 'nobody' ? { kind, people: [] } : { kind: 'person', people: [kind] })
        }}
      >
        <option value="rules">{t('rules')}</option>
        {members.map((m) => <option key={m.user_id} value={m.user_id}>{memberName(m)}</option>)}
        {members.length > 1 && <option value="turns">{t('turns')}</option>}
        <option value="nobody">{t('nobody')}</option>
      </Pick>
      {value.kind === 'turns' && (
        <>
          <div role="group" aria-label={t('who')} className="flex flex-wrap gap-2">
            {members.map((m) => {
              const on = value.people.includes(m.user_id)
              return (
                <Chip key={m.user_id} pressed={on} disabled={disabled}
                  onClick={() => onChange({ kind: 'turns', people: on ? value.people.filter((id) => id !== m.user_id) : [...value.people, m.user_id] })}>
                  {memberName(m)}
                </Chip>
              )
            })}
          </div>
          {!value.people.length && <p className="text-sm text-amber-700 dark:text-amber-300">{t('whoMissing')}</p>}
        </>
      )}
    </div>
  )
}

/** Chosen in turns, but nobody yet. */
export const giveToReady = (to: GiveTo) => to.kind !== 'turns' || to.people.length > 0

/** A group of boxes on the first page of these settings. */
export function Boxes({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {text && <p className="text-sm text-muted-foreground">{text}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  )
}

/** One thing to set: what it is, and how it stands now. Opens its own page. */
export function OpenBox({ icon: Icon, title, text, tone, wide, disabled, onOpen }: {
  icon: LucideIcon; title: string; text: ReactNode; tone?: DotTone; wide?: boolean; disabled?: boolean; onOpen: () => void
}) {
  return (
    <button type="button" disabled={disabled} onClick={onOpen}
      className={cn('flex min-h-20 min-w-0 items-center gap-3.5 rounded-xl border border-border bg-card p-4 text-left transition-colors outline-none hover:border-primary/50 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60', wide && 'sm:col-span-2')}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon aria-hidden className="size-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          {tone && <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[tone])} />}
          <span className="line-clamp-2 min-w-0 break-words">{text}</span>
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

/** What a box opens: its own page with the way back on top. */
export function SubPage({ title, text, back, onBack, children }: { title: string; text?: string; back: string; onBack: () => void; children: ReactNode }) {
  return (
    <section className="animate-in space-y-5 duration-200 fade-in-50">
      <div className="space-y-2">
        <Button variant="ghost" className="-ml-2.5 text-muted-foreground" onClick={onBack}><ChevronLeft />{back}</Button>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {text && <p className="max-w-[62ch] text-sm text-muted-foreground">{text}</p>}
      </div>
      {children}
    </section>
  )
}

export function Card({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-xl border border-border bg-card [&>*:first-child]:border-t-0">{children}</div>
}
