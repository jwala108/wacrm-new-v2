import type { SupabaseClient } from "@supabase/supabase-js";

import { siteBaseUrl } from "@/lib/site-url";

/** Where the people of an account open the CRM: their agency's own domain once it works, else this address. */
export async function crmUrl(request: Request, db: SupabaseClient, accountId: string): Promise<string> {
  const { data, error } = await db
    .from("accounts").select("agency:agencies(domain, domain_ok)").eq("id", accountId).maybeSingle();
  if (error) console.error("[crmUrl]", error);
  const agency = (data as { agency?: { domain: string | null; domain_ok: boolean } | null } | null)?.agency;
  return agency?.domain && agency.domain_ok ? `https://${agency.domain}` : siteBaseUrl(request);
}
