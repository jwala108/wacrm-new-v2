import { useSyncExternalStore } from "react";

/** What Chrome hands out when the page can become an app. */
interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
}

let waiting: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

// It comes once, soon after the page opens, so this must be loaded with the shell.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    waiting = event as InstallPrompt;
    tell();
  });
  window.addEventListener("appinstalled", () => {
    waiting = null;
    tell();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Opens the browser's own question, or null where only its menu can do it. */
export function useInstallPrompt(): (() => void) | null {
  const event = useSyncExternalStore(subscribe, () => waiting, () => null);
  if (!event) return null;
  return () => {
    void event.prompt();
    // A prompt can be used once.
    waiting = null;
    tell();
  };
}
