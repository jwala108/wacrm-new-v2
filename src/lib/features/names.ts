/** A business's own names for six things of the CRM (accounts.labels). */
export const NAMES = ['lead', 'deal', 'task', 'inbox', 'campaigns', 'ai'] as const;
export type Name = (typeof NAMES)[number];
/** These are counted, so they have a name for one and one for many. */
export const COUNTED: readonly Name[] = ['lead', 'deal', 'task'];
export type Labels = Partial<Record<Name, { one: string; many?: string }>>;
export const MAX_NAME = 24;

export type Dictionary = { [key: string]: string | Dictionary };

/** The words of the dictionaries, one and many. A lead and a contact are the same person here. */
const WORDS: Record<string, Partial<Record<Name, { one: string[]; many: string[] }>>> = {
  en: {
    lead: { one: ['lead', 'contact'], many: ['leads', 'contacts'] },
    deal: { one: ['deal'], many: ['deals'] },
    task: { one: ['task'], many: ['tasks'] },
    inbox: { one: ['inbox'], many: [] },
    ai: { one: ['AI Agent', 'AI Agents'], many: [] },
  },
  es: {
    lead: { one: ['lead', 'contacto'], many: ['leads', 'contactos'] },
    task: { one: ['tarea'], many: ['tareas'] },
  },
  pt: {
    lead: { one: ['lead', 'contato'], many: ['leads', 'contatos'] },
    task: { one: ['tarefa'], many: ['tarefas'] },
  },
  ko: { lead: { one: ['리드', '연락처'], many: [] }, deal: { one: ['거래'], many: [] }, task: { one: ['할 일'], many: [] } },
};

/** Menu names; elsewhere the same word means a Meta campaign or a folder. */
const PLACES: Record<Name, string[]> = {
  lead: ['Sidebar.contacts', 'Header.contacts'],
  deal: [],
  task: ['Sidebar.tasks', 'Header.tasks'],
  inbox: ['Sidebar.inbox', 'Header.inbox'],
  campaigns: ['Sidebar.campaigns', 'Header.campaigns', 'Header.broadcasts', 'Campaigns.title'],
  ai: ['Sidebar.aiAgents', 'Header.agents', 'Agents.title'],
};

/** Where the words mean something else: Meta's own product names, and the editor of the names. */
const SKIP = ['Settings.customise', 'Agency', 'Parts', 'Features'];
const META = /\b(?:lead (?:forms?|ads?|access|centre|center|retrieval)|contact (?:us|support|meta|your))\b/gi;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Keeps "Leads" and "leads" apart. */
function cased(name: string, found: string): string {
  if (found[0] === found[0].toUpperCase() && found[0] !== found[0].toLowerCase()) return name;
  // A name that is written in capitals ("VIP") stays so.
  return /^\p{Lu}[^\p{Lu}]*$/u.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
}

/**
 * The dictionary with the business's own names in it. Only the text changes:
 * arguments ({lead}), tags (<lead>) and what is sent or exported stay.
 */
export function withNames(messages: Dictionary, labels: Labels, locale: string): Dictionary {
  const words = WORDS[locale] ?? {};
  const swap = new Map<string, string>();
  for (const name of NAMES) {
    const own = labels[name];
    if (!own?.one) continue;
    // Quotes and brackets mean something to the message format.
    const clean = (text: string) => text.replace(/[{}<>']/g, '').trim();
    words[name]?.one.forEach((w) => swap.set(w.toLowerCase(), clean(own.one)));
    words[name]?.many.forEach((w) => swap.set(w.toLowerCase(), clean(own.many || own.one)));
  }
  const places = new Map(
    NAMES.flatMap((name) => {
      const own = labels[name];
      return own?.one ? PLACES[name].map((key) => [key, (own.many || own.one).replace(/[{}<>']/g, '')] as const) : [];
    }),
  );
  if (!places.size) return messages;

  // Longest first, so "AI Agents" goes before "AI Agent". An argument name
  // stands right after "{" or a tag's "<", and is left alone.
  const list = [...swap.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
  const pattern = list
    ? new RegExp(`(?<![\\p{L}\\p{N}_-])(${list})(?![\\p{L}\\p{N}_-])`, 'giu')
    : null;

  const change = (text: string) => {
    if (!pattern) return text;
    const meta = [...text.matchAll(META)].map((m) => [m.index, m.index + m[0].length]);
    return text.replace(pattern, (found, _word, at: number) => {
      if (meta.some(([from, to]) => at >= from && at < to)) return found;
      const before = text.slice(0, at);
      const after = text.slice(at + found.length);
      if (/<\/?$/.test(before)) return found;
      // {lead} and {lead, plural, …}, but not the text of a branch: one {lead}
      if (/\{\s*$/.test(before) && /^\s*[,}]/.test(after) && !/(?:zero|one|two|few|many|other|=\d+)\s*\{\s*$/.test(before)) return found;
      return cased(swap.get(found.toLowerCase())!, found);
    });
  };
  const walk = (node: Dictionary, path: string): Dictionary =>
    Object.fromEntries(
      Object.entries(node).map(([key, value]) => {
        const here = path ? `${path}.${key}` : key;
        if (SKIP.includes(here)) return [key, value];
        if (typeof value !== 'string') return [key, walk(value, here)];
        return [key, places.get(here) ?? change(value)];
      }),
    );
  return walk(messages, '');
}

/** What may be saved: known names only, short, never blank. */
export function readLabels(raw: unknown): Labels {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, { one?: unknown; many?: unknown }>;
  const labels: Labels = {};
  for (const name of NAMES) {
    const text = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, MAX_NAME) : '');
    const one = text(input[name]?.one);
    if (!one) continue;
    const many = COUNTED.includes(name) ? text(input[name]?.many) : '';
    labels[name] = { one, ...(many && { many }) };
  }
  return labels;
}
