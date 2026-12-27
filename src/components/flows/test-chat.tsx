"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw, SendHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { customerSays, newTest } from "@/lib/flows/simulate";
import { ChatBubble } from "./chat-bubble";
import { useFlowEditor } from "./flow-editor-state";

/** Try the flow on screen, saved or not. Nothing leaves the browser. */
export function TestChat({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("Flows.test");
  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-sm">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription className="text-xs">{t("description")}</SheetDescription>
        </SheetHeader>
        <Chat />
      </SheetContent>
    </Sheet>
  );
}

function Chat() {
  const t = useTranslations("Flows.test");
  const { state, flow, tagNames } = useFlowEditor();
  const [test, setTest] = useState(newTest);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [test]);

  const say = (words: string, replyId?: string) => {
    setTest(customerSays({ ...state, fallback_policy: flow.fallback_policy }, test, words, replyId));
    setText("");
  };
  const word = state.trigger_type === "keyword" ? (state.trigger_config.keywords as string[] | undefined)?.[0] : null;

  return (
    <>
      <div role="log" aria-label={t("title")} className="flex flex-1 flex-col gap-2 overflow-y-auto bg-muted/50 px-4 py-4">
        {test.log.length === 0 && (
          <p className="m-auto text-center text-sm text-muted-foreground">
            {word ? t("startWith", { word }) : t("startAny")}
          </p>
        )}
        {test.log.map((entry, i) =>
          entry.kind === "customer" ? (
            <p
              key={i}
              className="ml-auto max-w-[240px] rounded-xl rounded-tr-sm bg-primary px-3 py-2 text-sm break-words whitespace-pre-wrap text-primary-foreground"
            >
              {entry.text}
            </p>
          ) : entry.kind === "bot" ? (
            <ChatBubble
              key={i}
              message={entry}
              onPick={
                i === test.log.length - 1 && !test.ended ? (o) => say(o.title, o.id) : undefined
              }
            />
          ) : (
            <p key={i} className="mx-auto max-w-[280px] text-center text-xs break-words text-muted-foreground">
              {t(entry.code)}
              {entry.detail && <>: {tagNames.get(entry.detail) ?? entry.detail}</>}
            </p>
          ),
        )}
        <div ref={end} />
      </div>
      <form
        className="flex items-center gap-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) say(text);
        }}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("restart")}
          title={t("restart")}
          onClick={() => setTest(newTest())}
        >
          <RotateCcw />
        </Button>
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={test.ended}
          placeholder={test.ended ? t("over") : t("placeholder")}
          aria-label={t("placeholder")}
          autoFocus
        />
        <Button type="submit" size="icon" aria-label={t("send")} disabled={test.ended || !text.trim()}>
          <SendHorizontal />
        </Button>
      </form>
    </>
  );
}
