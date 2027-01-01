// GET /api/admin/me → { agency: { id, name, role } | null, isPlatformAdmin, ownLogin, tempPassword }
//
// Any caller; nothing when not signed in. Lets the UI decide whether to
// show the agency pages and the form for the own login.

import { NextResponse } from "next/server";

import { mayChangeOwn } from "@/lib/admin/change-login";
import { agencyOf, isPlatformAdmin } from "@/lib/admin/platform-admin";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { createClient } from "@/lib/supabase/server";

const NOTHING = { agency: null, isPlatformAdmin: false, ownLogin: null, tempPassword: false };

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json(NOTHING);
    const db = supabaseAdmin();
    const [agency, platform, ownLogin] = await Promise.all([agencyOf(db, user.id), isPlatformAdmin(db, user.id), mayChangeOwn(db, user.id)]);
    return NextResponse.json({ agency, isPlatformAdmin: platform, ownLogin, tempPassword: user.app_metadata.temp_password === true });
  } catch (err) {
    console.error("[GET /api/admin/me] error:", err);
    return NextResponse.json(NOTHING);
  }
}
