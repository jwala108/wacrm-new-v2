'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ImageIcon, Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { Chip, Pick } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { BUTTON_LIMIT, PRIVATE_LIMIT, REPLY_LIMIT, ruleProblem, type CommentRule, type RuleValues } from '@/lib/channels/comment-rules'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { ask, Card, Field, OpenRow, SectionHead, SettingRow, SideSheet, SwitchLine, SwitchRow, Two, type Page, type SavePage } from './parts'
import type { Lists } from './use-lists'

const NEW_RULE: RuleValues = {
  is_on: true, words: [], exact: false, instagram: true, facebook: true, posts: [], replies: [''], like_it: false,
  private_text: null, button_text: null, button_url: null, wait_minutes: 0, again: 'post', first_only: true, tag_id: null,
}

function CommentsProblem({ page, onConnection }: { page: Page; onConnection: () => void }) {
  const t = useTranslations('Settings.metaPages.comments')
  if (!page.comments_problem) return null
  return (
    <Card>
      <SettingRow title={t('problem')} text={t('problemText')} className="bg-amber-500/10">
        <Button variant="outline" onClick={onConnection}>{t('seeMissing')}</Button>
      </SettingRow>
    </Card>
  )
}

export function CommentsView({ page, busy, onSave, onConnection }: { page: Page; busy: boolean; onSave: SavePage; onConnection: () => void }) {
  const t = useTranslations('Settings.metaPages.comments')
  return (
    <>
      <CommentsProblem page={page} onConnection={onConnection} />
      <Card><SwitchRow title={t('title')} text={t('text')} on={page.comments_on ?? false} busy={busy} onChange={(comments_on) => void onSave({ comments_on })} /></Card>
    </>
  )
}

/** The answers that go by themselves. They wait while comments are off. */
export function AnswersView({ page, lists, onConnection, onSwitchOn }: { page: Page; lists: Lists | null; onConnection: () => void; onSwitchOn: () => void }) {
  const t = useTranslations('Settings.metaPages.comments')
  const [rules, setRules] = useState<CommentRule[] | null>(null)
  const [counts, setCounts] = useState<Record<string, { answered: number; numbers: number }>>({})
  const [open, setOpen] = useState<CommentRule | 'new' | null>(null)

  const load = useCallback(async () => {
    const db = createClient()
    const [saved, counted] = await Promise.all([
      db.from('comment_rules').select('*').eq('page_id', page.page_id).order('created_at'),
      db.rpc('comment_rule_counts', { p_page_id: page.page_id }),
    ])
    if (saved.data) setRules(saved.data)
    if (counted.data) setCounts(counted.data)
  }, [page.page_id])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  async function switchRule(rule: CommentRule, is_on: boolean) {
    setRules((now) => now!.map((r) => (r.id === rule.id ? { ...r, is_on } : r)))
    const { ok } = await ask('/api/meta-pages/rules', 'PUT', { page_id: page.page_id, id: rule.id, is_on })
    if (!ok) {
      toast.error(t('saveFailed'))
      void load()
    }
  }

  return (
    <>
      <CommentsProblem page={page} onConnection={onConnection} />
      {!page.comments_on && <Card><SettingRow title={t('offTitle')} text={t('offText')}><Button variant="outline" onClick={onSwitchOn}>{t('offOpen')}</Button></SettingRow></Card>}
      <Card>
        <SectionHead title={t('auto')}>
          <Button variant="outline" disabled={!lists || !page.id} onClick={() => setOpen('new')}><Plus />{t('add')}</Button>
        </SectionHead>
        <p className="px-5 pb-4 text-sm text-muted-foreground">{rules?.length ? t('autoText') : t('autoNone')}</p>
        {rules?.map((rule) => (
          <OpenRow
            key={rule.id}
            title={rule.words.join(', ')}
            text={[
              rule.posts.length ? rule.posts.map((post) => post.text || t('postNoText')).join(', ').slice(0, 80) : t('allPosts'),
              t('counts', counts[rule.id] ?? { answered: 0, numbers: 0 }),
            ].join(' · ')}
            off={!rule.is_on}
            onOpen={() => lists && setOpen(rule)}
          >
            <Switch checked={rule.is_on} onCheckedChange={(on) => void switchRule(rule, on)} aria-label={rule.words.join(', ')} />
          </OpenRow>
        ))}
      </Card>
      {open && lists && (
        <RuleSheet page={page} rule={open === 'new' ? null : open} lists={lists} onSaved={() => void load()} onClose={() => setOpen(null)} />
      )}
    </>
  )
}

interface Post { id: string; channel: 'instagram' | 'messenger'; text: string; image: string | null }

function RuleSheet({ page, rule, lists, onSaved, onClose }: {
  page: Page; rule: CommentRule | null; lists: Lists; onSaved: () => void; onClose: () => void
}) {
  const t = useTranslations('Settings.metaPages.rule')
  const [values, setValues] = useState<RuleValues>(rule ? { ...rule, replies: rule.replies.length ? rule.replies : [''] } : NEW_RULE)
  // As typed: "price, " must stay while the next word is written.
  const [words, setWords] = useState(values.words.join(', '))
  const [posts, setPosts] = useState<Post[] | null>(null)
  const [postsFailed, setPostsFailed] = useState(false)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (next: Partial<RuleValues>) => setValues((now) => ({ ...now, ...next }))
  const clean: RuleValues = {
    ...values,
    words: words.split(',').map((w) => w.trim()).filter(Boolean),
    replies: values.replies.map((r) => r.trim()).filter(Boolean),
    private_text: values.private_text?.trim() || null,
    button_text: values.button_text?.trim() || null,
    button_url: values.button_url?.trim() || null,
  }
  const problem = ruleProblem(clean)

  useEffect(() => {
    void ask(`/api/meta-pages/posts?page_id=${page.page_id}`).then(({ ok, answer }) => {
      if (ok) setPosts(answer.posts)
      else setPostsFailed(true)
    })
  }, [page.page_id])

  // Chosen before and too old for the list now: still shown, so it can be taken off.
  const shown = [...values.posts.filter((post) => !posts?.some((p) => p.id === post.id)), ...(posts ?? []).filter((post) =>
    post.channel === 'instagram' ? values.instagram : values.facebook)]

  async function save() {
    setTried(true)
    if (problem) return
    setBusy(true)
    const { ok } = await ask('/api/meta-pages/rules', 'PUT', { page_id: page.page_id, ...clean, ...(rule ? { id: rule.id } : {}) })
    setBusy(false)
    if (!ok) return toast.error(t('failed'))
    onSaved()
    onClose()
  }

  async function remove() {
    setBusy(true)
    const { ok } = await ask('/api/meta-pages/rules', 'DELETE', { page_id: page.page_id, id: rule!.id })
    setBusy(false)
    if (!ok) return toast.error(t('failed'))
    onSaved()
    onClose()
  }

  return (
    <SideSheet title={t('title')} onClose={onClose} footer={
      <>
        {rule && <Button variant="ghost" className="mr-auto text-[#b42828] dark:text-status-critical" disabled={busy} onClick={() => void remove()}>{t('delete')}</Button>}
        {tried && problem && <p role="alert" className="basis-full text-right text-sm text-[#b42828] sm:basis-auto dark:text-status-critical">{t(`problem.${problem}`)}</p>}
        <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
        <Button disabled={busy} onClick={() => void save()}>{busy && <Loader2 className="animate-spin" />}{t('save')}</Button>
      </>
    }>
      <Field label={t('words')} hint={t('wordsHint')}>
        <Input value={words} placeholder={t('wordsExample')} onChange={(e) => setWords(e.target.value)} />
      </Field>
      <Field label={t('match')}>
        <Pick className="w-full" value={values.exact ? 'is' : 'has'} onChange={(e) => set({ exact: e.target.value === 'is' })}>
          <option value="has">{t('has')}</option>
          <option value="is">{t('is')}</option>
        </Pick>
      </Field>
      <div className="space-y-1.5">
        <span className="block text-sm font-medium">{t('on')}</span>
        <div role="group" aria-label={t('on')} className="flex gap-2">
          <Chip pressed={values.instagram} onClick={() => set({ instagram: !values.instagram })}>Instagram</Chip>
          <Chip pressed={values.facebook} onClick={() => set({ facebook: !values.facebook })}>Facebook</Chip>
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="font-medium">{t('posts')}</span>
          <span className="text-muted-foreground">{t('postsChosen', { count: values.posts.length })}</span>
        </div>
        {postsFailed ? <p className="text-sm text-muted-foreground">{t('postsFailed')}</p>
          : !posts ? <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t('postsLoading')} />
            : !shown.length ? <p className="text-sm text-muted-foreground">{t('postsNone')}</p> : (
              <div role="group" aria-label={t('posts')} className="grid max-h-80 grid-cols-3 gap-2.5 overflow-y-auto sm:grid-cols-4">
                {shown.map((post) => {
                  const on = values.posts.some((p) => p.id === post.id)
                  return (
                    <button key={post.id} type="button" aria-pressed={on} title={post.text}
                      onClick={() => set({ posts: on ? values.posts.filter((p) => p.id !== post.id) : [...values.posts, { id: post.id, text: post.text, image: post.image }] })}
                      className={cn('overflow-hidden rounded-lg border-2 text-left', on ? 'border-primary' : 'border-transparent bg-muted')}>
                      <PostPicture image={post.image} />
                      <span className="block truncate px-1.5 py-1 text-xs">{post.text || t('postNoText')}</span>
                    </button>
                  )
                })}
              </div>
            )}
      </div>
      <div className="space-y-2.5">
        <span className="block text-sm font-medium">{t('under')}</span>
        {values.replies.map((reply, i) => (
          <div key={i} className="flex items-start gap-2">
            <Textarea aria-label={t('underNumber', { number: i + 1 })} rows={2} maxLength={REPLY_LIMIT} value={reply}
              onChange={(e) => set({ replies: values.replies.map((r, at) => (at === i ? e.target.value : r)) })} />
            {values.replies.length > 1 && (
              <Button variant="ghost" size="icon" aria-label={t('removeReply')} onClick={() => set({ replies: values.replies.filter((_, at) => at !== i) })}><Trash2 /></Button>
            )}
          </div>
        ))}
        {values.replies.length < 10 && <Button variant="link" className="h-auto p-0" onClick={() => set({ replies: [...values.replies, ''] })}>{t('addReply')}</Button>}
        {values.replies.length > 1 && <p className="text-sm text-muted-foreground">{t('repliesHint')}</p>}
      </div>
      <SwitchLine title={t('like')} text={t('likeText')} on={values.like_it} onChange={(like_it) => set({ like_it })} />
      <Field label={t('private')} hint={t('privateHint')}>
        <Textarea rows={3} maxLength={values.button_text ? PRIVATE_LIMIT : REPLY_LIMIT} value={values.private_text ?? ''} onChange={(e) => set({ private_text: e.target.value })} />
      </Field>
      <Two>
        <Field label={t('button')}><Input value={values.button_text ?? ''} maxLength={BUTTON_LIMIT} placeholder={t('noButton')} onChange={(e) => set({ button_text: e.target.value })} /></Field>
        <Field label={t('link')}><Input type="url" value={values.button_url ?? ''} placeholder="https://" onChange={(e) => set({ button_url: e.target.value })} /></Field>
      </Two>
      <Two>
        <Field label={t('when')}>
          <Pick className="w-full" value={values.wait_minutes} onChange={(e) => set({ wait_minutes: Number(e.target.value) })}>
            {[0, 1, 5].map((minutes) => <option key={minutes} value={minutes}>{t('wait', { minutes })}</option>)}
          </Pick>
        </Field>
        <Field label={t('again')}>
          <Pick className="w-full" value={values.again} onChange={(e) => set({ again: e.target.value as RuleValues['again'] })}>
            {(['post', 'once', 'always'] as const).map((again) => <option key={again} value={again}>{t(`againIs.${again}`)}</option>)}
          </Pick>
        </Field>
      </Two>
      <SwitchLine title={t('firstOnly')} on={values.first_only} onChange={(first_only) => set({ first_only })} />
      <Field label={t('tag')}>
        <Pick className="w-full" value={values.tag_id ?? ''} onChange={(e) => set({ tag_id: e.target.value || null })}>
          <option value="">{t('noTag')}</option>
          {lists.tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
        </Pick>
      </Field>
    </SideSheet>
  )
}

/** Meta's picture links end after some weeks: then a plain square. */
function PostPicture({ image }: { image: string | null }) {
  const [broken, setBroken] = useState(false)
  return image && !broken ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={image} alt="" loading="lazy" onError={() => setBroken(true)} className="aspect-square w-full object-cover" />
  ) : (
    <span className="grid aspect-square w-full place-items-center bg-muted text-muted-foreground"><ImageIcon aria-hidden className="size-6" /></span>
  )
}
