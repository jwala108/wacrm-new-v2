import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Lazy service-role client for CAPI work: `capi_events_log` has no
// PostgREST write access, by design. Same pattern as the webhook handler.
let _adminClient: SupabaseClient | null = null;

export function supabaseAdmin(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _adminClient;
}
