// What the agency pays the platform.
// GET  → { now, plans, paymentsReady }                (owner and admins)
// POST { planId } → { url }: the page where they pay  (owner)
// DELETE → 200: no more payments after the paid month (owner)

import { NextResponse } from "next/server";

import { authorizeAgency } from "@/lib/admin/clients";
import { isUuid } from "@/lib/api/v1/pagination";
import { ForbiddenError, toErrorResponse } from "@/lib/auth/account";
import { cancelSubscription, createPlan, createSubscription, paymentsReady } from "@/lib/billing/razorpay";
import { getT } from "@/lib/i18n/translate";

/** Paying by itself, or about to. */
const RUNNING = ["authenticated", "active", "pending", "paused", "resumed"];

export async function GET() {
  try {
    const auth = await authorizeAgency(true, true);
    if (auth instanceof Response) return auth;
    const [now, plans] = await Promise.all([
      auth.db.rpc("agency_plan", { p_agency: auth.agency.id }),
      auth.db.from("agency_plans").select("id, name, price, client_limit").eq("is_on", true).order("price"),
    ]);
    if (now.error || plans.error) throw now.error ?? plans.error;
    return NextResponse.json({
      now: { ...now.data, running: RUNNING.includes(now.data.status) },
      plans: plans.data,
      paymentsReady: paymentsReady(),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

async function authorizeOwner() {
  const auth = await authorizeAgency();
  if (auth instanceof Response) return auth;
  if (auth.agency.role !== "owner") throw new ForbiddenError();
  const { data: agency, error } = await auth.db
    .from("agencies").select("paid_until, subscription_id, subscription_status").eq("id", auth.agency.id).single();
  if (error) throw error;
  return { ...auth, row: agency as { paid_until: string | null; subscription_id: string | null; subscription_status: string | null } };
}

const refused = (key: string, status: number) => NextResponse.json({ error: getT("Api.admin")(key) }, { status });

export async function POST(request: Request) {
  try {
    const auth = await authorizeOwner();
    if (auth instanceof Response) return auth;
    const { db, agency, row } = auth;
    if (!paymentsReady()) return refused("paymentsNotReady", 409);
    const { planId } = ((await request.json().catch(() => null)) ?? {}) as { planId?: unknown };
    const { data: plan, error } = isUuid(planId)
      ? await db.from("agency_plans").select("*").eq("id", planId).eq("is_on", true).maybeSingle()
      : { data: null, error: null };
    if (error) throw error;
    if (!plan) return refused("planNotFound", 404);
    if (row.subscription_id && RUNNING.includes(row.subscription_status ?? "")) return refused("planRunning", 409);

    try {
      // One that was never paid, or that gave up: it must not take money beside the new one.
      if (row.subscription_id && ["created", "halted"].includes(row.subscription_status ?? "")) await cancelSubscription(row.subscription_id, false);
      if (!plan.razorpay_plan_id) {
        plan.razorpay_plan_id = (await createPlan(plan.name, plan.price)).id;
        const { error: kept } = await db.from("agency_plans").update({ razorpay_plan_id: plan.razorpay_plan_id }).eq("id", plan.id);
        if (kept) throw kept;
      }
      const paid = row.paid_until ? new Date(row.paid_until) : null;
      const sub = await createSubscription(plan.razorpay_plan_id, agency.id, paid && paid.getTime() > Date.now() + 3600_000 ? paid : null);
      const { error: saved } = await db.from("agencies")
        .update({ subscription_id: sub.id, subscription_plan_id: plan.id, subscription_status: "created" }).eq("id", agency.id);
      if (saved) {
        // Nobody would hear of its payments.
        await cancelSubscription(sub.id, false);
        throw saved;
      }
      return NextResponse.json({ url: sub.short_url });
    } catch (err) {
      console.error("[POST /api/admin/plan]", err);
      return refused("paymentFailed", 502);
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const auth = await authorizeOwner();
    if (auth instanceof Response) return auth;
    const { db, agency, row } = auth;
    if (!row.subscription_id || !RUNNING.includes(row.subscription_status ?? "")) return refused("planNotFound", 404);
    try {
      await cancelSubscription(row.subscription_id, row.subscription_status === "active");
    } catch (err) {
      console.error("[DELETE /api/admin/plan]", err);
      return refused("paymentFailed", 502);
    }
    const { error } = await db.from("agencies").update({ subscription_status: "ending" }).eq("id", agency.id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
