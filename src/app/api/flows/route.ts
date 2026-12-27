import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requirePermission, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getFlowTemplate } from '@/lib/flows/templates'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * GET /api/flows — list the caller's flows.
 * POST /api/flows — create a new (draft) flow: from the form, from a
 *                   ready-made one, or as a copy of one's own.
 *
 * Available to every authenticated user. The previous per-account
 * beta gate was removed when Flows went to soft-GA; the UI still
 * shows a "Beta" label so users know the surface is young, but the
 * routes themselves are open.
 */

async function requireUser(): Promise<
  | { ok: true; userId: string; supabase: Awaited<ReturnType<typeof createClient>> }
  | { ok: false; status: number; body: { error: string } }
> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { ok: false, status: 401, body: { error: t('common.unauthorized') } }
  }
  return { ok: true, userId: user.id, supabase }
}

export async function GET() {
  const guard = await requireUser()
  if (!guard.ok) {
    return NextResponse.json(guard.body, { status: guard.status })
  }
  const { supabase } = guard

  const { data, error } = await supabase
    .from('flows')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ flows: data ?? [] })
}

export async function POST(request: Request) {
  // Creating a flow is a write — the RLS flows_insert policy requires
  // `agent`, but this route inserts via the service-role client which
  // bypasses RLS, so the role must be enforced here.
  try {
    await requirePermission('automations')
  } catch (err) {
    return toErrorResponse(err)
  }

  const guard = await requireUser()
  if (!guard.ok) {
    return NextResponse.json(guard.body, { status: guard.status })
  }
  const { userId, supabase } = guard

  // Resolve the caller's account_id — `flows.account_id` is NOT NULL
  // post-017, so an INSERT without it trips the not-null constraint
  // even though the admin client below bypasses RLS.
  const { data: profile } = await supabase
    .from('my_membership')
    .select('account_id')
    .eq('user_id', userId)
    .single()
  const accountId = profile?.account_id as string | undefined
  if (!accountId) {
    return NextResponse.json(
      { error: t('common.profileNotLinked') },
      { status: 403 },
    )
  }

  const body = (await request.json().catch(() => null)) as
    | {
        name?: string
        trigger_type?: 'keyword' | 'first_inbound_message'
        trigger_config?: Record<string, unknown>
        entry_node_id?: string | null
        nodes?: NewNode[]
        /** A ready-made flow to start from. */
        template_slug?: string
        /** One of the account's own flows to copy. */
        copy_of?: string
      }
    | null
  if (!body) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }

  let source: NewFlow
  if (body.template_slug) {
    const template = getFlowTemplate(body.template_slug)
    if (!template) {
      return NextResponse.json(
        { error: t('flows.unknownTemplate', { slug: String(body.template_slug) }) },
        { status: 400 },
      )
    }
    source = { ...template }
  } else if (body.copy_of) {
    // The caller's own client: another account's flow is not found.
    const [{ data: flow }, { data: nodes, error: nodesErr }] = await Promise.all([
      supabase
        .from('flows')
        .select('name, description, trigger_type, trigger_config, entry_node_id, fallback_policy')
        .eq('id', body.copy_of)
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase
        .from('flow_nodes')
        .select('node_key, node_type, config, position_x, position_y')
        .eq('flow_id', body.copy_of),
    ])
    if (!flow || nodesErr) {
      return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    }
    source = {
      ...(flow as Omit<NewFlow, 'nodes'>),
      name: t('flows.copyName', { name: flow.name as string }),
      nodes: (nodes ?? []) as NewNode[],
    }
  } else {
    if (!body.name?.trim()) {
      return NextResponse.json({ error: t('flows.nameRequired') }, { status: 400 })
    }
    source = {
      name: body.name.trim(),
      description: null,
      trigger_type: body.trigger_type ?? 'keyword',
      trigger_config: body.trigger_config ?? {},
      entry_node_id: body.entry_node_id ?? null,
      nodes: Array.isArray(body.nodes) ? body.nodes : [],
    }
  }

  const admin = supabaseAdmin()
  const { data: flow, error: flowErr } = await admin
    .from('flows')
    .insert({
      name: source.name,
      description: source.description,
      trigger_type: source.trigger_type,
      trigger_config: source.trigger_config,
      entry_node_id: source.entry_node_id,
      ...(source.fallback_policy ? { fallback_policy: source.fallback_policy } : {}),
      user_id: userId,
      account_id: accountId,
      status: 'draft',
    })
    .select()
    .single()
  if (flowErr || !flow) {
    return NextResponse.json(
      { error: flowErr?.message ?? t('flows.insertFailed') },
      { status: 500 },
    )
  }
  if (source.nodes.length > 0) {
    const { error: nodesErr } = await admin.from('flow_nodes').insert(
      source.nodes.map((n) => ({
        flow_id: flow.id,
        node_key: n.node_key,
        node_type: n.node_type,
        config: n.config,
        position_x: n.position_x ?? 0,
        position_y: n.position_y ?? 0,
      })),
    )
    if (nodesErr) {
      // No half-made flow in the list.
      await admin.from('flows').delete().eq('id', flow.id)
      return NextResponse.json({ error: nodesErr.message }, { status: 500 })
    }
  }
  return NextResponse.json({ flow }, { status: 201 })
}

interface NewNode {
  node_key: string
  node_type: string
  config: unknown
  position_x?: number
  position_y?: number
}

interface NewFlow {
  name: string
  description: string | null
  trigger_type: string
  trigger_config: unknown
  entry_node_id: string | null
  fallback_policy?: unknown
  nodes: NewNode[]
}
