// The plans the platform sells to agencies (platform admin only).
// GET → { plans }
// PUT { id?, name, price, clientLimit, isOn } → 200. A new price holds for
//     agencies that start after it; who pays already keeps the old one.

import { NextResponse } from "next/server";

import { authorizePlatform } from "@/lib/admin/clients";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

export async function GET() {
  try {
    const auth = await authorizePlatform(true);
    if (auth instanceof Response) return auth;
    const { data, error } = await auth.db.from("agency_plans").select("id, name, price, client_limit, is_on").order("price");
    if (error) throw error;
    return NextResponse.json({ plans: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizePlatform();
    if (auth instanceof Response) return auth;
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const { id, price, clientLimit, isOn } = body;
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || !Number.isInteger(price) || (clientLimit !== null && !Number.isInteger(clientLimit)) || typeof isOn !== "boolean"
        || (id !== undefined && !isUuid(id))) {
      return NextResponse.json({ error: getT("Api")("common.invalidRequestBody") }, { status: 400 });
    }
    const table = auth.db.from("agency_plans");
    const values = { name, price, client_limit: clientLimit, is_on: isOn };
    let result;
    if (id) {
      const { data: old, error } = await table.select("name, price").eq("id", id).single();
      if (error) throw error;
      const same = old.name === name && old.price === price;
      result = await table.update({ ...values, ...(!same && { razorpay_plan_id: null }) }).eq("id", id);
    } else result = await table.insert(values);
    if (result.error?.code === "23514") {
      return NextResponse.json({ error: getT("Api")("common.invalidRequestBody") }, { status: 400 });
    }
    if (result.error) throw result.error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
