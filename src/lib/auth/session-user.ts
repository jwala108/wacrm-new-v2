import { NextResponse } from 'next/server';
import type { User } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Session check for routes that shape their own "no account" response
 * instead of using getCurrentAccount(). Returns the client + user, or a 401.
 */
export async function getSessionUser(): Promise<
  | { ok: true; supabase: ServerSupabase; user: User }
  | { ok: false; response: NextResponse }
> {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: t('common.unauthorized') },
        { status: 401 }
      ),
    };
  }

  return { ok: true, supabase, user };
}

/** The account the caller works in right now, or null if none or blocked. */
export async function resolveProfileAccountId(
  supabase: ServerSupabase,
  userId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from('my_membership')
    .select('account_id, blocked_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data?.account_id || data.blocked_at) return null;
  return data.account_id as string;
}
