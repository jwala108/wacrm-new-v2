import { NextResponse } from 'next/server'

import { requireFeature } from '@/lib/features/server';
import { requirePermission, toErrorResponse } from '@/lib/auth/account'
import { csvLine } from '@/lib/contacts/export-csv'
import { filterRpcArgs, filtersFromJson } from '@/lib/contacts/lead-filters'
import { logTeam } from '@/lib/account/log-team'
import type { Contact } from '@/types'

export const maxDuration = 300

const PAGE = 200
// Ids travel in the address of the request, which may not get too long.
const DETAILS_PAGE = 100

interface ExportRow extends Contact {
  contact_tags: { tags: { name: string } | null }[]
  contact_custom_values: { custom_field_id: string; value: string | null }[]
}

/** Contacts as CSV, with the filters of the contacts page. Who may: the "Export contacts" switch. */
export async function POST(request: Request) {
  try {
    const { supabase, userId, accountId } = await requirePermission('export')
    await requireFeature({ supabase, accountId }, 'export')
    const body = (await request.json().catch(() => ({}))) as {
      filters?: unknown
      search?: unknown
      from?: unknown
      before?: unknown
    }
    const time = (value: unknown) =>
      typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null
    const args = filterRpcArgs(
      filtersFromJson(body.filters),
      typeof body.search === 'string' ? body.search : '',
      userId,
      { from: time(body.from), before: time(body.before) },
    )
    const [fields, stages, members] = await Promise.all([
      supabase.from('custom_fields').select('id, field_name').eq('account_id', accountId).order('field_name'),
      supabase.from('lead_stages').select('id, name').eq('account_id', accountId),
      supabase.from('profiles').select('user_id, full_name').eq('account_id', accountId),
    ])
    const failed = fields.error ?? stages.error ?? members.error
    if (failed) throw failed
    const customFields = fields.data ?? []
    const stageName = new Map((stages.data ?? []).map((s) => [s.id as string, s.name as string]))
    const ownerName = new Map((members.data ?? []).map((m) => [m.user_id as string, m.full_name as string]))

    // Fixed before the first page, so that contacts made meanwhile do not
    // push others onto the next page a second time.
    const ids: string[] = []
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase.rpc('list_contacts', {
        ...args,
        p_limit: PAGE,
        p_offset: offset,
      })
      if (error) throw error
      const rows = (data ?? []) as { contact: Contact }[]
      ids.push(...rows.map((r) => r.contact.id))
      if (rows.length < PAGE) break
    }
    const unique = [...new Set(ids)]
    await logTeam(accountId, userId, 'Data', 'exported', { count: unique.length })

    const encoder = new TextEncoder()
    let next = 0
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            // The mark makes Excel read the file as UTF-8. The first five
            // columns are the ones the import reads.
            '\uFEFF' +
              csvLine([
                'phone',
                'name',
                'email',
                'company',
                'tags',
                'lead_source',
                'lead_stage',
                'owner',
                'opted_out',
                'created_at',
                ...customFields.map((f) => f.field_name as string),
              ]),
          ),
        )
      },
      async pull(controller) {
        const page = unique.slice(next, next + DETAILS_PAGE)
        next += DETAILS_PAGE
        if (page.length === 0) {
          controller.close()
          return
        }
        const { data, error } = await supabase
          .from('contacts')
          .select('*, contact_tags(tags(name)), contact_custom_values(custom_field_id, value)')
          .in('id', page)
        if (error) {
          // Breaks the download off: half a file must not look complete.
          controller.error(new Error(error.message))
          return
        }
        const byId = new Map((data as unknown as ExportRow[]).map((c) => [c.id, c]))
        const lines = page.flatMap((id) => {
          const c = byId.get(id)
          if (!c) return []
          const custom = new Map(c.contact_custom_values.map((v) => [v.custom_field_id, v.value]))
          return csvLine([
            c.phone ? `+${c.phone.replace(/\D/g, '')}` : '',
            c.name,
            c.email,
            c.company,
            c.contact_tags.flatMap((t) => (t.tags ? [t.tags.name] : [])).join('; '),
            c.lead_source,
            c.lead_stage_id ? stageName.get(c.lead_stage_id) : '',
            c.owner_id ? ownerName.get(c.owner_id) : '',
            c.opted_out_at ? 'yes' : '',
            c.created_at,
            ...customFields.map((f) => custom.get(f.id as string)),
          ])
        })
        controller.enqueue(encoder.encode(lines.join('')))
      },
    })
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="contacts.csv"',
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
