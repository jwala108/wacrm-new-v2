import { useMemo, useSyncExternalStore } from "react";

/** Half-typed messages by chat, on this device, apart for each member. */
type Drafts = Record<string, string>;

const key = (userId: string) => `wacrm:inbox:drafts:${userId}`;

function read(userId: string | undefined): string | null {
  try {
    return userId ? localStorage.getItem(key(userId)) : null;
  } catch {
    // localStorage can throw in private-browsing / sandboxed contexts.
    return null;
  }
}

export function parseDrafts(raw: string | null): Drafts {
  try {
    return (raw && (JSON.parse(raw) as Drafts)) || {};
  } catch {
    return {};
  }
}

export function getDraft(userId: string | undefined, conversationId: string): string {
  return parseDrafts(read(userId))[conversationId] ?? "";
}

export function saveDraft(userId: string | undefined, conversationId: string, text: string): void {
  if (!userId) return;
  const { [conversationId]: before, ...others } = parseDrafts(read(userId));
  const next = text.trim() ? text : undefined;
  if (before === next) return;
  try {
    localStorage.setItem(key(userId), JSON.stringify(next ? { ...others, [conversationId]: next } : others));
  } catch {
    // Best effort; the text is still in the box.
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

/** Read again on each render, so it is up to date when another chat opens. */
export function useDrafts(userId: string | undefined): Drafts {
  const raw = useSyncExternalStore(subscribe, () => read(userId), () => null);
  return useMemo(() => parseDrafts(raw), [raw]);
}
