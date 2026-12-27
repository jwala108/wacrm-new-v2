"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, CircleAlert, Loader2, Sparkles, TriangleAlert, Upload, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { Chip, Pick } from "@/components/drip/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segments } from "@/components/ui/segments";
import { useAuth } from "@/hooks/use-auth";
import { MEDIA_MAX_BYTES_BY_KIND, uploadAccountMedia } from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { MEDIA_HEADER_SPECS, isMediaHeaderKind, type MediaHeaderKind } from "@/lib/whatsapp/media-header-types";
import { READY, READY_MESSAGES, WRITINGS, type ReadyMessage, type Writing } from "@/lib/whatsapp/ready-messages";
import { toEditorText, toMetaBody, TEMPLATE_BLANKS, type TemplateBlank } from "@/lib/whatsapp/template-blanks";
import { canEditTemplateCategory } from "@/lib/whatsapp/template-category-edit";
import { freeName, isStopButton, templateChecks, type TemplateCheck } from "@/lib/whatsapp/template-checks";
import { templatePayloadColumns } from "@/lib/whatsapp/template-components";
import {
  EMPTY_FORM,
  fieldProblem,
  formFrom,
  isHindi,
  payloadFrom,
  withButton,
  type FormWords,
  type TemplateForm,
} from "@/lib/whatsapp/template-form";
import { extractVariableIndices, TEMPLATE_LIMITS, type TemplatePayload } from "@/lib/whatsapp/template-validators";
import type { MessageTemplate, TemplateButton } from "@/types";
import { TemplatePreview } from "./template-preview";
import { PRICE, rejectionReason } from "./template-words";

/** Meta's codes for the languages offered. One a template already has is added to them. */
const LANGUAGES = [
  "en_US", "en_GB", "en", "hi", "bn", "gu", "kn", "ml", "mr", "pa", "ta", "te", "ur",
  "es", "es_ES", "es_MX", "fr", "de", "it", "pt_BR", "pt_PT", "nl", "pl", "ru", "tr", "lt", "id", "ar", "ko",
];
const OWN_LANGUAGE: Record<string, string> = { es: "es", pt: "pt_BR", ko: "ko" };
const TONES = ["friendly", "formal", "festive", "urgent"] as const;
const SAVE_AFTER_MS = 800;
const PG_UNIQUE_VIOLATION = "23505";

/** Words our own opt-out understands, see STOP_WORDS. */
const stopButtonFor = (text: string): TemplateButton => ({
  type: "QUICK_REPLY",
  text: isHindi(text) ? "बंद करो" : "Stop promotions",
});

export function useFormWords(): FormWords {
  const t = useTranslations("Settings.templates");
  const locale = useLocale();
  return useMemo(
    () => ({
      labels: { name: t("blank.name"), date: t("blank.date"), other: t("blank.other") },
      examples: { name: t("example.name"), date: t("example.date") },
      language: OWN_LANGUAGE[locale] ?? "en_US",
    }),
    [t, locale],
  );
}

/** Changes to a template Meta already has are kept on this device until they are sent. */
const editKey = (id: string) => `template-edit:${id}`;
function keptEdit(id: string): Partial<TemplateForm> | null {
  try {
    return JSON.parse(localStorage.getItem(editKey(id)) ?? "null");
  } catch {
    return null;
  }
}

export function TemplateEditor({
  template,
  start,
  templates,
  onClose,
  onSent,
}: {
  /** A draft to go on with, or one Meta has. Null for a new one. */
  template: MessageTemplate | null;
  /** What a new one starts with. */
  start?: TemplateForm;
  templates: MessageTemplate[];
  onClose: () => void;
  onSent: (template: MessageTemplate) => void;
}) {
  const t = useTranslations("Settings.templates");
  const words = useFormWords();
  const { user, accountId } = useAuth();
  const atMeta = template?.meta_template_id ? template : null;

  const [form, setForm] = useState<TemplateForm>(() => ({
    ...(template ? formFrom(template, words) : (start ?? EMPTY_FORM)),
    ...(atMeta && keptEdit(atMeta.id)),
  }));
  const set = (patch: Partial<TemplateForm>) => setForm((f) => ({ ...f, ...patch }));

  const [writing, setWriting] = useState<Writing>("hinglish");
  const [ai, setAi] = useState<{ about: string; tone: (typeof TONES)[number]; busy: boolean } | null>(null);
  const [more, setMore] = useState(false);
  const [details, setDetails] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<"no" | "saving" | "yes">(template && !atMeta ? "yes" : "no");
  const message = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);

  const draftId = useRef(template && !atMeta ? template.id : null);
  const taken = useMemo(
    () => new Set(templates.filter((o) => o.id !== template?.id).map((o) => o.name)),
    [templates, template?.id],
  );
  const payload = payloadFrom(form, words, taken);

  // ---- the draft saves itself ------------------------------------------------
  const wanted = JSON.stringify(payload);
  const latest = useRef(wanted);
  const written = useRef(wanted);
  const queue = useRef<Promise<string | null>>(Promise.resolve(null));
  const closed = useRef(false);

  /** One write at a time, so the first does not make two rows. Gives what went wrong. */
  function save(): Promise<string | null> {
    queue.current = queue.current.then(async () => {
      const text = latest.current;
      if (atMeta || closed.current || text === written.current || !accountId || !user) return null;
      const next = JSON.parse(text) as TemplatePayload;
      if (!draftId.current && !next.body_text.trim()) return null;
      setSaved("saving");
      const row = {
        ...templatePayloadColumns(next),
        name: next.name,
        category: next.category,
        language: next.language,
      };
      const db = createClient().from("message_templates");
      const { data, error: failed } = await (draftId.current
        ? db.update(row).eq("id", draftId.current).is("meta_template_id", null).select("id").maybeSingle()
        : db.insert({ ...row, account_id: accountId, user_id: user.id, status: "DRAFT" }).select("id").single());
      if (failed || !data) {
        setSaved("no");
        return failed?.code === PG_UNIQUE_VIOLATION ? t("nameTaken", { name: next.name }) : t("draftNotSaved");
      }
      draftId.current = data.id;
      written.current = text;
      setSaved("yes");
      return null;
    });
    return queue.current;
  }

  const saveNow = useRef(save);
  useEffect(() => {
    saveNow.current = save;
    latest.current = wanted;
  });
  useEffect(() => {
    if (atMeta) return;
    const timer = setTimeout(() => void saveNow.current(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [wanted, atMeta]);
  // Left by the menu: what was typed last is saved too.
  useEffect(() => () => void saveNow.current(), []);

  const first = useRef(form);
  useEffect(() => {
    if (atMeta && form !== first.current) localStorage.setItem(editKey(atMeta.id), JSON.stringify(form));
  }, [atMeta, form]);

  async function close() {
    const failed = await save();
    if (failed) toast.error(failed);
    onClose();
  }

  // ---- checks ------------------------------------------------------------------
  const checks = templateChecks({
    category: form.category,
    body_text: payload.body_text,
    buttons: payload.buttons,
    examples: payload.sample_values?.body ?? [],
  });
  const stops = checks.some((c) => c.level === "stop");
  const field = stops ? null : fieldProblem(payload);

  const nameWord = `[${words.labels.name}]`;
  const plainBraces = (text: string) =>
    text
      .replace(/\{\{?\s*([^{}]*?)\s*\}?\}/g, (_, word: string) =>
        /name|naam|नाम|^1$/i.test(word) ? nameWord : `[${words.labels.other}]`,
      )
      .replace(/\{\{|\}\}/g, "");
  const stopButton = stopButtonFor(form.text);

  /** What to do about it, where one click can. */
  const fixes: Partial<Record<TemplateCheck["id"], (check: TemplateCheck) => { label: string; run: () => void }>> = {
    bodyStartsWithBlank: () => {
      const hello = isHindi(form.text) ? "नमस्ते" : "Hi";
      return { label: t("fix.hello", { word: hello }), run: () => set({ text: `${hello} ${form.text.trimStart()}` }) };
    },
    bodyEndsWithBlank: () => {
      const thanks = isHindi(form.text) ? "धन्यवाद।" : "Thank you.";
      return { label: t("fix.thanks", { word: thanks }), run: () => set({ text: `${form.text.trimEnd()}. ${thanks}` }) };
    },
    bodyUnknownBlank: () => ({ label: t("fix.blank"), run: () => set({ text: plainBraces(form.text) }) }),
    strayBrace: () => ({ label: t("fix.blank"), run: () => set({ text: plainBraces(form.text) }) }),
    personName: ({ value }) => ({
      label: t("fix.name"),
      run: () => set({ text: form.text.replace(value!, nameWord) }),
    }),
    ...(!(atMeta && !canEditTemplateCategory(atMeta.status)) && {
      offerAsUpdate: () => ({ label: t("fix.marketing"), run: () => set({ category: "Marketing" as const }) }),
    }),
    noStop: () => ({ label: t("fix.stop"), run: () => set({ buttons: withButton(form.buttons, stopButton) }) }),
  };
  const checkText: Record<TemplateCheck["id"], string> = {
    empty: t("check.empty"),
    bodyStartsWithBlank: t("check.startsWithBlank"),
    bodyEndsWithBlank: t("check.endsWithBlank"),
    bodyBlanksTogether: t("check.blanksTogether"),
    bodyUnknownBlank: t("check.unknownBlank"),
    strayBrace: t("check.strayBrace"),
    exampleMissing: t("check.exampleMissing"),
    tooManyBlanks: t("check.tooManyBlanks"),
    personName: "",
    offerAsUpdate: "",
    noStop: t("check.noStop"),
    shortLink: "",
  };
  const textOf = (c: TemplateCheck) =>
    c.id === "personName"
      ? t("check.personName", { word: c.value ?? "" })
      : c.id === "offerAsUpdate"
        ? t("check.offerAsUpdate", { word: c.value ?? "", price: PRICE.Marketing })
        : c.id === "shortLink"
          ? t("check.shortLink", { word: c.value ?? "" })
          : checkText[c.id];
  const fieldText = {
    title: t("field.title"),
    media: t("field.media"),
    buttonText: t("field.buttonText"),
    link: t("field.link"),
    phone: t("field.phone"),
    code: t("field.code"),
  };

  // ---- actions -----------------------------------------------------------------
  function insertBlank(kind: TemplateBlank) {
    const box = message.current;
    const word = `[${words.labels[kind]}]`;
    const from = box?.selectionStart ?? form.text.length;
    const to = box?.selectionEnd ?? from;
    set({ text: form.text.slice(0, from) + word + form.text.slice(to) });
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(from + word.length, from + word.length);
    });
  }

  function pickReady(id: ReadyMessage) {
    const ready = READY[id];
    set({
      category: ready.category,
      text: toEditorText({ body_text: ready.body[writing], blanks: ready.blanks }, words.labels),
      details: [],
      ...(!atMeta && { name: freeName(ready.name, taken) }),
      buttons:
        ready.category === "Marketing"
          ? withButton(form.buttons.filter((b) => !isStopButton(b)), stopButtonFor(ready.body[writing]))
          : form.buttons.filter((b) => !isStopButton(b)),
    });
  }

  async function writeWithAi() {
    if (!ai?.about.trim()) return;
    setAi({ ...ai, busy: true });
    try {
      const res = await fetch("/api/ai/template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ about: ai.about, tone: ai.tone, writing, category: form.category }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error);
      set({ text: data.text, details: [], ...(!atMeta && { name: "" }) });
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("ai.failed"));
    } finally {
      setAi((now) => now && { ...now, busy: false });
    }
  }

  async function upload(chosen: File, kind: MediaHeaderKind) {
    if (!MEDIA_HEADER_SPECS[kind].mimeTypes.includes(chosen.type)) {
      return toast.error(t("wrongFile", { formats: MEDIA_HEADER_SPECS[kind].formats }));
    }
    const max = MEDIA_MAX_BYTES_BY_KIND[kind];
    if (chosen.size > max) return toast.error(t("fileTooLarge", { max: Math.round(max / 1024 / 1024) }));
    setUploading(true);
    try {
      set({ mediaUrl: (await uploadAccountMedia("chat-media", chosen)).mediaUrl });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("uploadFailed"));
    } finally {
      setUploading(false);
    }
  }

  async function send() {
    setSending(true);
    setError(null);
    try {
      const failed = await save();
      if (failed) return setError(failed);
      const res = await fetch(atMeta ? `/api/whatsapp/templates/${atMeta.id}` : "/api/whatsapp/templates/submit", {
        method: atMeta ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error || t("sendFailed"));
      closed.current = true;
      if (atMeta) localStorage.removeItem(editKey(atMeta.id));
      onSent(data.template);
    } catch {
      setError(t("sendFailed"));
    } finally {
      setSending(false);
    }
  }

  // ---- screen --------------------------------------------------------------------
  const setButton = (i: number, button: TemplateButton) => set({ buttons: form.buttons.with(i, button) });
  const count = (type: TemplateButton["type"]) => form.buttons.filter((b) => b.type === type).length;
  const toggleHeader = (header: TemplateForm["header"]) =>
    set({ header: form.header === header ? "none" : header, ...(isMediaHeaderKind(header) && { mediaUrl: "" }) });
  const others = Object.values(toMetaBody(form.text, words.labels).blanks).filter((kind) => kind === "other").length;
  const languageName = (code: string) => {
    try {
      return new Intl.DisplayNames(["en"], { type: "language" }).of(code.replace("_", "-")) ?? code;
    } catch {
      return code;
    }
  };
  const mediaKind = isMediaHeaderKind(form.header) ? form.header : null;
  const categoryLocked = atMeta !== null && !canEditTemplateCategory(atMeta.status);
  const refused = !error && template?.status === "REJECTED";
  const wrong = error ?? (refused ? rejectionReason(template.rejection_reason, t) : template?.submission_error);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">
          {atMeta ? t("editTitle", { name: atMeta.name.replaceAll("_", " ") }) : t("newTemplate")}
        </h2>
        <div className="flex items-center gap-3">
          <span aria-live="polite" className="text-sm text-muted-foreground">
            {!atMeta && saved === "saving" && t("saving")}
            {!atMeta && saved === "yes" && t("saved")}
          </span>
          <Button variant="outline" onClick={() => void close()}>
            <ArrowLeft className="size-4" />
            {t("back")}
          </Button>
        </div>
      </div>

      {wrong && (
        <div role="alert" className="rounded-xl bg-destructive/10 p-4 text-sm">
          <p className="font-semibold text-destructive">{refused ? t("metaSaidNo") : t("metaDidNotTake")}</p>
          <p className="mt-1">{wrong}</p>
        </div>
      )}
      {atMeta?.status === "APPROVED" && <p className="text-sm text-muted-foreground">{t("editApproved")}</p>}

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-7">
          <div className="space-y-2.5">
            <h3 className="font-semibold">{t("whatIsIt")}</h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {(["Marketing", "Utility"] as const).map((category) => (
                <button
                  key={category}
                  type="button"
                  aria-pressed={form.category === category}
                  disabled={categoryLocked}
                  onClick={() => set({ category })}
                  className={cn(
                    "rounded-xl border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                    form.category === category
                      ? "border-primary bg-primary/10 ring-1 ring-primary"
                      : "border-border bg-card hover:bg-muted",
                  )}
                >
                  <span className="block font-semibold">{t(category === "Marketing" ? "kind.Marketing" : "kind.Utility")}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">
                    {t(category === "Marketing" ? "kindText.Marketing" : "kindText.Utility", { price: PRICE[category] })}
                  </span>
                </button>
              ))}
            </div>
            {categoryLocked && <p className="text-sm text-muted-foreground">{t("categoryFixed")}</p>}
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">{t("startWith")}</h3>
              <Segments
                label={t("writeIn")}
                className="w-72 max-w-full"
                value={writing}
                onPick={setWriting}
                options={WRITINGS.map((value) => ({ value, label: t(`writing.${value}`) }))}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Chip pressed={ai !== null} aria-expanded={ai !== null} onClick={() => setAi(ai ? null : { about: "", tone: "friendly", busy: false })}>
                <Sparkles className="size-4 text-primary" />
                {t("ai.open")}
              </Chip>
              {READY_MESSAGES.map((id) => (
                <Chip key={id} pressed={false} onClick={() => pickReady(id)}>
                  {t(`ready.${id}`)}
                </Chip>
              ))}
            </div>
            {ai && (
              <form
                className="space-y-3 rounded-xl border border-border bg-card p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void writeWithAi();
                }}
              >
                <label className="block space-y-1.5 text-sm font-medium">
                  <span>{t("ai.about")}</span>
                  <Input
                    autoFocus
                    maxLength={500}
                    placeholder={t("ai.aboutPlaceholder")}
                    value={ai.about}
                    onChange={(e) => setAi({ ...ai, about: e.target.value })}
                  />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {TONES.map((tone) => (
                    <Chip key={tone} pressed={ai.tone === tone} onClick={() => setAi({ ...ai, tone })}>
                      {t(`tone.${tone}`)}
                    </Chip>
                  ))}
                  <Button type="submit" className="ml-auto" disabled={ai.busy || !ai.about.trim()}>
                    {ai.busy && <Loader2 className="size-4 animate-spin" />}
                    {t("ai.write")}
                  </Button>
                </div>
              </form>
            )}
          </div>

          <div className="space-y-2.5">
            <label htmlFor="template-message" className="block font-semibold">
              {t("message")}
            </label>
            <div className="rounded-xl border border-border bg-card focus-within:border-primary">
              <textarea
                id="template-message"
                ref={message}
                value={form.text}
                maxLength={TEMPLATE_LIMITS.bodyMaxLength}
                placeholder={t("messagePlaceholder")}
                onChange={(e) => set({ text: e.target.value })}
                className="block min-h-40 w-full resize-y bg-transparent p-4 text-base outline-none"
              />
              <div className="flex flex-wrap items-center gap-1 border-t border-border px-2 py-1">
                {TEMPLATE_BLANKS.map((kind) => (
                  <Button key={kind} type="button" variant="ghost" className="text-primary" onClick={() => insertBlank(kind)}>
                    + {kind === "other" ? t("otherBlank") : words.labels[kind]}
                  </Button>
                ))}
                <span className="ml-auto pr-2 text-sm text-muted-foreground">
                  {payload.body_text.length} / {TEMPLATE_LIMITS.bodyMaxLength}
                </span>
              </div>
            </div>
            {Array.from({ length: others }, (_, i) => (
              <label key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0">
                  {others > 1 ? t("exampleForNumber", { blank: words.labels.other, n: i + 1 }) : t("exampleFor", { blank: words.labels.other })}
                </span>
                <Input
                  className="min-w-40 flex-1"
                  placeholder={t("examplePlaceholder")}
                  value={form.details[i] ?? ""}
                  onChange={(e) =>
                    set({ details: Array.from({ length: others }, (_, n) => (n === i ? e.target.value : (form.details[n] ?? ""))) })
                  }
                />
              </label>
            ))}
          </div>

          <div className="space-y-2.5">
            <h3 className="font-semibold">{t("addIfNeeded")}</h3>
            <div className="flex flex-wrap gap-2">
              <Chip pressed={form.header === "image"} onClick={() => toggleHeader("image")}>
                {t("add.photo")}
              </Chip>
              <Chip
                pressed={count("URL") > 0}
                disabled={count("URL") >= TEMPLATE_LIMITS.maxUrlButtons}
                onClick={() => set({ buttons: withButton(form.buttons, { type: "URL", text: t("add.websiteText"), url: "" }) })}
              >
                {t("add.website")}
              </Chip>
              <Chip
                pressed={count("PHONE_NUMBER") > 0}
                disabled={count("PHONE_NUMBER") >= TEMPLATE_LIMITS.maxPhoneButtons}
                onClick={() => set({ buttons: withButton(form.buttons, { type: "PHONE_NUMBER", text: t("add.callText"), phone_number: "" }) })}
              >
                {t("add.call")}
              </Chip>
              <Chip
                pressed={form.buttons.some((b) => b.type === "QUICK_REPLY" && !isStopButton(b))}
                disabled={form.buttons.length >= TEMPLATE_LIMITS.maxButtonsTotal}
                onClick={() => set({ buttons: withButton(form.buttons, { type: "QUICK_REPLY", text: "" }) })}
              >
                {t("add.reply")}
              </Chip>
              <Chip
                pressed={form.buttons.some(isStopButton)}
                onClick={() =>
                  set({
                    buttons: form.buttons.some(isStopButton)
                      ? form.buttons.filter((b) => !isStopButton(b))
                      : withButton(form.buttons, stopButton),
                  })
                }
              >
                {t("add.stop")}
              </Chip>
              {more ? (
                <>
                  <Chip pressed={form.header === "video"} onClick={() => toggleHeader("video")}>
                    {t("add.video")}
                  </Chip>
                  <Chip pressed={form.header === "document"} onClick={() => toggleHeader("document")}>
                    {t("add.file")}
                  </Chip>
                  <Chip pressed={form.header === "text"} onClick={() => toggleHeader("text")}>
                    {t("add.title")}
                  </Chip>
                  <Chip
                    pressed={count("COPY_CODE") > 0}
                    disabled={count("COPY_CODE") >= TEMPLATE_LIMITS.maxCopyCodeButtons}
                    onClick={() => set({ buttons: withButton(form.buttons, { type: "COPY_CODE", text: "Copy code", example: "" }) })}
                  >
                    {t("add.code")}
                  </Chip>
                </>
              ) : (
                <Button type="button" variant="ghost" onClick={() => setMore(true)}>
                  {t("add.more")}
                </Button>
              )}
            </div>

            {mediaKind && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
                <input
                  ref={file}
                  type="file"
                  className="hidden"
                  accept={MEDIA_HEADER_SPECS[mediaKind].mimeTypes.join(",")}
                  onChange={(e) => {
                    const chosen = e.target.files?.[0];
                    if (chosen) void upload(chosen, mediaKind);
                    e.target.value = "";
                  }}
                />
                <Button type="button" variant="outline" disabled={uploading} onClick={() => file.current?.click()}>
                  {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                  {form.mediaUrl ? t("chooseAnother") : t("chooseFile")}
                </Button>
                <span className="text-sm text-muted-foreground">
                  {MEDIA_HEADER_SPECS[mediaKind].formats}, {t("upTo", { max: Math.round(MEDIA_MAX_BYTES_BY_KIND[mediaKind] / 1024 / 1024) })}
                </span>
                <Input
                  aria-label={t("orLink")}
                  placeholder={t("orLink")}
                  value={form.mediaUrl.startsWith("/api/media/") ? "" : form.mediaUrl}
                  onChange={(e) => set({ mediaUrl: e.target.value })}
                />
              </div>
            )}
            {form.header === "text" && (
              <div className="space-y-2">
                <Input
                  aria-label={t("add.title")}
                  placeholder={t("add.title")}
                  maxLength={TEMPLATE_LIMITS.headerTextMaxLength}
                  value={form.headerText}
                  onChange={(e) => set({ headerText: e.target.value })}
                />
                {extractVariableIndices(form.headerText).length > 0 && (
                  <Input
                    aria-label={t("titleExample")}
                    placeholder={t("titleExample")}
                    value={form.headerSample}
                    onChange={(e) => set({ headerSample: e.target.value })}
                  />
                )}
              </div>
            )}
            {(more || form.footer) && (
              <Input
                aria-label={t("footer")}
                placeholder={t("footer")}
                maxLength={TEMPLATE_LIMITS.footerMaxLength}
                value={form.footer}
                onChange={(e) => set({ footer: e.target.value })}
              />
            )}
            {form.buttons.map((button, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2" data-testid="template-button">
                <Input
                  aria-label={t("buttonLabel")}
                  placeholder={t("buttonLabel")}
                  className="w-44"
                  maxLength={TEMPLATE_LIMITS.buttonTextMaxLength}
                  value={button.text}
                  onChange={(e) => setButton(i, { ...button, text: e.target.value })}
                />
                {button.type === "URL" && (
                  <Input
                    aria-label={t("websiteAddress")}
                    placeholder="https://example.com"
                    className="min-w-44 flex-1"
                    value={button.url}
                    onChange={(e) => setButton(i, { ...button, url: e.target.value.trim() })}
                    onBlur={() =>
                      button.url && !/^https?:\/\//i.test(button.url) && setButton(i, { ...button, url: `https://${button.url}` })
                    }
                  />
                )}
                {button.type === "URL" && extractVariableIndices(button.url).length > 0 && (
                  <Input
                    aria-label={t("linkExample")}
                    placeholder={t("linkExample")}
                    className="min-w-44 flex-1"
                    value={button.example ?? ""}
                    onChange={(e) => setButton(i, { ...button, example: e.target.value })}
                  />
                )}
                {button.type === "PHONE_NUMBER" && (
                  <Input
                    aria-label={t("phoneToCall")}
                    type="tel"
                    placeholder="+91 98765 43210"
                    className="min-w-44 flex-1"
                    value={button.phone_number}
                    onChange={(e) => setButton(i, { ...button, phone_number: e.target.value })}
                  />
                )}
                {button.type === "COPY_CODE" && (
                  <Input
                    aria-label={t("codeToCopy")}
                    placeholder="DIWALI20"
                    className="min-w-32 flex-1"
                    value={button.example}
                    onChange={(e) => setButton(i, { ...button, example: e.target.value })}
                  />
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("removeButton", { name: button.text })}
                  onClick={() => set({ buttons: form.buttons.toSpliced(i, 1) })}
                >
                  <X className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-4 lg:sticky lg:top-5">
          <h3 className="font-semibold">{t("howItLooks")}</h3>
          <TemplatePreview template={payload} />
          <ul className="space-y-2" aria-live="polite" data-testid="template-checks">
            {checks.map((check) => {
              const fix = fixes[check.id]?.(check);
              return (
                <Verdict key={check.id} level={check.level}>
                  {textOf(check)}
                  {fix && (
                    <button type="button" onClick={fix.run} className="mt-1 block min-h-8 font-semibold underline underline-offset-2">
                      {fix.label}
                    </button>
                  )}
                </Verdict>
              );
            })}
            {field && <Verdict level="stop">{typeof field === "string" ? fieldText[field] : field.message}</Verdict>}
            {checks.length === 0 && !field && <Verdict level="ok">{t("check.allGood")}</Verdict>}
          </ul>
          <Button size="lg" className="h-11 w-full" disabled={stops || field !== null || sending || uploading} onClick={() => void send()}>
            {sending && <Loader2 className="size-4 animate-spin" />}
            {t("send")}
          </Button>
          {!atMeta && form.text.trim() && (
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>
                {t("nameAndLanguage", { name: payload.name, language: languageName(payload.language) })}{" "}
                <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" aria-expanded={details} onClick={() => setDetails(!details)}>
                  {t("change")}
                </button>
              </p>
              {details && (
                <div className="space-y-2">
                  <Input
                    aria-label={t("name")}
                    value={form.name || payload.name}
                    onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, "_") })}
                  />
                  <Pick aria-label={t("language")} className="w-full" value={payload.language} onChange={(e) => set({ language: e.target.value })}>
                    {[...new Set([...LANGUAGES, payload.language])].map((code) => (
                      <option key={code} value={code}>
                        {languageName(code)}
                      </option>
                    ))}
                  </Pick>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

const VERDICT = {
  ok: { icon: Check, className: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" },
  warn: { icon: TriangleAlert, className: "bg-amber-500/10 text-amber-800 dark:text-amber-200" },
  stop: { icon: CircleAlert, className: "bg-destructive/10 text-red-700 dark:text-red-300" },
};

function Verdict({ level, children }: { level: keyof typeof VERDICT; children: React.ReactNode }) {
  const { icon: Icon, className } = VERDICT[level];
  return (
    <li className={cn("flex gap-2 rounded-lg px-3 py-2.5 text-sm", className)} data-level={level}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </li>
  );
}
