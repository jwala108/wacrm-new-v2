"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { UsersRound } from "lucide-react";
import { toast } from "sonner";

import { ChannelIcon } from "@/components/inbox/row-icons";
import { SideSheet } from "@/components/settings/meta-pages/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCan } from "@/hooks/use-can";
import { memberName, useMembers } from "@/hooks/use-members";
import { otherContact, searchPattern } from "@/lib/inbox/join";
import { createClient } from "@/lib/supabase/client";
import type { Contact } from "@/types";

type Person = Pick<Contact, "id" | "name" | "phone" | "instagram_id" | "instagram_username" | "messenger_id" | "said_phone" | "owner_id" | "lead_stage_id"> & {
  lead_stages: { name: string } | null;
};
const FIELDS = "id, name, phone, instagram_id, instagram_username, messenger_id, said_phone, owner_id, lead_stage_id, lead_stages!lead_stage_id(name)";

/** Everything in the inbox changed: the chat that is open may be gone. */
const openChatOf = async (contactId: string) => {
  const { data } = await createClient().from("conversations").select("id").eq("contact_id", contactId).limit(1);
  window.location.assign(data?.[0] ? `/inbox?c=${data[0].id}` : "/inbox");
};

/**
 * Instagram and Messenger tell no phone number, so one person can be two
 * contacts. Offers to join them, and to separate them again.
 */
export function JoinBox({ contactId, className }: { contactId: string; className?: string }) {
  const t = useTranslations("Inbox.join");
  const canEdit = useCan("send-messages");
  const [loaded, setLoaded] = useState<{ of: string; me: Person; joinId: string | null; same: Person | null } | null>(null);
  const [finding, setFinding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [other, setOther] = useState<Person | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [{ data: me }, { data: joins }] = await Promise.all([
      supabase.from("contacts").select(FIELDS).eq("id", contactId).maybeSingle<Person>(),
      supabase.from("contact_joins").select("id").eq("contact_id", contactId).order("created_at", { ascending: false }).limit(1),
    ]);
    if (!me) return;
    const { data: same } = me.said_phone && !me.phone
      ? await supabase.from("contacts").select(FIELDS).eq("phone_normalized", me.said_phone.replace(/\D/g, "")).is("deleted_at", null).neq("id", contactId).limit(1).returns<Person[]>()
      : { data: null };
    setLoaded({ of: contactId, me, joinId: joins?.[0]?.id ?? null, same: same?.[0] ?? null });
  }, [contactId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // A number written in the open chat brings the question up at once.
    const supabase = createClient();
    const channel = supabase
      .channel(`join-box:${contactId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "contacts", filter: `id=eq.${contactId}` }, () => void load())
      .subscribe();
    return () => void supabase.removeChannel(channel);
  }, [contactId, load]);

  if (loaded?.of !== contactId || !canEdit) return null;
  const { me, joinId, same } = loaded;

  async function separate() {
    if (!joinId || !window.confirm(t("separateAsk"))) return;
    setBusy(true);
    const { error } = await createClient().rpc("split_contacts", { p_join_id: joinId });
    if (error) {
      setBusy(false);
      toast.error(t(error.code === "42501" ? "notYours" : "failed"));
      return;
    }
    await openChatOf(contactId);
  }

  const onPages = Boolean(me.instagram_id || me.messenger_id);
  if (!joinId && (!onPages || me.phone)) return null;
  return (
    <section className={className} aria-label={t(joinId ? "samePerson" : "find")}>
      {joinId ? (
        <>
          <h4 className="px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">{t("samePerson")}</h4>
          <ul className="mt-2 space-y-1.5 px-1 text-sm">
            {me.phone && <li className="flex items-center gap-2"><ChannelIcon channel="whatsapp" />{me.phone}</li>}
            {me.instagram_id && <li className="flex items-center gap-2"><ChannelIcon channel="instagram" />{me.instagram_username ? `@${me.instagram_username}` : "Instagram"}</li>}
            {me.messenger_id && <li className="flex items-center gap-2"><ChannelIcon channel="messenger" />Messenger</li>}
          </ul>
          <Button variant="outline" size="sm" className="mt-2" disabled={busy} onClick={() => void separate()}>{t("separate")}</Button>
        </>
      ) : same ? (
        <div className="space-y-2 rounded-lg bg-muted px-3 py-2.5">
          <p className="text-sm font-medium">{t("isThis", { name: same.name || same.phone })}</p>
          <p className="text-xs text-muted-foreground">{t("isThisText", { phone: same.phone })}</p>
          <Button size="sm" onClick={() => setOther(same)}>{t("look")}</Button>
        </div>
      ) : null}
      {!joinId && (finding
        ? <FindContact me={me} onPick={setOther} />
        : <button type="button" onClick={() => setFinding(true)} className="mt-2 flex items-center gap-1.5 px-1 text-xs font-medium text-primary hover:underline"><UsersRound className="size-3" />{t("find")}</button>)}
      {other && <JoinSheet me={me} other={other} onClose={() => setOther(null)} />}
    </section>
  );
}

function FindContact({ me, onPick }: { me: Person; onPick: (person: Person) => void }) {
  const t = useTranslations("Inbox.join");
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ text: string; people: Person[] } | null>(null);
  useEffect(() => {
    const filter = searchPattern(text);
    if (!filter) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data } = await createClient().from("contacts").select(FIELDS)
        .or(filter).is("deleted_at", null).neq("id", me.id).order("name").limit(20).returns<Person[]>();
      if (!cancelled) setFound({ text, people: (data ?? []).filter((p) => otherContact(me, p)).slice(0, 6) });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [text, me]);
  const shown = found?.text === text ? found.people : null;
  return (
    <div className="mt-2 space-y-1.5">
      <label className="block px-1 text-xs font-medium text-muted-foreground" htmlFor="join-search">{t("find")}</label>
      <Input id="join-search" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t("nameOrPhone")} />
      {shown?.map((person) => (
        <button key={person.id} type="button" onClick={() => onPick(person)} className="block w-full truncate rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-muted">
          {[person.name, person.phone || (person.instagram_username && `@${person.instagram_username}`)].filter(Boolean).join(", ")}
        </button>
      ))}
      {shown?.length === 0 && <p className="px-1 text-xs text-muted-foreground">{t("nobody")}</p>}
    </div>
  );
}

/** Which of the two stays in name, stage and member. The rest comes together. */
function JoinSheet({ me, other, onClose }: { me: Person; other: Person; onClose: () => void }) {
  const t = useTranslations("Inbox.join");
  const members = useMembers();
  // The one with the number stays: it is where WhatsApp goes.
  const [gone, keep] = me.phone ? [other, me] : [me, other];
  const sides = [gone, keep];
  // A name Instagram gave is worth less than one somebody typed.
  const [pick, setPick] = useState({ name: keep.name ? 1 : 0, stage: 1, owner: keep.owner_id ? 1 : 0 });
  const [busy, setBusy] = useState(false);

  async function join() {
    setBusy(true);
    const { error } = await createClient().rpc("join_contacts", {
      p_keep: keep.id,
      p_gone: gone.id,
      p_name: sides[pick.name].name ?? "",
      p_stage_id: sides[pick.stage].lead_stage_id ?? null,
      p_owner_id: sides[pick.owner].owner_id ?? null,
    });
    if (error) {
      setBusy(false);
      toast.error(t(error.code === "42501" ? "notYours" : error.message === "two people" ? "twoPeople" : "failed"));
      return;
    }
    await openChatOf(keep.id);
  }

  const rows = [
    { key: "name" as const, label: t("name"), of: (p: Person) => p.name || p.phone },
    { key: "stage" as const, label: t("stage"), of: (p: Person) => p.lead_stages?.name || t("none") },
    { key: "owner" as const, label: t("givenTo"), of: (p: Person) => memberName(members.find((m) => m.user_id === p.owner_id)) || t("nobodyYet") },
  ];
  const from = (p: Person) => (p.phone ? "whatsapp" : p.instagram_id ? "instagram" : "messenger");
  return (
    <SideSheet
      title={t("title")}
      sub={t("sub")}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button disabled={busy} onClick={() => void join()}>{t("join")}</Button>
        </>
      }
    >
      <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-x-4 gap-y-4 text-sm">
        <span />
        {sides.map((p) => (
          <span key={p.id} className="flex items-center gap-1.5 font-medium"><ChannelIcon channel={from(p)} />{t(`on.${from(p)}`)}</span>
        ))}
        {rows.map(({ key, label, of }) => (
          <div key={key} role="radiogroup" aria-label={label} className="contents">
            <span className="text-muted-foreground">{label}</span>
            {sides.map((p, i) => (
              <label key={p.id} className="flex min-w-0 items-center gap-2">
                <input type="radio" name={`join-${key}`} checked={pick[key] === i} onChange={() => setPick({ ...pick, [key]: i })} className="size-4 shrink-0 accent-primary" />
                <span className="min-w-0 break-words">{of(p)}</span>
              </label>
            ))}
          </div>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{t("together")}</p>
      <p className="text-sm text-muted-foreground">{t("later")}</p>
    </SideSheet>
  );
}
