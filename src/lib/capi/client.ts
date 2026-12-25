// ============================================================
// Browser helper for PUT /api/contacts/[id]/lead-stage. When the
// account asks agents to confirm before an event goes to Meta, the
// route answers 409 { needs_confirm, event } and nothing is changed;
// we ask, then send again with confirmed: true.
// ============================================================

/** `needs_value`: saved, but the Purchase waits until there is an amount. */
export type LeadStageResult = 'ok' | 'cancelled' | 'needs_value';

export async function putLeadStage(
  contactId: string,
  body: { stage_id?: string; lead_value?: number | null; confirmed?: boolean },
  opts: { confirmText: (event: string) => string; failMessage: string },
): Promise<LeadStageResult> {
  const send = async (confirmed: boolean) => {
    const res = await fetch(`/api/contacts/${contactId}/lead-stage`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(confirmed ? { ...body, confirmed: true } : body),
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      needs_confirm?: boolean;
      needs_value?: boolean;
      event?: string;
    };
    return { res, json };
  };

  let { res, json } = await send(false);
  if (res.status === 409 && json.needs_confirm) {
    if (!window.confirm(opts.confirmText(json.event ?? ''))) return 'cancelled';
    ({ res, json } = await send(true));
  }
  if (!res.ok) throw new Error(json.error ?? opts.failMessage);
  return json.needs_value ? 'needs_value' : 'ok';
}
