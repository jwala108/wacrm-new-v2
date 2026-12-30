"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";

import { CloseLead } from "@/components/drip/close-lead";
import { FollowUpForm } from "@/components/drip/follow-up-form";
import { Box, List, Pill, Row } from "@/components/drip/parts";
import type { FollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import type { Need } from "@/lib/drip/types";
import { createClient } from "@/lib/supabase/client";
import { contactHandle } from "@/lib/whatsapp/wa-identity";

const SHOWN = 100;

/** Why a lead is on the list, in words. */
export function useNeedText() {
  const t = useTranslations("Drip.needsYou");
  return ({ reason, detail }: Pick<Need, "reason" | "detail">) => {
    const text = t(`reason.${reason}`);
    if (reason === "other_date" && detail) return `${text} ${t("theySaid", { words: detail })}`;
    if (detail && ["payment_due", "documents_due", "documents_in", "refund_due", "order_check"].includes(reason)) return `${text} ${detail}`;
    if (reason !== "not_delivered" || !detail) return text;
    if (detail === "missing_value") return t("missingValue");
    if (detail === "uncertain") return t("uncertain");
    return `${text} ${t("whatsappSays", { reason: detail })}`;
  };
}

export function NeedsYou({ setup, canEdit, onChanged }: { setup: FollowUpSetup; canEdit: boolean; onChanged: () => void }) {
  const t = useTranslations("Drip.needsYou");
  const needText = useNeedText();
  const { accountId } = useAuth();
  const [data, setData] = useState<{ rows: Need[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dating, setDating] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data: rows, count, error } = await createClient()
      .from("needs_you")
      .select("*, contact:contacts!inner(id, name, phone, email, company, wa_username, opted_out_at)", { count: "exact" })
      .eq("account_id", accountId)
      .is("resolved_at", null)
      .order("created_at")
      .limit(SHOWN);
    setFailed(Boolean(error));
    if (!error) setData({ rows: rows as unknown as Need[], total: count ?? rows.length });
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    if (!accountId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`needs-you:${accountId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "needs_you", filter: `account_id=eq.${accountId}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [accountId, load]);

  const done = () => {
    setDating(null);
    void load();
    onChanged();
  };

  return (
    <Box title={t("title")} text={t("text")} aside={data && data.total > 0 ? <Pill tone="todo">{data.total}</Pill> : undefined}>
      {failed ? (
        <p className="text-sm text-destructive">{t("loadFailed")}</p>
      ) : data === null ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : data.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <List>
          {data.rows.map((need) => {
            const name = need.contact.name || contactHandle(need.contact);
            return (
              <Row key={need.id}>
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate text-sm font-semibold text-foreground">{name}</p>
                  <p className="text-sm break-words text-muted-foreground">{needText(need)}</p>
                </div>
                {need.conversation_id && (
                  <Link
                    href={`/inbox?c=${need.conversation_id}`}
                    aria-label={t("openChatFor", { name })}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    {t("openChat")}
                  </Link>
                )}
                {canEdit && (
                  <>
                    {/* Without a chat there is nobody on WhatsApp to write to yet. */}
                    {need.conversation_id && !need.contact.opted_out_at && (
                      <Button
                        variant="outline"
                        aria-expanded={dating === need.id}
                        aria-label={t("setDateFor", { name })}
                        onClick={() => setDating(dating === need.id ? null : need.id)}
                      >
                        {t("setDate")}
                      </Button>
                    )}
                    <CloseLead contactId={need.contact_id} name={name} stages={setup.stages} onClosed={done} />
                  </>
                )}
                {dating === need.id && (
                  <div className="flex basis-full justify-end">
                    <div className="w-full max-w-xs">
                      <FollowUpForm contact={need.contact} setup={setup} quick onSaved={done} onCancel={() => setDating(null)} />
                    </div>
                  </div>
                )}
              </Row>
            );
          })}
        </List>
      )}
      {data && data.total > data.rows.length && (
        <p className="text-sm text-muted-foreground">{t("more", { count: data.total - data.rows.length })}</p>
      )}
    </Box>
  );
}
