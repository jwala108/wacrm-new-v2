'use client';

import { useCallback, useEffect, useState } from 'react';

/** What an agency route answers, and a way to ask again. */
export function useLoad<T>(url: string): { data: T | null; failed: boolean; load: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch(url).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    setFailed(!body);
    if (body) setData(body as T);
  }, [url]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  return { data, failed, load };
}
