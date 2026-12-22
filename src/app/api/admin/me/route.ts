// GET /api/admin/me → { isPlatformAdmin: boolean }
//
// Any caller; false when not signed in. Lets the UI decide whether to
// show the Admin link.

import { NextResponse } from "next/server";

import { isPlatformAdmin } from "@/lib/admin/platform-admin";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ isPlatformAdmin: false });
    return NextResponse.json({
      isPlatformAdmin: await isPlatformAdmin(supabaseAdmin(), user.id),
    });
  } catch (err) {
    console.error("[GET /api/admin/me] error:", err);
    return NextResponse.json({ isPlatformAdmin: false });
  }
}
