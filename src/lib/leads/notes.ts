/** Splits notes over the messages they stand between, by time. */
export function placeNotes<N extends { at: string }, M extends { id: string; created_at: string }>(
  notes: N[],
  messages: M[],
  /** Older messages are not loaded: a note before the first one is left out. */
  hasOlder: boolean,
): { before: Map<string, N[]>; after: N[] } {
  const before = new Map<string, N[]>();
  const after: N[] = [];
  for (const note of notes) {
    const at = Date.parse(note.at);
    const next = messages.findIndex((m) => Date.parse(m.created_at) > at);
    if (next === -1) after.push(note);
    else if (next > 0 || !hasOlder) {
      const id = messages[next].id;
      before.set(id, [...(before.get(id) ?? []), note]);
    }
  }
  return { before, after };
}
