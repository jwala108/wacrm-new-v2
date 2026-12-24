"use client";

import { useCallback, useEffect, useState } from "react";

import type { AdReport } from "@/lib/ads/report";
import { browserTimeZone, type BoardRange } from "@/lib/dashboard/board";

/** Leads, spend and names per ad for the period. `report` is null until it is there. */
export function useAdReport(days: BoardRange) {
  const [loaded, setLoaded] = useState<{ days: BoardRange; report: AdReport | null } | null>(null);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ days: String(days), tz: browserTimeZone() });
    fetch(`/api/ads/report?${query}`, { signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setLoaded({ days, report: (await res.json()) as AdReport });
      })
      .catch((err) => {
        if (abort.signal.aborted) return;
        console.error("[ad report] load failed:", err);
        setLoaded({ days, report: null });
      });
    return () => abort.abort();
  }, [days, again]);

  const current = loaded?.days === days ? loaded : null;
  return {
    report: current?.report ?? null,
    failed: current !== null && current.report === null,
    reload: useCallback(() => setAgain((n) => n + 1), []),
  };
}
