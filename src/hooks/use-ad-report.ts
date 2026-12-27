"use client";

import { useCallback, useEffect, useState } from "react";

import { useFeature } from "@/hooks/use-view";
import type { AdReport } from "@/lib/ads/report";
import { browserTimeZone } from "@/lib/dashboard/board";
import type { Days } from "@/lib/dashboard/period";

/** Leads, spend and names per ad for the period. `report` is null until it is there. */
export function useAdReport({ from, to }: Days) {
  const [loaded, setLoaded] = useState<(Days & { report: AdReport | null }) | null>(null);
  const [again, setAgain] = useState(0);
  const on = useFeature("ad_reports");

  useEffect(() => {
    if (!on) return;
    const abort = new AbortController();
    const query = new URLSearchParams({ from, to, tz: browserTimeZone() });
    fetch(`/api/ads/report?${query}`, { signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setLoaded({ from, to, report: (await res.json()) as AdReport });
      })
      .catch((err) => {
        if (abort.signal.aborted) return;
        console.error("[ad report] load failed:", err);
        setLoaded({ from, to, report: null });
      });
    return () => abort.abort();
  }, [from, to, again, on]);

  const current = loaded?.from === from && loaded.to === to ? loaded : null;
  return {
    report: current?.report ?? null,
    failed: !on || (current !== null && current.report === null),
    reload: useCallback(() => setAgain((n) => n + 1), []),
  };
}
