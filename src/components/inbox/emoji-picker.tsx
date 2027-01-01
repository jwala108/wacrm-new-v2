"use client";

import { useState } from "react";
import { Smile } from "lucide-react";
import { useTranslations } from "next-intl";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// shortcut: the everyday emojis without a search by name; the computer's own
// picker has the rest. Take an emoji library when somebody misses one.
const GROUPS = {
  smileys: "😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😌 😍 🥰 😘 😋 😛 😜 🤪 🤗 🤭 🤫 🤔 😐 😏 🙄 😬 😴 😷 🤒 🥳 😎 🤓 😕 😟 😮 😲 😳 🥺 😢 😭 😤 😡 🤯 😱 😓 🤝",
  hands: "👍 👎 👌 ✌️ 🤞 🤙 👈 👉 👆 👇 ☝️ ✋ 👋 👏 🙌 🙏 💪 ✍️ 🤳 👀 🙋 🤷 🤦 👨 👩 👦 👧 👶 👴 👵 👨‍👩‍👧 💃",
  hearts: "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💖 💯 ✨ ⭐ 🌟 🔥 🎉 🎊 🎁 🎂 🏆 🥇 🌹 🌸 💐 🌞 🌙 🌈 🪔 ☕ 🍕 🍫",
  things: "💰 💵 💳 🧾 📈 📉 📊 💼 🛒 🛍️ 📦 🚚 🏠 🏢 🏥 🏫 🚗 🛵 ✈️ 📍 🗺️ 📅 ⏰ ⏳ 📞 📱 💻 📧 📝 📄 📎 📷 🎥 🎧 🔗 🔒 🔑 💡 🔧 📚 🎓 👗 👟 💍 💊 🎫",
  signs: "✅ ☑️ ✔️ ❌ ❎ ⚠️ 🚫 ❗ ❓ ➡️ ⬅️ ⬆️ ⬇️ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🆕 🆓 🆗 🔔 📢 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ ♻️",
} as const;

const RECENT_KEY = "wacrm:inbox:recent-emojis";
const RECENT = 16;

function readRecent(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((e): e is string => typeof e === "string").slice(0, RECENT) : [];
  } catch {
    return [];
  }
}

export function EmojiPicker({ disabled, onPick, className }: { disabled?: boolean; onPick: (emoji: string) => void; className?: string }) {
  const t = useTranslations("Inbox.emoji");
  const [recent, setRecent] = useState<string[]>([]);

  const pick = (emoji: string) => {
    onPick(emoji);
    const next = [emoji, ...readRecent().filter((e) => e !== emoji)].slice(0, RECENT);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // No storage: nothing is remembered.
    }
  };
  const groups: [string, readonly string[]][] = [
    ...(recent.length > 0 ? [["recent", recent] as [string, string[]]] : []),
    ...Object.entries(GROUPS).map(([name, list]) => [name, list.split(" ")] as [string, string[]]),
  ];

  return (
    // The recent ones are read on opening, so they don't move under the mouse.
    <Popover onOpenChange={(open) => open && setRecent(readRecent())}>
      <PopoverTrigger disabled={disabled} aria-label={t("open")} title={t("open")} className={className}>
        <Smile className="size-5.25" />
      </PopoverTrigger>
      {/* Focus stays where it is, so that typing goes on after a pick. */}
      <PopoverContent side="top" align="start" sideOffset={12} finalFocus={false} className="max-h-80 w-85 max-w-[calc(100vw-1.5rem)] gap-1 overflow-y-auto rounded-2xl">
        {groups.map(([name, list]) => (
          <section key={name} aria-label={t(name)}>
            <h3 className="px-1.5 pt-1 pb-0.5 text-xs text-muted-foreground">{t(name)}</h3>
            <div className="grid grid-cols-8">
              {list.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  onClick={() => pick(emoji)}
                  className="flex aspect-square items-center justify-center rounded-lg text-[22px] leading-none hover:bg-muted"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </section>
        ))}
      </PopoverContent>
    </Popover>
  );
}
