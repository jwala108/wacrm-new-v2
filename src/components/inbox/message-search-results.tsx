"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";

const MIN_LENGTH = 2;
const WAIT_MS = 300;

interface FoundMessage {
  message_id: string;
  conversation_id: string;
  contact_name: string | null;
  contact_phone: string;
  sender_type: string;
  content_text: string;
  created_at: string;
}

/** The part of a long message around the words that were searched for. */
function excerpt(text: string, query: string): string {
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  const from = Math.max(0, at - 30);
  return (from > 0 ? "…" : "") + text.slice(from, from + 140);
}

/** Messages from all chats that contain the search text. */
export function MessageSearchResults({
  query,
  onOpen,
}: {
  query: string;
  onOpen: (conversationId: string, messageId: string) => void;
}) {
  const t = useTranslations("Inbox.conversationList");
  const locale = useLocale();
  const text = query.trim();
  const [found, setFound] = useState<{ text: string; rows: FoundMessage[]; failed: boolean } | null>(null);

  useEffect(() => {
    if (text.length < MIN_LENGTH) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const { data, error } = await createClient().rpc("search_messages", { p_query: text });
      if (!cancelled) setFound({ text, rows: (data ?? []) as FoundMessage[], failed: error !== null });
    }, WAIT_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text]);

  if (text.length < MIN_LENGTH) return null;
  const result = found?.text === text ? found : null;

  return (
    <section className="border-t border-border" aria-label={t("messagesFound")}>
      <h3 className="px-3 pb-1 pt-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        {t("messagesFound")}
      </h3>
      {!result ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{t("searching")}</p>
      ) : result.failed || result.rows.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {t(result.failed ? "searchFailed" : "noMessagesFound")}
        </p>
      ) : (
        result.rows.map((row) => (
          <button
            key={row.message_id}
            type="button"
            onClick={() => onOpen(row.conversation_id, row.message_id)}
            className="block w-full px-3 py-2 text-left hover:bg-muted/50"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-foreground">
                {row.contact_name || row.contact_phone}
              </span>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {new Date(row.created_at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}
              </span>
            </span>
            <span className="line-clamp-2 break-words text-xs text-muted-foreground">
              {row.sender_type !== "customer" && `${t("us")}: `}
              {excerpt(row.content_text, text)}
            </span>
          </button>
        ))
      )}
    </section>
  );
}
