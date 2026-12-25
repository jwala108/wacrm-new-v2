import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { BUTTON_LIMIT, PRIVATE_LIMIT, REPLY_LIMIT, ruleProblem, type RuleValues } from '@/lib/channels/comment-rules'
import { badRequest, withPage } from '@/lib/meta-pages/guard'

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) || null : null)
const texts = (value: unknown, max: number) => (Array.isArray(value) ? value.flatMap((v) => text(v, max) ?? []) : [])

function readRule(body: Record<string, unknown>): RuleValues {
  return {
    is_on: body.is_on !== false,
    words: texts(body.words, 100).slice(0, 50),
    exact: body.exact === true,
    instagram: body.instagram === true,
    facebook: body.facebook === true,
    posts: (Array.isArray(body.posts) ? body.posts as Record<string, unknown>[] : []).slice(0, 50).flatMap((post) =>
      typeof post?.id === 'string' ? [{ id: post.id, text: text(post.text, 100) ?? '', image: text(post.image, 2000) }] : []),
    replies: texts(body.replies, REPLY_LIMIT).slice(0, 10),
    like_it: body.like_it === true,
    private_text: text(body.private_text, body.button_url ? PRIVATE_LIMIT : REPLY_LIMIT),
    button_text: text(body.button_text, BUTTON_LIMIT),
    button_url: text(body.button_url, 2000),
    wait_minutes: [0, 1, 5].includes(body.wait_minutes as number) ? body.wait_minutes as number : 0,
    again: (['post', 'once', 'always'] as const).find((a) => a === body.again) ?? 'post',
    first_only: body.first_only !== false,
    tag_id: text(body.tag_id, 36),
  }
}

/** Makes or changes an automatic answer to comments. With only `is_on` it is a switch. */
export const PUT = (request: Request) => withPage(request, async ({ page, body, account, db }) => {
  const id = typeof body.id === 'string' ? body.id : null
  const { data: old } = id
    ? await db.from('comment_rules').select('*').eq('id', id).eq('account_id', account.accountId).eq('page_id', page.page_id).maybeSingle()
    : { data: null }
  if (id && !old) return badRequest()
  const rule = readRule({ ...old, ...body })
  const problem = ruleProblem(rule)
  if (problem) return NextResponse.json({ error: 'rule', problem }, { status: 400 })
  if (rule.tag_id) {
    const { data: tag } = await db.from('tags').select('id').eq('id', rule.tag_id).eq('account_id', account.accountId).maybeSingle()
    if (!tag) rule.tag_id = null
  }
  const { data, error } = await db.from('comment_rules')
    .upsert({ ...(id ? { id } : {}), account_id: account.accountId, page_id: page.page_id, ...rule }).select('*').single()
  if (error) throw new Error(error.message)
  await logTeam(account.accountId, account.userId, 'Data', 'meta_page')
  return NextResponse.json({ rule: data })
})

export const DELETE = (request: Request) => withPage(request, async ({ page, body, account, db }) => {
  const { error } = await db.from('comment_rules').delete()
    .eq('id', String(body.id)).eq('account_id', account.accountId).eq('page_id', page.page_id)
  if (error) throw new Error(error.message)
  return NextResponse.json({ ok: true })
})
