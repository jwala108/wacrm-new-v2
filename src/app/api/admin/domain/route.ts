// The domain on which an agency's clients open the CRM (agency owner or admin).
// PUT { domain } saves it, or checks it again. An empty one takes it off.

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { authorizeAgency } from "@/lib/admin/clients";
import { toErrorResponse } from "@/lib/auth/account";
import { opensUs, readDomain } from "@/lib/landing/domain";

/** The platform's own address would put this agency's brand on everybody's sign-in page. */
async function isOthers(db: SupabaseClient, domain: string): Promise<boolean> {
  const [runtime, landing] = await Promise.all([
    db.from("app_runtime").select("app_url").maybeSingle(),
    db.from("landing_domains").select("domain").eq("domain", domain).maybeSingle(),
  ]);
  if (runtime.error || landing.error) throw runtime.error ?? landing.error;
  const own = [process.env.NEXT_PUBLIC_SITE_URL, runtime.data?.app_url]
    .map((url) => (url && URL.canParse(url) ? new URL(url).hostname : null));
  return !!landing.data || own.includes(domain) || domain.endsWith(".vercel.app");
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, "domain");
    if (auth instanceof Response) return auth;
    const domain = (await readDomain(request)) || null;
    if (domain && (await isOthers(auth.db, domain))) return NextResponse.json({ error: "taken" }, { status: 409 });
    const is_ok = domain !== null && (await opensUs(domain));
    const { error } = await auth.db.from("agencies").update({ domain, domain_ok: is_ok }).eq("id", auth.agency.id);
    if (error?.code === "23514") return NextResponse.json({ error: "bad_domain" }, { status: 400 });
    if (error?.code === "23505") return NextResponse.json({ error: "taken" }, { status: 409 });
    if (error) throw error;
    return NextResponse.json({ domain, is_ok });
  } catch (err) {
    return toErrorResponse(err);
  }
}
