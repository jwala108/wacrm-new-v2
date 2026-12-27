// GET /api/admin/me → { agency: { id, name, role } | null, isPlatformAdmin }
//
// Any caller; nothing when not signed in. Lets the UI decide whether to
// show the agency pages.

import { NextResponse } from "next/server";

import { agencyOf, isPlatformAdmin } from "@/lib/admin/platform-admin";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { createClient } from "@/lib/supabase/server";

const NOTHING = { agency: null, isPlatformAdmin: false };

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json(NOTHING);
    const db = supabaseAdmin();
    const [agency, platform] = await Promise.all([agencyOf(db, user.id), isPlatformAdmin(db, user.id)]);
    return NextResponse.json({ agency, isPlatformAdmin: platform });
  } catch (err) {
    console.error("[GET /api/admin/me] error:", err);
    return NextResponse.json(NOTHING);
  }
}
