"use client";

import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  type KeyboardEvent,
  type Ref,
} from "react";
import {
  Send,
  SendHorizontal,
  LayoutTemplate,
  Image as ImageIcon,
  Video,
  Camera,
  FileText,
  Mic,
  Square,
  X,
  Loader2,
  Sparkles,
  Plus,
  MessageSquareDashed,
  Zap,
  ShoppingBag,
} from "lucide-react";
import { SendItem } from "@/components/store/send-item";
import { useStoreOn } from "@/components/store/parts";
import { useShows } from "@/hooks/use-view";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { usePhone } from "@/hooks/use-media-query";
import { GatedButton } from "@/components/ui/gated-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { getDraft, saveDraft } from "@/lib/inbox/drafts";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  uploadAccountMedia,
  deleteAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
} from "@/lib/storage/upload-media";
import { ReplyQuote } from "./reply-quote";
import { useLocale, useTranslations } from "next-intl";
import {
  InteractiveBuilder,
  blankButtonsPayload,
} from "@/components/interactive/interactive-builder";
import { validateInteractivePayload } from "@/lib/whatsapp/interactive";
import type { Channel, InteractiveMessagePayload, QuickReply } from "@/types";
import { QuickReplyPicker } from "./quick-reply-picker";
import { matchQuickReplies, QuickReplyList, slashQuery } from "./quick-reply-list";
import { EmojiPicker } from "./emoji-picker";

/** Media content types an agent can send from the composer. */
export type ComposerMediaKind = "image" | "video" | "document" | "audio";

/** Supabase Storage bucket holding agent-sent chat attachments (migration 023). */
export const CHAT_MEDIA_BUCKET = "chat-media" as const;

/** Meta caps media captions at 1024 chars. Enforced here and in the send route. */
export const MEDIA_CAPTION_MAX = 1024;

/** Hard cap on a single voice recording so it can't blow the upload/
 *  transcode limits — auto-stops the recorder when reached. */
const MAX_RECORDING_SECONDS = 5 * 60;
/** WAV is much larger: this is what fits in the bucket's 16 MB. */
const MAX_WAV_SECONDS = 150;

export interface SendMediaPayload {
  kind: ComposerMediaKind;
  /** Public chat-media URL Meta fetches at send time. */
  mediaUrl: string;
  /** Storage object path — lets the caller GC the object if the send fails. */
  path: string;
  /** Optional caption (image/video/document only). */
  caption?: string;
  /** Original file name — surfaced to the recipient for documents. */
  filename?: string;
  replyToId?: string;
}

interface ReplyDraft {
  /** Internal UUID of the message being replied to — sent back through onSend. */
  id: string;
  authorLabel: string;
  preview: string;
}

// Mirrors the chat-media bucket's allowed_mime_types (migration 023) for
// the file picker so unsupported files are rejected before upload rather
// than failing with a confusing Storage error. Audio has no picker — it's
// captured via the recorder.
const PICKER_ACCEPT: Record<"image" | "video" | "document", string> = {
  image: "image/png,image/jpeg,image/webp",
  video: "video/mp4,video/3gpp",
  document:
    "application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain",
};

/** Which kind of attachment a file is, or null when it cannot be sent. */
export function kindOfFile(file: File): keyof typeof PICKER_ACCEPT | null {
  return (["image", "video", "document"] as const).find((kind) => PICKER_ACCEPT[kind].split(",").includes(file.type)) ?? null;
}

const ROUND =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-full p-0 text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export interface ComposerHandle {
  /** A file that was dropped on the chat. */
  addFiles: (files: FileList) => void;
}

interface MediaDraft {
  kind: ComposerMediaKind;
  mediaUrl: string;
  /** Storage path — used to GC the object if the draft is discarded. */
  path: string;
  filename: string;
  caption: string;
}

interface MessageComposerProps {
  ref?: Ref<ComposerHandle>;
  conversationId: string;
  contactId: string;
  channel: Channel;
  /** False: known only from Instagram or Messenger, so no templates. */
  hasWhatsApp: boolean;
  /** Set while a comment is answered: under the post, or in private. */
  comment?: { privately: boolean; onChange: (privately: boolean) => void };
  /** Instagram and Messenger: when they stop taking an answer. */
  answerUntil?: Date | null;
  sessionExpired: boolean;
  onSend: (text: string, replyToId?: string) => void;
  onSendMedia: (payload: SendMediaPayload) => void;
  onSendInteractive: (payload: InteractiveMessagePayload, replyToId?: string) => void;
  onOpenTemplates: () => void;
  replyTo?: ReplyDraft | null;
  onClearReply?: () => void;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Worker that encodes mic input to Ogg/Opus entirely in the browser
 *  (vendored from opus-recorder into /public). Recording client-side in a
 *  Meta-accepted format means no server ffmpeg / transcode step. */
const OPUS_ENCODER_PATH = "/opus/encoderWorker.min.js";
/** Instagram and Messenger take no Ogg. */
const WAV_ENCODER_PATH = "/opus/waveWorker.min.js";

export function MessageComposer({
  ref,
  conversationId,
  contactId,
  channel,
  hasWhatsApp,
  comment,
  answerUntil,
  sessionExpired,
  onSend,
  onSendMedia,
  onSendInteractive,
  onOpenTemplates,
  replyTo,
  onClearReply,
}: MessageComposerProps) {
  const t = useTranslations("Inbox.composer");
  const tGate = useTranslations("GatedButton");
  const locale = useLocale();
  const inWav = channel !== "whatsapp";
  const maxSeconds = inWav ? MAX_WAV_SECONDS : MAX_RECORDING_SECONDS;

  // The thread gives each chat its own composer (key), so this runs per chat.
  const { user, accountId } = useAuth();
  const shows = useShows();
  const sells = useStoreOn(accountId, !comment && shows("composer.item"));
  const [pickingItem, setPickingItem] = useState(false);
  const [text, setText] = useState(() => getDraft(user?.id, conversationId));
  useEffect(() => saveDraft(user?.id, conversationId, text), [user?.id, conversationId, text]);
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Enter-to-send only on devices with a mouse/keyboard (fine pointer).
  // On touch devices (phones) Enter inserts a newline and the Send button
  // is the only way to send — there's no practical Shift+Enter on a phone,
  // so intercepting Enter there blocks multi-line messages.
  const [enterSends, setEnterSends] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(pointer: fine)");
    const apply = () => setEnterSends(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  // Ready to type when a chat opens or an answer is started. Not on a phone,
  // where the keyboard would cover the chat.
  const replyId = replyTo?.id;
  useEffect(() => {
    if (window.matchMedia?.("(pointer: fine)").matches) textareaRef.current?.focus({ preventScroll: true });
  }, [replyId]);

  // Interactive-message builder dialog + quick-reply picker.
  const [interactiveOpen, setInteractiveOpen] = useState(false);
  const [interactivePayload, setInteractivePayload] =
    useState<InteractiveMessagePayload>(blankButtonsPayload);
  const [savingQuickReply, setSavingQuickReply] = useState(false);
  const [quickReplyOpen, setQuickReplyOpen] = useState(false);

  // Media attachment state. `draft` holds an uploaded-but-not-yet-sent
  // attachment; `busy` covers the upload/transcode window.
  const [draft, setDraft] = useState<MediaDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const phone = usePhone();
  const [adding, setAdding] = useState(false);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  // Mirror of `draft` for the unmount cleanup, which can't read render
  // state. Kept in sync below so navigating away with a staged-but-unsent
  // attachment GCs the orphaned object.
  const draftRef = useRef<MediaDraft | null>(null);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  // Best-effort GC of a staged object the user never sent. Fire-and-forget.
  const removeStaged = useCallback((path: string | undefined) => {
    if (!path) return;
    void deleteAccountMedia(CHAT_MEDIA_BUCKET, path).catch(() => {});
  }, []);

  // Voice recording state. The recorder encodes Ogg/Opus in-browser
  // (opus-recorder) so there's no server-side transcode.
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<import("opus-recorder").default | null>(null);
  const cancelledRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Viewers (read-only role) can browse the inbox but never send.
  // For solo users this is always true — single-owner accounts pass
  // every capability — so the disabled branch is a no-op there.
  const canSend = useCan("send-messages");
  const readOnly = !canSend;
  // Media (like free-form text) is only allowed inside the 24h window.
  const inputsDisabled = readOnly || sessionExpired;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Tear down any live recording + timer on unmount so a mid-record
  // navigation doesn't leak the mic, and GC a staged-but-unsent
  // attachment so it doesn't orphan in the bucket.
  useEffect(() => {
    return () => {
      clearTimer();
      cancelledRef.current = true;
      // stop() releases the mic stream + audio context inside opus-recorder.
      void recorderRef.current?.stop().catch(() => {});
      removeStaged(draftRef.current?.path);
    };
  }, [clearTimer, removeStaged]);

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    // Six lines, then it scrolls.
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, []);
  // A saved text can have several lines, and another width wraps it differently.
  useEffect(() => {
    adjustHeight();
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      adjustHeight();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [adjustHeight]);

  /** Puts the cursor at `at` once the new text is drawn. */
  const focusAt = useCallback((at?: number) => {
    requestAnimationFrame(() => {
      adjustHeight();
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(at ?? el.value.length, at ?? el.value.length);
    });
  }, [adjustHeight]);

  const addEmoji = (emoji: string) => {
    const el = textareaRef.current;
    const from = el?.selectionStart ?? text.length;
    setText(text.slice(0, from) + emoji + text.slice(el?.selectionEnd ?? from));
    focusAt(from + emoji.length);
  };

  // "/" at the start looks through the quick replies.
  const [quickReplies, setQuickReplies] = useState<QuickReply[] | null>(null);
  const [slashAt, setSlashAt] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const query = shows("composer.quick") && !slashClosed ? slashQuery(text) : null;
  const found = query === null || !quickReplies ? [] : matchQuickReplies(quickReplies, query);
  const looking = query !== null;
  useEffect(() => {
    if (!looking) return;
    let cancelled = false;
    void fetch("/api/quick-replies", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setQuickReplies(data.quick_replies ?? []);
      })
      // Without the list "/" is just a character.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [looking]);

  const handleSend = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed || sending || sessionExpired) return;

    setSending(true);
    try {
      onSend(trimmed, replyTo?.id);
      setText("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
        textareaRef.current.focus();
      }
    } finally {
      setSending(false);
    }
  }, [text, sending, sessionExpired, onSend, replyTo?.id]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also ends a word in Hindi, Korean and other keyboards.
    if (e.nativeEvent.isComposing) return;
    if (found.length > 0) {
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (step) {
        e.preventDefault();
        setSlashAt((slashAt + step + found.length) % found.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickFromSlash(found[slashAt] ?? found[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashClosed(true);
        return;
      }
    }
    if (e.key === "Escape" && replyTo) {
      onClearReply?.();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && enterSends) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    setSlashAt(0);
    if (!e.target.value.startsWith("/")) setSlashClosed(false);
    adjustHeight();
  };

  // Ask the AI assistant for a suggested reply and drop it into the
  // composer for the agent to edit + send. Read-only server-side —
  // nothing is sent until the agent hits Send.
  const handleDraft = useCallback(async () => {
    if (drafting) return;
    setDrafting(true);
    try {
      const res = await fetch("/api/ai/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: conversationId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "ai_not_configured") {
          toast.error(t("aiNotConfigured"));
        } else {
          toast.error(data.error ?? t("draftFailed"));
        }
        return;
      }
      const draftText = typeof data.draft === "string" ? data.draft.trim() : "";
      if (!draftText) {
        toast.error(t("draftEmpty"));
        return;
      }
      setText(draftText);
      // Let the textarea grow to fit and drop the cursor at the end so
      // the agent can tweak immediately.
      focusAt();
    } catch {
      toast.error(t("aiUnreachable"));
    } finally {
      setDrafting(false);
    }
  }, [drafting, conversationId, focusAt, t]);

  // ---- Interactive message + quick replies --------------------------

  const openInteractiveBuilder = useCallback(
    (seed?: InteractiveMessagePayload) => {
      setInteractivePayload(seed ?? blankButtonsPayload());
      setInteractiveOpen(true);
    },
    [],
  );

  const sendInteractive = useCallback(() => {
    const result = validateInteractivePayload(interactivePayload);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    onSendInteractive(interactivePayload, replyTo?.id);
    setInteractiveOpen(false);
    onClearReply?.();
  }, [interactivePayload, onSendInteractive, replyTo?.id, onClearReply]);

  // Persist the current builder payload as a reusable interactive snippet.
  const saveAsQuickReply = useCallback(async () => {
    const result = validateInteractivePayload(interactivePayload);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const title = window
      .prompt(t("quickReplyNamePrompt"))
      ?.trim();
    if (!title) return;
    setSavingQuickReply(true);
    try {
      const res = await fetch("/api/quick-replies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          kind: "interactive",
          interactive_payload: interactivePayload,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("quickReplySaveError"));
        return;
      }
      toast.success(t("quickReplySaved"));
    } catch {
      toast.error(t("quickReplySaveError"));
    } finally {
      setSavingQuickReply(false);
    }
  }, [interactivePayload, t]);

  // A picked quick reply: text fills the composer; interactive opens the
  // builder pre-filled so the agent can tweak before sending.
  const handlePickQuickReply = useCallback(
    (qr: QuickReply) => {
      setQuickReplyOpen(false);
      if (qr.kind === "interactive" && qr.interactive_payload) {
        openInteractiveBuilder(qr.interactive_payload);
        return;
      }
      const body = qr.content_text ?? "";
      // Separate the snippet from any existing draft with a newline so the
      // words don't run together ("Thanks" + "we'll…" → "Thankswe'll…").
      setText((prev) =>
        prev && !/\s$/.test(prev) ? `${prev}\n${body}` : `${prev}${body}`,
      );
      focusAt();
    },
    [openInteractiveBuilder, focusAt],
  );
  /** As from the menu, in place of what was typed after "/". */
  const pickFromSlash = (qr: QuickReply) => {
    setText("");
    handlePickQuickReply(qr);
  };

  // Upload a captured file to chat-media and stage it as a draft.
  const stageUpload = useCallback(
    async (kind: ComposerMediaKind, file: File) => {
      // Per-kind ceiling mirrors Meta's caps (image 5 MB, etc.) so we
      // reject before upload rather than orphaning an object that Meta
      // would then refuse at send.
      const max = MEDIA_MAX_BYTES_BY_KIND[kind];
      if (file.size > max) {
        toast.error(
          t("fileTooLarge", {
            size: (file.size / 1024 / 1024).toFixed(1),
            kind: t(`mediaKind.${kind}`),
            max: Math.round(max / 1024 / 1024),
          }),
        );
        return;
      }
      setBusy(true);
      try {
        const { mediaUrl, path } = await uploadAccountMedia(CHAT_MEDIA_BUCKET, file);
        // Replacing an existing draft? GC the previous object first.
        removeStaged(draftRef.current?.path);
        setDraft({ kind, mediaUrl, path, filename: file.name, caption: "" });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("uploadFailed"));
      } finally {
        setBusy(false);
      }
    },
    [removeStaged, t],
  );

  const handlePicked = useCallback(
    (kind: "image" | "video" | "document", file: File | undefined) => {
      if (file) void stageUpload(kind, file);
    },
    [stageUpload],
  );

  // Pasted or dropped. One at a time, like from the menu.
  const canAddFiles = !comment && shows("composer.file") && !inputsDisabled && !recording;
  const addFiles = (files: FileList) => {
    if (!canAddFiles || busy || files.length === 0) return;
    const kind = kindOfFile(files[0]);
    if (!kind) {
      toast.error(t("fileNotSupported"));
      return;
    }
    if (files.length > 1) toast.info(t("oneFile"));
    void stageUpload(kind, files[0]);
  };
  useImperativeHandle(ref, () => ({ addFiles }));

  // ---- Voice recording (client-side Ogg/Opus, no server transcode) ---

  // The encoded file from opus-recorder → upload as an audio draft.
  // WhatsApp renders Ogg/Opus as a playable voice note.
  const finalizeRecording = useCallback(
    async (bytes: Uint8Array) => {
      // Uint8Array is a valid BlobPart at runtime; the cast sidesteps the
      // lib.dom ArrayBufferLike-vs-ArrayBuffer generic mismatch.
      const file = new File([bytes as unknown as BlobPart], `voice-${Date.now()}.${inWav ? "wav" : "ogg"}`, {
        type: inWav ? "audio/wav" : "audio/ogg",
      });
      if (file.size === 0) return; // cancelled / empty take
      if (file.size > MEDIA_MAX_BYTES_BY_KIND.audio) {
        toast.error(t("recordingTooLong"));
        return;
      }
      setBusy(true);
      try {
        const { mediaUrl, path } = await uploadAccountMedia(CHAT_MEDIA_BUCKET, file);
        removeStaged(draftRef.current?.path);
        setDraft({ kind: "audio", mediaUrl, path, filename: file.name, caption: "" });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("uploadFailed"));
      } finally {
        setBusy(false);
      }
    },
    [inWav, removeStaged, t],
  );

  const startRecording = useCallback(async () => {
    if (inputsDisabled || busy || recording) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
      toast.error(t("recordingUnsupported"));
      return;
    }
    try {
      // Lazy-load the encoder (≈400 KB worker) only when the user records,
      // keeping it out of the main bundle.
      const { default: Recorder } = await import("opus-recorder");
      const recorder = new Recorder({
        encoderPath: inWav ? WAV_ENCODER_PATH : OPUS_ENCODER_PATH,
        numberOfChannels: 1,
        encoderApplication: 2048, // VOIP — tuned for speech
        encoderSampleRate: 48000,
        streamPages: false, // one callback with the complete file on stop
      });
      cancelledRef.current = false;
      recorder.ondataavailable = (bytes) => {
        if (cancelledRef.current) return;
        void finalizeRecording(bytes);
      };
      recorderRef.current = recorder;
      await recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      void recorderRef.current?.stop().catch(() => {});
      recorderRef.current = null;
      toast.error(t("microphoneDenied"));
    }
  }, [inputsDisabled, busy, recording, finalizeRecording, inWav, t]);

  const stopRecording = useCallback(() => {
    clearTimer();
    setRecording(false);
    void recorderRef.current?.stop().catch(() => {});
  }, [clearTimer]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    clearTimer();
    setRecording(false);
    void recorderRef.current?.stop().catch(() => {});
  }, [clearTimer]);

  // Auto-stop at the cap so a forgotten recording can't blow the
  // upload size limit.
  useEffect(() => {
    if (recording && recordSeconds >= maxSeconds) {
      stopRecording();
    }
  }, [recording, recordSeconds, maxSeconds, stopRecording]);

  // ---- Draft send / discard -----------------------------------------

  const sendDraft = useCallback(() => {
    if (!draft || busy) return;
    onSendMedia({
      kind: draft.kind,
      mediaUrl: draft.mediaUrl,
      path: draft.path,
      // Audio takes no caption (Meta rejects it). Everything else: the
      // trimmed caption, or undefined when blank.
      caption:
        draft.kind === "audio" ? undefined : draft.caption.trim() || undefined,
      filename: draft.kind === "document" ? draft.filename : undefined,
      replyToId: replyTo?.id,
    });
    // The object is now owned by the sent message — clear without GC.
    setDraft(null);
    onClearReply?.();
  }, [draft, busy, onSendMedia, replyTo?.id, onClearReply]);

  // Discard GCs the staged object — it was uploaded but never sent.
  const discardDraft = useCallback(() => {
    removeStaged(draft?.path);
    setDraft(null);
  }, [draft?.path, removeStaged]);

  const setCaption = useCallback((caption: string) => {
    setDraft((d) => (d ? { ...d, caption } : d));
  }, []);

  // ---- Render --------------------------------------------------------

  const withFiles = !comment && shows("composer.file");
  const menu: { label: string; Icon: typeof Plus; run: () => void; className?: string }[] = [
    ...(withFiles ? [
      ...(phone ? [{ label: t("camera"), Icon: Camera, run: () => cameraInputRef.current?.click() }] : []),
      { label: t("photo"), Icon: ImageIcon, run: () => imageInputRef.current?.click() },
      { label: t("video"), Icon: Video, run: () => videoInputRef.current?.click() },
      { label: t("document"), Icon: FileText, run: () => documentInputRef.current?.click() },
    ] : []),
    // Beside the message box where there is room.
    ...(hasWhatsApp ? [{ label: t("sendTemplate"), Icon: LayoutTemplate, run: onOpenTemplates, className: "sm:hidden" }] : []),
    ...(shows("composer.quick") ? [{ label: t("quickReplies"), Icon: Zap, run: () => setQuickReplyOpen(true) }] : []),
    ...(channel === "whatsapp" && shows("composer.interactive")
      ? [{ label: t("interactiveMessage"), Icon: MessageSquareDashed, run: () => openInteractiveBuilder() }] : []),
    ...(sells ? [{ label: t("sendItem"), Icon: ShoppingBag, run: () => setPickingItem(true) }] : []),
  ];

  return (
    <div className="px-2 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] lg:px-3">
      {replyTo && !sessionExpired && (
        <div className="mb-1.5 rounded-xl bg-bubble-in p-1 shadow-sm">
          <ReplyQuote
            authorLabel={replyTo.authorLabel}
            preview={replyTo.preview}
            onDismiss={onClearReply}
          />
        </div>
      )}
      {comment && !readOnly && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <div role="radiogroup" aria-label={t("commentAnswer")} className="flex rounded-full bg-bubble-in p-0.5 text-xs shadow-sm">
            {[false, true].map((privately) => (
              <button
                key={String(privately)}
                type="button"
                role="radio"
                aria-checked={comment.privately === privately}
                onClick={() => comment.onChange(privately)}
                className={cn(
                  "rounded-full px-3 py-1.5 font-medium",
                  comment.privately === privately ? "bg-primary-soft text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(privately ? "answerPrivate" : "answerPublic")}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t(comment.privately ? "privateHint" : "publicHint")}</p>
        </div>
      )}
      {answerUntil && !sessionExpired && (
        <p className="mb-1.5 px-3 text-xs text-muted-foreground">
          {t("answerUntil", {
            at: answerUntil.toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
          })}
        </p>
      )}
      {/* Hidden file inputs driven by the attach menu. */}
      <input
        ref={imageInputRef}
        type="file"
        accept={PICKER_ACCEPT.image}
        className="hidden"
        onChange={(e) => {
          handlePicked("image", e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept={PICKER_ACCEPT.image}
        capture="environment"
        data-testid="camera-input"
        className="hidden"
        onChange={(e) => {
          handlePicked("image", e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept={PICKER_ACCEPT.video}
        className="hidden"
        onChange={(e) => {
          handlePicked("video", e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={documentInputRef}
        type="file"
        accept={PICKER_ACCEPT.document}
        className="hidden"
        onChange={(e) => {
          handlePicked("document", e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {found.length > 0 && !draft && !recording && (
        <QuickReplyList items={found} at={Math.min(slashAt, found.length - 1)} onHover={setSlashAt} onPick={pickFromSlash} />
      )}

      {sessionExpired ? (
        <div className="flex flex-wrap items-center gap-3 rounded-[20px] bg-bubble-in py-3 pr-3.5 pl-5 text-sm text-foreground shadow-sm">
          <p className="min-w-0 flex-[1_1_200px]">{t(channel === "whatsapp" ? "sessionExpiredHint" : "channelExpiredHint")}</p>
          {hasWhatsApp && (
            <GatedButton
              canAct={!readOnly}
              gateReason={tGate("reasons.sendMessages")}
              onClick={onOpenTemplates}
              className="h-10 rounded-full px-4.5 text-sm font-medium"
            >
              {t("chooseTemplate")}
            </GatedButton>
          )}
        </div>
      ) : draft ? (
        <MediaDraftPreview
          draft={draft}
          busy={busy}
          readOnly={readOnly}
          onCaptionChange={setCaption}
          onDiscard={discardDraft}
          onSend={sendDraft}
          t={t}
        />
      ) : recording ? (
        // Recording bar — replaces the composer while the mic is live.
        <div className="flex items-center gap-3 rounded-full bg-bubble-in py-1.5 pr-1.5 pl-5 shadow-sm">
          <span className="flex h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
          <span className="flex-1 text-sm text-foreground">
            {t("recording", { current: formatDuration(recordSeconds), max: formatDuration(maxSeconds) })}
          </span>
          <button
            type="button"
            onClick={cancelRecording}
            className="rounded-full px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {t("cancel")}
          </button>
          <Button
            size="sm"
            onClick={stopRecording}
            className="size-10 shrink-0 rounded-full p-0"
            aria-label={t("stopAndAttach")}
            title={t("stopAndAttach")}
          >
            <Square className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <div className="flex items-end gap-0.5 rounded-[26px] bg-bubble-in p-1.5 shadow-sm">
          {/* Everything that can be sent besides text. */}
          {menu.length > 0 && phone && (
            <button type="button" disabled={readOnly || busy} aria-label={t("attachMedia")} onClick={() => setAdding(true)} className={ROUND}>
              {busy ? <Loader2 className="size-5 animate-spin" /> : <Plus className="size-6" />}
            </button>
          )}
          {menu.length > 0 && !phone && <DropdownMenu>
            <DropdownMenuTrigger
              disabled={readOnly || busy}
              aria-label={t("attachMedia")}
              title={readOnly ? t("readOnlyTitle") : t("attachMedia")}
              className={ROUND}
            >
              {busy ? <Loader2 className="size-5 animate-spin" /> : <Plus className="size-5.5" />}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" sideOffset={12} className="w-56 rounded-xl border-border bg-popover">
              {menu.map(({ label, Icon, run, className }) => (
                <DropdownMenuItem key={label} onClick={run} className={cn("gap-3 py-2 text-sm", className)}>
                  <Icon className="size-4.5" />
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>}

          {/* A phone has them on its keyboard. */}
          {!phone && <EmojiPicker disabled={readOnly} onPick={addEmoji} className={ROUND} />}

          <textarea
            ref={textareaRef}
            value={text}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onPaste={(e) => {
              // Words copied from a document bring a picture of themselves along.
              if (e.clipboardData.files.length === 0 || e.clipboardData.getData("text/plain")) return;
              e.preventDefault();
              addFiles(e.clipboardData.files);
            }}
            placeholder={readOnly ? t("readOnlyPlaceholder") : t("typeMessagePlaceholder")}
            aria-label={t("typeMessagePlaceholder")}
            aria-controls={found.length > 0 ? "quick-reply-list" : undefined}
            aria-activedescendant={found.length > 0 ? `quick-reply-${Math.min(slashAt, found.length - 1)}` : undefined}
            disabled={readOnly}
            rows={1}
            // Textarea keeps its own inline title: the GatedButton
            // wrapping pattern doesn't apply to non-button inputs.
            title={readOnly ? t("readOnlyTitle") : undefined}
            // Under 16px an iPhone zooms in on the page.
            className={cn(
              "min-h-10 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2.5 text-base leading-5 text-foreground outline-none placeholder:text-muted-foreground pointer-fine:text-[15px]",
              readOnly && "cursor-not-allowed opacity-50"
            )}
          />

          {hasWhatsApp && <GatedButton
            variant="ghost"
            canAct={!readOnly}
            gateReason={tGate("reasons.sendMessages")}
            aria-label={t("sendTemplate")}
            title={readOnly ? undefined : t("sendTemplate")}
            className={cn(ROUND, "hidden sm:inline-flex")}
            onClick={onOpenTemplates}
          >
            <LayoutTemplate className="size-5" />
          </GatedButton>}

          {shows("composer.ai") && <GatedButton
            variant="ghost"
            canAct={!readOnly}
            gateReason={tGate("reasons.sendMessages")}
            disabled={drafting}
            aria-label={t("draftWithAI")}
            title={readOnly ? undefined : t("draftWithAI")}
            className={ROUND}
            onClick={handleDraft}
          >
            {drafting ? <Loader2 className="size-5 animate-spin" /> : <Sparkles className="size-5" />}
          </GatedButton>}

          {text.trim() || comment || !shows("composer.voice") ? (
            <GatedButton
              canAct={!readOnly}
              gateReason={tGate("reasons.sendMessages")}
              disabled={!text.trim() || sending}
              aria-label={t("send")}
              // The message box keeps the focus, and a phone its keyboard.
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleSend}
              className="size-10 shrink-0 rounded-full p-0"
            >
              <SendHorizontal className="size-5" />
            </GatedButton>
          ) : (
            <GatedButton
              variant="ghost"
              canAct={!readOnly}
              gateReason={tGate("reasons.sendMessages")}
              disabled={busy}
              aria-label={t("voiceNote")}
              title={readOnly ? undefined : t("voiceNote")}
              onClick={() => void startRecording()}
              className={ROUND}
            >
              <Mic className="size-5.25" />
            </GatedButton>
          )}
        </div>
      )}

      <Sheet open={adding} onOpenChange={setAdding}>
        <SheetContent side="bottom" showCloseButton={false} className="rounded-t-2xl p-4 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
          <SheetTitle className="sr-only">{t("attachMedia")}</SheetTitle>
          <div className="grid grid-cols-4 gap-x-2 gap-y-4">
            {menu.map(({ label, Icon, run }) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setAdding(false);
                  run();
                }}
                className="flex flex-col items-center gap-2 rounded-xl py-1 text-center text-[13px] leading-tight active:bg-muted"
              >
                <span className="flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary"><Icon className="size-6" /></span>
                {label}
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>

      {/* Interactive-message builder dialog. */}
      <Dialog open={interactiveOpen} onOpenChange={setInteractiveOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("interactiveMessage")}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[70vh] overflow-y-auto">
            <InteractiveBuilder
              value={interactivePayload}
              onChange={setInteractivePayload}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={savingQuickReply}
              onClick={saveAsQuickReply}
            >
              {savingQuickReply ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <Zap className="mr-1 h-4 w-4" />
              )}
              {t("saveAsQuickReply")}
            </Button>
            <Button onClick={sendInteractive}>
              <Send className="mr-1 h-4 w-4" />
              {t("send")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {pickingItem && <SendItem contactId={contactId} onClose={() => setPickingItem(false)} />}

      {/* Quick-reply picker. */}
      <QuickReplyPicker
        open={quickReplyOpen}
        onOpenChange={setQuickReplyOpen}
        onPick={handlePickQuickReply}
      />
    </div>
  );
}

/**
 * Staged-attachment preview with caption + send/discard. Declared at
 * module scope (not nested in MessageComposer) so React keeps it mounted
 * across the parent's re-renders — a nested component would remount the
 * caption input on every keystroke and drop focus.
 */
function MediaDraftPreview({
  draft,
  busy,
  readOnly,
  onCaptionChange,
  onDiscard,
  onSend,
  t,
}: {
  draft: MediaDraft;
  busy: boolean;
  readOnly: boolean;
  onCaptionChange: (caption: string) => void;
  onDiscard: () => void;
  onSend: () => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const tGate = useTranslations("GatedButton");
  return (
    <div className="rounded-[20px] bg-bubble-in p-3 shadow-sm">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {draft.kind === "image" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={draft.mediaUrl}
              alt={draft.filename}
              className="max-h-40 rounded-lg object-cover"
            />
          )}
          {draft.kind === "video" && (
            <video src={draft.mediaUrl} controls className="max-h-40 rounded-lg" />
          )}
          {draft.kind === "audio" && (
            <audio src={draft.mediaUrl} controls className="w-full" />
          )}
          {draft.kind === "document" && (
            <div className="flex items-center gap-2 text-sm text-foreground">
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
              <span className="truncate">{draft.filename}</span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onDiscard}
          aria-label={t("removeAttachment")}
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-2 flex items-end gap-2">
        {draft.kind !== "audio" && (
          <input
            value={draft.caption}
            maxLength={MEDIA_CAPTION_MAX}
            onChange={(e) => onCaptionChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder={t("addCaption")}
            autoFocus
            className="min-w-0 flex-1 rounded-full bg-muted px-4 py-2.5 text-base text-foreground outline-none placeholder:text-muted-foreground pointer-fine:text-[15px]"
          />
        )}
        <GatedButton
          size="sm"
          canAct={!readOnly}
          gateReason={tGate("reasons.sendMessages")}
          disabled={busy}
          aria-label={t("send")}
          onClick={onSend}
          className={cn(
            "size-10 shrink-0 rounded-full p-0",
            draft.kind === "audio" && "ml-auto",
          )}
        >
          <SendHorizontal className="size-5" />
        </GatedButton>
      </div>
    </div>
  );
}
