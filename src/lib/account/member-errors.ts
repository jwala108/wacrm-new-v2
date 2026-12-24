import type { PostgrestError } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

/** The member functions of the database answer 42501 and 22023 with a text for people. */
export function memberRpcError(err: PostgrestError): NextResponse {
  if (err.code === "42501") return NextResponse.json({ error: err.message }, { status: 403 });
  if (err.code === "22023") return NextResponse.json({ error: err.message }, { status: 400 });
  console.error("[members] unexpected database error:", err);
  return NextResponse.json({ error: t("account.members.updateFailed") }, { status: 500 });
}
