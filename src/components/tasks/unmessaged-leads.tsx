"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { CircleCheck, Loader2, Phone, Send } from "lucide-react";
import { toast } from "sonner";

import { ContactDetailView } from "@/components/contacts/contact-detail-view";
import { Chip, Pick } from "@/components/drip/parts";
import { TemplatePicker, type TemplateSendValues } from "@/components/inbox/template-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCan } from "@/hooks/use-can";
import { isSale } from "@/lib/ai/stage-rules";
import { saveChosenContacts } from "@/lib/broadcast-audience";
import { putLeadStage } from "@/lib/capi/client";
import type { LeadSource } from "@/lib/contacts/lead-source";
import { sendContactTemplate } from "@/lib/inbox/contact-template-send";
import { createClient } from "@/lib/supabase/client";
import type { LeadStage, MessageTemplate } from "@/types";

const REASONS = ["wrong_number", "no_whatsapp", "not_interested", "other"] as const;
type Why = "bad_number" | "no_whatsapp" | "limit" | "failed" | "not_arrived" | "no_consent" | "none";

interface Lead {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  created_at: string;
  lead_stage_id: string | null;
  why: Why | null;
  problem: string | null;
  /** The id of the form, or contacts.lead_source when there is none. */
  source: string;
  form_name: string | null;
  owner: string | null;
  cleared_at: string | null;
  cleared_name: string | null;
  cleared_why: (typeof REASONS)[number] | null;
}

/** The answer of unmessaged_leads() (migration 135). */
interface Answer {
  total: number;
  todo: number;
  on_way: number;
  whys: Partial<Record<Why, number>>;
  sources: { key: string; name: string | null; count: number }[];
  ids: string[];
  rows: Lead[];
}

const PAGE = 50;
const AT_ONCE = 4;

/** Every lead that no message has reached, until somebody deals with it. */
export function UnmessagedLeads({ source: startSource, onCount }: { source: string; onCount: (count: number) => void }) {
  const t = useTranslations("Tasks.unmessaged");
  const tSource = useTranslations("Contacts.sources");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const router = useRouter();
  const isAdmin = useCan("edit-settings");
  const canWork = useCan("send-messages");
  const canBroadcast = useCan("campaigns");

  const [mine, setMine] = useState(false);
  const [done, setDone] = useState(false);
  const [source, setSource] = useState(startSource);
  const [why, setWhy] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [stages, setStages] = useState<LeadStage[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [contactId, setContactId] = useState<string | null>(null);
  const [sendTo, setSendTo] = useState<Lead | null>(null);
  const [asking, setAsking] = useState<{ ids: string[]; stage: LeadStage } | null>(null);

  const asked = useRef(0);

  const load = useCallback(async () => {
    const turn = ++asked.current;
    const { data, error } = await createClient().rpc("unmessaged_leads", {
      p_mine: mine, p_done: done, p_search: search, p_source: source || null, p_why: done ? null : why || null, p_limit: limit,
    });
    // The filters changed meanwhile: a newer answer is on its way.
    if (turn !== asked.current) return;
    if (error) return void toast.error(t("loadFailed"));
    const next = data as Answer;
    setAnswer(next);
    // Whoever left the list is no longer chosen.
    setChosen((was) => new Set(next.ids.filter((id) => was.has(id))));
    onCount(next.todo);
  }, [mine, done, search, source, why, limit, onCount, t]);

  useEffect(() => {
    const first = setTimeout(() => void load(), search ? 300 : 0);
    // Messages arrive while the page is open.
    const again = setInterval(() => void load(), 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [load, search]);

  useEffect(() => {
    void createClient().from("lead_stages").select("*").order("position").then(({ data }) => setStages((data as LeadStage[] | null) ?? []));
  }, []);

  async function mark(ids: string[], stage: LeadStage, reason: (typeof REASONS)[number] | null) {
    setAsking(null);
    setBusy(true);
    const queue = [...ids];
    const marked: string[] = [];
    let failed = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        const result = await putLeadStage(id, { stage_id: stage.id, ...(ids.length > 1 ? { confirmed: true } : {}) }, {
          confirmText: (event) => t("confirmEvent", { event }), failMessage: t("stageFailed"),
        }).catch(() => "failed" as const);
        if (result === "failed") failed++;
        else if (result !== "cancelled") marked.push(id);
      }
    }));
    // Also for a lead that was at this stage already: somebody has looked at it.
    const { error } = marked.length ? await createClient().rpc("clear_unmessaged", { p_contact_ids: marked, p_why: reason }) : { error: null };
    setBusy(false);
    if (failed || error) toast.error(t("stageFailed"));
    else if (marked.length) toast.success(t("marked", { count: marked.length, stage: stage.name }));
    void load();
  }

  function pickStage(ids: string[], stageId: string) {
    const stage = stages.find((s) => s.id === stageId);
    if (!stage) return;
    if (stage.kind === "closed" && !isSale(stage)) setAsking({ ids, stage });
    else if (ids.length === 1 || window.confirm(t("confirmMany", { count: ids.length, stage: stage.name }))) void mark(ids, stage, null);
  }

  async function putBack(id: string) {
    const { error } = await createClient().rpc("clear_unmessaged", { p_contact_ids: [id], p_back: true });
    if (error) toast.error(t("stageFailed"));
    void load();
  }

  async function send(template: MessageTemplate, values: TemplateSendValues) {
    const to = sendTo!;
    const toastId = toast.loading(t("sending"));
    const result = await sendContactTemplate(to.id, template, values).catch(() => null);
    if (result?.ok) toast.success(t("sent", { name: to.name || to.phone }), { id: toastId });
    else toast.error(t("sendFailed", { reason: result?.reason ?? "" }), { id: toastId });
    void load();
  }

  const nameOf = (key: string, name: string | null) => name ?? (tSource.has(key as LeadSource) ? tSource(key as LeadSource) : key);
  const stagePick = (ids: string[], label: string) => (
    <Pick aria-label={label} disabled={busy} value="" onChange={(e) => pickStage(ids, e.target.value)}>
      <option value="">{t("setStage")}</option>
      {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </Pick>
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("text")}</p>
      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && (
          <>
            <Chip pressed={!mine} onClick={() => setMine(false)}>{t("all")}</Chip>
            <Chip pressed={mine} onClick={() => setMine(true)}>{t("mine")}</Chip>
          </>
        )}
        <Chip pressed={done} className="ml-auto" onClick={() => {
          setAnswer(null);
          setDone((v) => !v);
        }}>{t("done")}</Chip>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-9" />
        <Pick aria-label={t("source")} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">{t("allSources")}</option>
          {source && !answer?.sources.some((s) => s.key === source) && <option value={source}>{nameOf(source, null)}</option>}
          {answer?.sources.map((s) => <option key={s.key} value={s.key}>{nameOf(s.key, s.name)} ({s.count})</option>)}
        </Pick>
        {!done && (
          <Pick aria-label={t("reason")} value={why} onChange={(e) => setWhy(e.target.value)}>
            <option value="">{t("allReasons")}</option>
            {(Object.keys(answer?.whys ?? {}) as Why[]).map((w) => <option key={w} value={w}>{t(`why.${w}`)} ({answer!.whys[w]})</option>)}
          </Pick>
        )}
      </div>

      {!answer ? (
        <Loader2 className="mx-auto my-10 size-6 animate-spin text-primary" aria-label={t("loading")} />
      ) : answer.rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
          <CircleCheck className="size-8 text-emerald-600 dark:text-emerald-400" />
          {done ? t("noneDone") : source || why || search ? t("noMatch") : t("none")}
        </div>
      ) : done ? (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {answer.rows.map((lead) => (
            <li key={lead.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <LeadName lead={lead} onOpen={setContactId} />
                <p className="text-sm text-muted-foreground">
                  {[
                    stages.find((s) => s.id === lead.lead_stage_id)?.name,
                    lead.cleared_why && t(`reasons.${lead.cleared_why}`),
                    lead.cleared_name,
                    format.dateTime(new Date(lead.cleared_at!), { dateStyle: "medium", timeStyle: "short" }),
                  ].filter(Boolean).join(" · ")}
                </p>
              </div>
              {canWork && <Button variant="outline" onClick={() => void putBack(lead.id)}>{t("putBack")}</Button>}
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-xl border border-border bg-card">
          {canWork && (
            <div className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2.5">
              <label className="flex items-center gap-3 text-sm">
                <Checkbox checked={chosen.size === answer.ids.length} onCheckedChange={(on) => setChosen(new Set(on ? answer.ids : []))} />
                {chosen.size ? t("chosen", { count: chosen.size }) : t("chooseAll", { count: answer.total })}
              </label>
              {chosen.size > 0 && (
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                  {canBroadcast && (
                    <Button disabled={busy} onClick={() => {
                      saveChosenContacts([...chosen]);
                      router.push("/broadcasts/new?to=chosen");
                    }}>
                      <Send />
                      {t("sendMany")}
                    </Button>
                  )}
                  {stagePick([...chosen], t("stageMany"))}
                </div>
              )}
            </div>
          )}
          <ul className="divide-y divide-border">
            {answer.rows.map((lead) => {
              const name = lead.name || lead.phone || lead.email || t("noName");
              return (
                <li key={lead.id} className="flex flex-wrap items-start gap-x-3 gap-y-2.5 px-4 py-3">
                  {canWork && (
                    <Checkbox className="mt-1" aria-label={t("choose", { name })} checked={chosen.has(lead.id)} onCheckedChange={(on) => setChosen((was) => {
                      const next = new Set(was);
                      if (on) next.add(lead.id);
                      else next.delete(lead.id);
                      return next;
                    })} />
                  )}
                  <div className="min-w-0 flex-1 basis-60">
                    <LeadName lead={lead} onOpen={setContactId} />
                    <p className="text-sm break-words text-muted-foreground">
                      {[lead.name && lead.phone, nameOf(lead.source, lead.form_name), t("since", { when: format.relativeTime(new Date(lead.created_at), now) }), lead.owner ?? t("nobody")].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-sm break-words text-amber-700 dark:text-amber-300">
                      {t(`why.${lead.why!}`)}{lead.problem && lead.why === "failed" ? `: ${lead.problem}` : ""}
                    </p>
                  </div>
                  <div className="flex w-full flex-wrap items-center gap-2 pl-7 sm:w-auto sm:pl-0">
                    {lead.phone && (
                      <a href={`tel:${lead.phone.startsWith("+") ? "" : "+"}${lead.phone.replace(/[^\d+]/g, "")}`} aria-label={t("call", { name })}
                        className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground">
                        <Phone className="size-4" />
                      </a>
                    )}
                    {canWork && (lead.why === "bad_number" || lead.why === "no_whatsapp" ? (
                      <Button variant="outline" className="h-9" onClick={() => setContactId(lead.id)}>{t(lead.why === "bad_number" ? "fixNumber" : "otherNumber")}</Button>
                    ) : (
                      <Button variant="outline" className="h-9" onClick={() => setSendTo(lead)}>{t("send")}</Button>
                    ))}
                    {canWork && stagePick([lead.id], t("stageOf", { name }))}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {answer && answer.rows.length < answer.total && (
        <div className="text-center"><Button variant="outline" onClick={() => setLimit((n) => n + PAGE)}>{t("more")}</Button></div>
      )}
      {answer && !done && answer.on_way > 0 && <p className="text-sm text-muted-foreground">{t("onWay", { count: answer.on_way })}</p>}

      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("whyTitle", { stage: asking?.stage.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("whyText", { count: asking?.ids.length ?? 1 })}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {REASONS.map((reason) => (
              <Button key={reason} variant="outline" className="h-11" onClick={() => void mark(asking!.ids, asking!.stage, reason)}>{t(`reasons.${reason}`)}</Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <TemplatePicker open={sendTo !== null} onOpenChange={(open) => !open && setSendTo(null)} onSelect={(template, values) => void send(template, values)} />
      <ContactDetailView open={contactId !== null} onOpenChange={(open) => { if (!open) { setContactId(null); void load(); } }} contactId={contactId} onUpdated={load} />
    </div>
  );
}

function LeadName({ lead, onOpen }: { lead: Lead; onOpen: (id: string) => void }) {
  const t = useTranslations("Tasks.unmessaged");
  return (
    <button type="button" onClick={() => onOpen(lead.id)} className="block max-w-full truncate text-left text-sm font-medium text-foreground hover:text-primary hover:underline">
      {lead.name || lead.phone || lead.email || t("noName")}
    </button>
  );
}
