'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { cn } from '@/lib/utils'

/** Tabs that are pages of their own, with an optional button beside them. */
export function PageTabs({
  label,
  tabs,
  children,
}: {
  label: string
  tabs: { href: string; name: string }[]
  children?: ReactNode
}) {
  const pathname = usePathname()
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-border">
      <nav aria-label={label} className="-mb-px flex max-w-full gap-6 overflow-x-auto [scrollbar-width:none]">
        {tabs.map(({ href, name }) => {
          const active = pathname === href
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'border-b-2 py-2.5 text-sm font-medium whitespace-nowrap',
                active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {name}
            </Link>
          )
        })}
      </nav>
      {children ? <div className="flex flex-wrap items-center gap-2 pb-2">{children}</div> : null}
    </div>
  )
}
