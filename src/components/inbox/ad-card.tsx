"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, Play } from "lucide-react";

import { MetaIcon } from "@/components/inbox/row-icons";
import { safeReferralUrl, type ContactReferralSource } from "@/lib/contacts/referral-source";
import { createClient } from "@/lib/supabase/client";

interface AdClick {
  id: string;
  message_id: string;
  clicked_at: string;
  referral: ContactReferralSource;
  picture: string | null;
}

/** The ad clicks of a contact, by WhatsApp's ID of the message that came with each. */
export function useAdClicks(contactId: string | undefined, newest: string | null | undefined) {
  const [loaded, setLoaded] = useState<{ contactId: string; clicks: AdClick[] } | null>(null);
  useEffect(() => {
    if (!contactId) return;
    let cancelled = false;
    const load = () =>
      createClient().from("ad_clicks").select("id, message_id, clicked_at, referral, picture")
        .eq("contact_id", contactId).order("clicked_at").limit(50)
        .then(({ data }) => !cancelled && data && setLoaded({ contactId, clicks: data as AdClick[] }));
    void load();
    // The click is saved a moment after its message.
    const again = setTimeout(load, 3000);
    return () => {
      cancelled = true;
      clearTimeout(again);
    };
  }, [contactId, newest]);
  return useMemo(() => {
    const clicks = loaded && loaded.contactId === contactId ? loaded.clicks : [];
    return new Map(clicks.map((click, i) => [click.message_id, { click, again: i > 0 }]));
  }, [loaded, contactId]);
}

/** The ad the customer came from and what it wrote first, as in WhatsApp Business. */
export function AdCard({ click, again }: { click: AdClick; again: boolean }) {
  const t = useTranslations("AdEvents.card");
  const [broken, setBroken] = useState(false);
  const { referral } = click;
  const link = safeReferralUrl(referral.source_url);
  const video = referral.media_type === "video";
  const picture = broken ? null : (click.picture ?? safeReferralUrl(video ? referral.thumbnail_url : (referral.image_url ?? referral.thumbnail_url)));
  return (
    <div className="space-y-2 py-1" data-testid="ad-card">
      {again ? (
        <p className="text-center">
          <span className="rounded-full bg-muted px-3 py-1 text-[11px] font-medium text-muted-foreground">{t("again")}</span>
        </p>
      ) : null}
      <div className="w-80 max-w-[86%] overflow-hidden rounded-xl border border-border bg-card text-sm shadow-sm">
        {picture ? (
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- our storage or Meta's, of any size */}
            <img src={picture} alt={t("picture")} onError={() => setBroken(true)} className="max-h-48 w-full object-cover" />
            {video ? (
              <span className="absolute inset-0 m-auto grid size-11 place-items-center rounded-full bg-black/60 text-white">
                <Play aria-label={t("video")} className="size-5" />
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="space-y-1 p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <MetaIcon className="size-3.5 text-[#0866ff] dark:text-[#5b9dff]" />
            {t("from")}
          </p>
          {referral.headline ? <p className="font-semibold wrap-break-word">{referral.headline}</p> : null}
          {referral.body ? <p className="line-clamp-4 text-xs leading-relaxed whitespace-pre-line wrap-break-word text-muted-foreground">{referral.body}</p> : null}
          {link ? (
            <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 pt-0.5 text-xs font-medium text-primary hover:underline">
              {t("open")}
              <ExternalLink className="size-3" />
            </a>
          ) : null}
        </div>
        {referral.welcome_message ? (
          <div className="border-t border-border bg-muted/40 p-3">
            <p className="text-xs font-medium text-muted-foreground">{t("welcome")}</p>
            <p className="mt-1 text-sm whitespace-pre-line wrap-break-word">{referral.welcome_message}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
