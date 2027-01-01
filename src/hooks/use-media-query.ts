import { useCallback, useSyncExternalStore } from "react";

/** Follows a media query; false on the server. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** Below Tailwind's `lg`: one thing at a time, with the bar at the bottom. */
export const usePhone = () => useMediaQuery("(max-width: 63.99rem)");
