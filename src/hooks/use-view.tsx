'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { NextIntlClientProvider, useLocale, useMessages } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { withNames, type Dictionary } from '@/lib/features/names';
import type { Feature, Part } from '@/lib/features/registry';
import { closedParts, EMPTY_VIEW, usableFeatures, type Closed, type RawView, type Viewer } from '@/lib/features/view';

/** Look at the CRM as somebody else: a role, or (for the agency) the client's owner. */
export type Preview = 'owner' | 'admin' | 'agent' | 'viewer';

interface ViewValue {
  closed: Map<Part, Closed>;
  features: Set<Feature>;
  preview: Preview | null;
  setPreview: (preview: Preview | null) => void;
}

const ViewContext = createContext<ViewValue | null>(null);
/** The last answer, so that hidden parts do not flash while the page asks again. */
export const VIEW_CACHE = 'crm-view';
const PREVIEW_KEY = 'crm-preview';

export function read<T>(storage: 'localStorage' | 'sessionStorage', key: string): T | null {
  try {
    return JSON.parse(window[storage].getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
export function write(storage: 'localStorage' | 'sessionStorage', key: string, value: unknown) {
  try {
    if (value === null) window[storage].removeItem(key);
    else window[storage].setItem(key, JSON.stringify(value));
  } catch {
    // Blocked storage: only the flash comes back.
  }
}

/** Knows what the person sees, and puts the business's own names into every text below it. */
export function ViewProvider({ children }: { children: ReactNode }) {
  const { user, accountRole, view, profile } = useAuth();
  const locale = useLocale();
  const messages = useMessages() as unknown as Dictionary;
  const [preview, setPreviewState] = useState<Preview | null>(() =>
    typeof window === 'undefined' ? null : read<Preview>('sessionStorage', PREVIEW_KEY),
  );
  const userId = user?.id ?? null;

  const { raw, viewer } = useMemo((): { raw: RawView; viewer: Viewer } => {
    if (view && accountRole) {
      const now = { raw: view, viewer: { role: accountRole, userId, visiting: profile?.visiting === true } };
      write('localStorage', VIEW_CACHE, now);
      return now;
    }
    const last = typeof window === 'undefined' ? null : read<{ raw: RawView; viewer: Viewer }>('localStorage', VIEW_CACHE);
    return last?.viewer?.userId === userId && last.raw ? last : { raw: EMPTY_VIEW, viewer: { role: null, userId, visiting: false } };
  }, [view, accountRole, userId, profile?.visiting]);

  const setPreview = useCallback((next: Preview | null) => {
    write('sessionStorage', PREVIEW_KEY, next);
    setPreviewState(next);
  }, []);

  // Only those who decide what others see may look as them.
  const mayPreview = viewer.visiting || viewer.role === 'owner' || viewer.role === 'admin';
  const shown = mayPreview ? preview : null;
  const value = useMemo((): ViewValue => {
    const as: Viewer = shown ? { role: shown, userId: null, visiting: false } : viewer;
    return { closed: closedParts(raw, as), features: usableFeatures(raw, as), preview: shown, setPreview };
  }, [raw, viewer, shown, setPreview]);
  const named = useMemo(() => withNames(messages, raw.labels, locale), [messages, raw.labels, locale]);

  return (
    <ViewContext.Provider value={value}>
      {named === messages ? children : (
        <NextIntlClientProvider locale={locale} messages={named as never}>{children}</NextIntlClientProvider>
      )}
    </ViewContext.Provider>
  );
}

const ALL_OPEN: ViewValue = { closed: new Map(), features: usableFeatures(EMPTY_VIEW, { role: 'owner', userId: null, visiting: false }), preview: null, setPreview: () => {} };

export const useView = () => useContext(ViewContext) ?? ALL_OPEN;

/** `shows('lead.score')`: whether this person sees that part of the screen. */
export function useShows(): (part: Part) => boolean {
  const { closed } = useView();
  return useCallback((part) => !closed.has(part), [closed]);
}

export const useFeature = (feature: Feature) => useView().features.has(feature);

/** Its children only for those who see this part. */
export function Shown({ part, children }: { part: Part; children: ReactNode }) {
  return useShows()(part) ? children : null;
}
