"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { canTakeLeads, memberName, useMembers } from "@/hooks/use-members";
import { starterNodes } from "@/lib/flows/starter";
import { INTERACTIVE_LIMITS } from "@/lib/whatsapp/meta-api";
import { TriggerFields, type FlowTrigger } from "./trigger-bar";

interface ReadyMade {
  slug: string;
  name: string;
  description: string;
}

/** Three questions make a flow that works: when, what, who. */
export function NewFlowDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("Flows.new");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <NewFlowForm />
      </DialogContent>
    </Dialog>
  );
}

function NewFlowForm() {
  const t = useTranslations("Flows.new");
  const router = useRouter();
  const members = useMembers().filter(canTakeLeads);
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState<FlowTrigger>("keyword");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [buttons, setButtons] = useState(["", "", ""]);
  const [then, setThen] = useState("team");
  const [creating, setCreating] = useState(false);
  const [readyMade, setReadyMade] = useState<ReadyMade[]>([]);

  useEffect(() => {
    void fetch("/api/flows/templates")
      .then((res) => (res.ok ? res.json() : { templates: [] }))
      .then((json: { templates: ReadyMade[] }) => setReadyMade(json.templates))
      .catch(() => {});
  }, []);

  async function create(body: Record<string, unknown>) {
    setCreating(true);
    try {
      const res = await fetch("/api/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error);
      router.push(`/flows/${json.flow.id}`);
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("error"));
      setCreating(false);
    }
  }

  const ready = name.trim() && text.trim() && (trigger !== "keyword" || keywords.length > 0);

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || creating) return;
        void create({
          name,
          trigger_type: trigger,
          trigger_config: trigger === "keyword" ? { keywords } : {},
          entry_node_id: "start",
          nodes: starterNodes({ text, buttons, then }),
        });
      }}
    >
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label={t("name")}
        placeholder={t("name")}
      />

      <Part n={1} title={t("when")}>
        <TriggerFields
          type={trigger}
          keywords={keywords}
          onChange={(type, words) => {
            setTrigger(type);
            setKeywords(words);
          }}
        />
      </Part>

      <Part n={2} title={t("what")}>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t("what")}
          placeholder={t("whatPlaceholder")}
          rows={3}
        />
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {buttons.map((b, i) => (
            <Input
              key={i}
              value={b}
              maxLength={INTERACTIVE_LIMITS.buttonTitleMaxLength}
              onChange={(e) => setButtons(buttons.map((x, j) => (j === i ? e.target.value : x)))}
              aria-label={t("button", { n: i + 1 })}
              placeholder={t("button", { n: i + 1 })}
            />
          ))}
        </div>
      </Part>

      <Part n={3} title={t("who")}>
        <Select value={then} onValueChange={(v) => v && setThen(v)}>
          <SelectTrigger aria-label={t("who")} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="team">{t("team")}</SelectItem>
            {members.map((m) => (
              <SelectItem key={m.user_id} value={m.user_id}>
                {memberName(m)}
              </SelectItem>
            ))}
            <SelectItem value="end">{t("nobody")}</SelectItem>
          </SelectContent>
        </Select>
      </Part>

      <div className="flex justify-end">
        <Button type="submit" disabled={!ready || creating}>
          {creating && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("create")}
        </Button>
      </div>

      {readyMade.length > 0 && (
        <div className="border-t border-border pt-4">
          <p className="mb-1 text-xs text-muted-foreground">{t("readyMade")}</p>
          {readyMade.map((f) => (
            <button
              key={f.slug}
              type="button"
              disabled={creating}
              onClick={() => void create({ template_slug: f.slug })}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted disabled:opacity-50"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground">{f.name}</span>
                <span className="block text-xs text-muted-foreground">{f.description}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

function Part({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-foreground">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-soft text-xs text-primary">
          {n}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}
