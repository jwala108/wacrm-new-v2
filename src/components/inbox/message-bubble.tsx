"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type {
  Message,
  MessageReaction,
  MessageTemplate,
  TemplateButton,
} from "@/types";
import {
  Clock,
  Check,
  CheckCheck,
  XCircle,
  MapPin,
  LayoutTemplate,
  CornerDownLeft,
  Sparkles,
  ClipboardList,
  Reply,
  ExternalLink,
  Phone,
  Copy,
  CircleDashed,
  MessageCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { ReplyQuote } from "./reply-quote";
import { MessageReactions } from "./message-reactions";
import { LinkifyText } from "@/lib/inbox/linkify-text";
import {
  MediaAudioBubble,
  MediaDocumentBubble,
  MediaImageBubble,
  MediaUnavailable,
  MediaVideoBubble,
} from "./message-media";
import { InteractivePreview } from "@/components/interactive/interactive-preview";
import {
  templateMessageView,
  type TemplateMessageHeader,
} from "@/lib/whatsapp/template-message-view";
import { useLocale, useTranslations } from "next-intl";
import { clockTime } from "@/lib/inbox/row-status";

interface MessageBubbleProps {
  message: Message;
  template?: MessageTemplate | null;
  /** Pre-computed quote info for messages that reply to another. */
  reply?: { authorLabel: string; preview: string } | null;
  reactions?: MessageReaction[];
  onToggleReaction?: (emoji: string) => void;
  /**
   * Opens the thread's media viewer on this message. Only images and videos
   * call it; omitted when the parent renders no viewer, in which case media
   * stays inline and non-clickable.
   */
  onOpenMedia?: (messageId: string) => void;
  /** Instagram and Messenger: "Seen" in words beside the ticks. */
  sayStatus?: boolean;
  /** Sends a failed message once more. */
  onRetry?: () => void;
  /** What can be done with a comment. */
  menu?: ReactNode;
}

/**
 * "[title] — [details]" for a failed message, or null when the row
 * predates migration 042 / Meta sent no reason. Shared by the status
 * icon's tooltip and the line under the bubble.
 */
/** InteractivePreview with the empty-state labels in the UI language. */
function LocalizedInteractivePreview({
  payload,
}: {
  payload: NonNullable<Message["interactive_payload"]>;
}) {
  const t = useTranslations("Interactive");
  return (
    <InteractivePreview
      payload={payload}
      labels={{
        body: t("previewBody"),
        button: t("previewButton"),
        menu: t("previewMenu"),
      }}
    />
  );
}

const TEMPLATE_BUTTON_ICONS: Record<TemplateButton["type"], LucideIcon> = {
  QUICK_REPLY: Reply,
  URL: ExternalLink,
  PHONE_NUMBER: Phone,
  COPY_CODE: Copy,
  FLOW: ClipboardList,
  OTHER: Reply,
};

function TemplateHeader({
  header,
  message,
  t,
}: {
  header: TemplateMessageHeader;
  message: Message;
  t: ReturnType<typeof useTranslations>;
}) {
  if (header.type === "text") {
    return (
      <p className="mt-1 break-words text-sm font-semibold">{header.text}</p>
    );
  }
  if (!header.url) {
    const label =
      header.type === "image"
        ? t("photo")
        : header.type === "video"
          ? t("video")
          : t("document");
    return (
      <div className="mt-1">
        <MediaUnavailable label={label} t={t} />
      </div>
    );
  }
  const media = { ...message, media_url: header.url };
  return (
    <div className="mt-1">
      {header.type === "image" ? (
        <MediaImageBubble message={media} t={t} />
      ) : header.type === "video" ? (
        <MediaVideoBubble message={media} t={t} />
      ) : (
        <MediaDocumentBubble message={media} t={t} />
      )}
    </div>
  );
}

function failureReason(message: Message): string | null {
  if (message.status !== "failed" || !message.error_title) return null;
  return message.error_details
    ? `${message.error_title} — ${message.error_details}`
    : message.error_title;
}

function StatusIcon({
  status,
  title,
}: {
  status: Message["status"];
  /** Tooltip for the failed state — Meta's reason, when we have one. */
  title?: string | null;
}) {
  switch (status) {
    case "sending":
      return <Clock className="size-3.5" />;
    case "sent":
      return <Check className="size-4" />;
    case "delivered":
      return <CheckCheck className="size-4" />;
    case "read":
      return <CheckCheck className="size-4 text-blue-500" />;
    case "failed":
      return (
        <span className="inline-flex" title={title ?? undefined}>
          <XCircle className="size-3.5 text-red-600 dark:text-red-400" />
        </span>
      );
    default:
      return null;
  }
}

/** Message text with the time behind its last word, or below when it is full. */
function Words({ text, meta, className }: { text: string; meta?: ReactNode; className?: string }) {
  return (
    <p className={cn("flow-root whitespace-pre-wrap wrap-anywhere text-[14.3px] leading-5", className)}>
      <LinkifyText text={text} />
      {meta}
    </p>
  );
}

function MessageContent({
  message,
  template,
  t,
  meta,
  onOpenMedia,
}: {
  message: Message;
  template: MessageTemplate | null;
  t: ReturnType<typeof useTranslations>;
  /** Time and ticks. */
  meta: ReactNode;
  onOpenMedia?: (messageId: string) => void;
}) {
  // Passed to the media bubbles as a no-arg callback; `undefined` when the
  // parent wired up no viewer, which is what makes them non-clickable.
  const openMedia = onOpenMedia ? () => onOpenMedia(message.id) : undefined;
  const metaBelow = <div className="flow-root">{meta}</div>;

  switch (message.content_type) {
    case "text":
      return (
        <Words text={message.content_text ?? ""} meta={meta} />
      );

    case "image":
      return (
        <div>
          {message.media_url ? (
            <MediaImageBubble message={message} onOpen={openMedia} t={t} />
          ) : (
            <MediaUnavailable label={t("photo")} t={t} />
          )}
          {message.content_text ? <Words text={message.content_text} meta={meta} className="mt-1" /> : metaBelow}
        </div>
      );

    case "video":
      return (
        <div>
          {message.media_url ? (
            <MediaVideoBubble message={message} onOpen={openMedia} t={t} />
          ) : (
            <MediaUnavailable label={t("video")} t={t} />
          )}
          {message.content_text ? <Words text={message.content_text} meta={meta} className="mt-1" /> : metaBelow}
        </div>
      );

    case "audio":
      return (
        <div>
          {message.media_url ? (
            <MediaAudioBubble message={message} t={t} />
          ) : (
            <MediaUnavailable label={t("audio")} t={t} />
          )}
          {metaBelow}
        </div>
      );

    case "document":
      return (
        <div>
          {message.media_url
            ? <MediaDocumentBubble message={message} t={t} />
            : <MediaUnavailable label={message.content_text || t("document")} t={t} />}
          {metaBelow}
        </div>
      );

    case "template": {
      // Without a stored body (rows from before the fix of issue #483) the
      // template's name is shown.
      const view = templateMessageView(message, template);
      return (
        <div>
          <span className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <LayoutTemplate className="size-3" />
            {t("template")}
          </span>
          {view.header && (
            <TemplateHeader header={view.header} message={message} t={t} />
          )}
          {message.content_text ? (
            <Words text={message.content_text} meta={view.footer ? undefined : meta} />
          ) : (
            message.template_name && (
              <p className="flow-root wrap-anywhere text-sm italic opacity-80">
                {message.template_name}
                {!view.footer && meta}
              </p>
            )
          )}
          {view.footer && (
            <p className="mt-1 flow-root wrap-anywhere text-xs text-muted-foreground">
              {view.footer}
              {meta}
            </p>
          )}
          {view.buttons.length > 0 && (
            <div className="mt-2 flex flex-col border-t border-foreground/10">
              {view.buttons.map((button, i) => {
                const Icon = TEMPLATE_BUTTON_ICONS[button.type];
                return (
                  <span
                    key={i}
                    className="flex items-center justify-center gap-1.5 border-t border-foreground/10 py-2 text-sm font-medium text-primary first:border-t-0"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{button.text}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    case "location":
      return (
        <div>
          <div className="flex items-center gap-2 text-sm">
            <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>{message.content_text || t("locationShared")}</span>
          </div>
          {metaBelow}
        </div>
      );

    case "interactive": {
      // Three cases share content_type='interactive':
      //  - OUTBOUND with payload (composer / automation / Flow send after
      //    migration 035): render the buttons/list as they appear on the phone.
      //  - INBOUND tap (customer chose an option, sender_type='customer'):
      //    no payload; show the tapped option's title with a reply affordance
      //    so agents can tell it's a tap, not the customer typing.
      //  - OUTBOUND with NO payload (legacy bot/Flow sends from before
      //    migration 035 backfilled the column): show the body text plainly —
      //    it is our own message, NOT a customer tap.
      if (message.interactive_payload) {
        return (
          <div>
            <LocalizedInteractivePreview payload={message.interactive_payload} />
            {metaBelow}
          </div>
        );
      }
      if (message.sender_type === "customer") {
        return (
          <div className="flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <CornerDownLeft className="h-3 w-3" />
              {t("buttonReply")}
            </span>
            <Words text={message.content_text || t("interactiveReply")} meta={meta} />
          </div>
        );
      }
      return <Words text={message.content_text || t("interactiveReply")} meta={meta} />;
    }

    default:
      return <Words text={message.content_text || t("unsupported")} meta={meta} />;
  }
}

/** Under which post a comment stands, or which story it answers. */
function AboutLine({ about, isAgent, menu }: { about: NonNullable<Message["about"]>; isAgent: boolean; menu?: ReactNode }) {
  const t = useTranslations("Inbox.about");
  const url = about.kind === "comment" ? about.post_url : about.url;
  const Icon = about.kind === "comment" ? MessageCircle : CircleDashed;
  const label = about.kind === "story" ? t("story") : isAgent ? t("publicReply") : t(about.post_text ? "comment" : "commentOnly");
  const line = (
    <>
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="shrink-0 font-medium">{label}</span>
      {about.kind === "comment" && about.post_text && <span className="truncate">{about.post_text}</span>}
    </>
  );
  const className = "flex min-w-0 items-center gap-1";
  return (
    <div className="mb-1 flex max-w-72 items-center gap-1 text-xs text-muted-foreground">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" title={t("open")} className={cn(className, "hover:underline")}>{line}</a>
      ) : (
        <span className={className}>{line}</span>
      )}
      {menu && <span className="ml-auto">{menu}</span>}
    </div>
  );
}

export function MessageBubble({
  message,
  template = null,
  reply,
  reactions,
  onToggleReaction,
  onOpenMedia,
  sayStatus,
  onRetry,
  menu,
}: MessageBubbleProps) {
  const t = useTranslations("Inbox.bubble");
  const locale = useLocale();
  const comment = message.about?.kind === "comment" ? message.about : null;

  const isAgent = message.sender_type === "agent" || message.sender_type === "bot";
  const failure = isAgent ? failureReason(message) : null;

  if (comment?.deleted) return <p className="text-xs italic text-muted-foreground">{t("commentDeleted")}</p>;

  // Floats behind the last word of a text, see Words.
  const meta = (
    <span className="float-right mt-1.25 ml-3 inline-flex h-3.75 items-center gap-1 text-xs leading-none whitespace-nowrap text-muted-foreground">
      {message.ai_generated && (
        <span className="inline-flex items-center gap-0.5" title={t("aiBadgeTitle")}>
          <Sparkles className="size-3" />
          {t("aiBadge")}
        </span>
      )}
      <span>
        {clockTime(message.created_at, locale)}
        {comment?.hidden && ` · ${t("hidden")}`}
        {sayStatus && isAgent && !comment && (message.status === "read" || message.status === "delivered") && ` · ${t(message.status === "read" ? "seen" : "delivered")}`}
      </span>
      {isAgent && <StatusIcon status={message.status} title={failure} />}
    </span>
  );

  // Row alignment + width cap are owned by <MessageActions> so its hover
  // group matches the bubble's content area, not the full row.
  return (
    <div
      className={cn(
        "flex flex-col",
        isAgent ? "items-end" : "items-start",
      )}
    >
      <div
        data-testid="bubble"
        className={cn(
          "relative max-w-full rounded-[14px] px-2.25 py-1.5 text-foreground [--muted-foreground:color-mix(in_oklab,var(--foreground)_70%,transparent)] shadow-[0_1px_0.5px_rgb(11_20_26/0.13)]",
          isAgent ? "rounded-br-sm bg-bubble" : "rounded-bl-sm bg-bubble-in",
          comment?.hidden && "opacity-60",
        )}
      >
        {message.auto && (
          <p className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Zap className="size-3 shrink-0" aria-hidden />
            {t(`auto.${message.auto}`)}
          </p>
        )}
        {message.about && <AboutLine about={message.about} isAgent={isAgent} menu={menu} />}
        {reply && (
          <ReplyQuote
            authorLabel={reply.authorLabel}
            preview={reply.preview}
          />
        )}
        <MessageContent
          message={message}
          template={template}
          t={t}
          meta={meta}
          onOpenMedia={onOpenMedia}
        />
      </div>
      {failure && (
        <p
          className="mt-0.5 px-1 text-xs leading-tight text-red-700 dark:text-red-400"
          title={failure}
        >
          {t("notDelivered")}: {failure}
        </p>
      )}
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-0.5 px-1 text-xs font-medium text-primary hover:underline">
          {t("sendAgain")}
        </button>
      )}
      {reactions && reactions.length > 0 && onToggleReaction && (
        <MessageReactions
          reactions={reactions}
          onToggle={onToggleReaction}
        />
      )}
    </div>
  );
}
