export interface Task {
  id: string;
  account_id: string;
  contact_id: string;
  title: string;
  due_at: string;
  assigned_to: string | null;
  completed_at: string | null;
  customer_replied_at: string | null;
  contact?: { id: string; name: string | null; phone: string } | null;
}

export type TaskGroup = 'overdue' | 'today' | 'upcoming';

/** Overdue means its time has passed, also earlier today. */
export function taskGroup(dueAt: string, now: Date = new Date()): TaskGroup {
  const due = new Date(dueAt);
  if (due.getTime() < now.getTime()) return 'overdue';
  return due.toDateString() === now.toDateString() ? 'today' : 'upcoming';
}

export function formatDue(dueAt: string, locale: string): string {
  return new Date(dueAt).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const DUE_CLASS: Record<TaskGroup, string> = {
  overdue: 'font-medium text-destructive',
  today: 'font-medium text-amber-600',
  upcoming: 'text-muted-foreground',
};
