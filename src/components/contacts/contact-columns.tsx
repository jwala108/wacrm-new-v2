'use client';

import { useEffect, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Columns3, GripVertical } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useShows } from '@/hooks/use-view';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAuth, usePersonKey } from '@/hooks/use-auth';
import { COLUMNS, columnOrder, type Column } from '@/lib/contacts/columns';
import { createClient } from '@/lib/supabase/client';

const HIDDEN_AT_FIRST: readonly Column[] = ['email', 'company', 'tags'];

/**
 * The order is the account's: an admin sets it for everyone. What is
 * hidden is each person's own choice, kept in this browser.
 */
export function useColumns() {
  const t = useTranslations('Contacts.page');
  const { accountId } = useAuth();
  const person = usePersonKey();
  const shows = useShows();
  const [order, setOrder] = useState<Column[]>([...COLUMNS]);
  const [hidden, setHidden] = useState<readonly Column[]>(HIDDEN_AT_FIRST);
  const key = `contacts.hiddenColumns.${person}`;

  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHidden(Array.isArray(stored) ? COLUMNS.filter((c) => stored.includes(c)) : HIDDEN_AT_FIRST);
    } catch {
      // Storage can be blocked or hold junk: the usual columns show then.
    }
  }, [key]);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void createClient()
      .from('accounts')
      .select('contact_columns')
      .eq('id', accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setOrder(columnOrder(data.contact_columns));
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  function changeHidden(next: readonly Column[]) {
    setHidden(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // The choice then lasts until the page is closed.
    }
  }

  async function changeOrder(next: Column[]) {
    const before = order;
    setOrder(next);
    const { error } = await createClient().from('accounts').update({ contact_columns: next }).eq('id', accountId);
    if (error) {
      setOrder(before);
      toast.error(t('orderFailed'));
    }
  }

  // What the owner hid for this person is not theirs to bring back.
  const allowed = (column: Column) => column === 'name' || shows(`column.${column}`);
  return { order, allowed, hidden, changeHidden, changeOrder };
}

function ColumnRow({
  column,
  canMove,
  shown,
  onToggle,
}: {
  column: Column;
  canMove: boolean;
  shown: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('Contacts.page');
  const label = t(`tableColumns.${column}`);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: column,
    disabled: !canMove,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex h-8 items-center gap-2 rounded-md px-1.5 ${isDragging ? 'relative z-10 bg-muted shadow-md' : ''}`}
    >
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
        <Checkbox checked={shown} disabled={column === 'name'} onCheckedChange={onToggle} aria-label={label} />
        <span className="truncate">{label}</span>
      </label>
      {canMove && (
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={t('moveColumn', { name: label })}
          title={t('moveColumn', { name: label })}
          className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:text-foreground active:cursor-grabbing"
        >
          <GripVertical className="size-4" />
        </button>
      )}
    </li>
  );
}

export function ColumnChooser({
  order,
  allowed,
  hidden,
  changeHidden,
  changeOrder,
  canMove,
}: ReturnType<typeof useColumns> & { canMove: boolean }) {
  const t = useTranslations('Contacts.page');
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function move({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    void changeOrder(arrayMove(order, order.indexOf(active.id as Column), order.indexOf(over.id as Column)));
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label={t('columns')}
            title={t('columns')}
            // Phones always show the few columns that fit.
            className="hidden border-border text-muted-foreground hover:bg-muted md:inline-flex"
          />
        }
      >
        <Columns3 className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-60 gap-1 overflow-y-auto p-2">
        {canMove && <p className="px-1.5 pb-1 text-xs text-muted-foreground">{t('columnsHint')}</p>}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={move}>
          <SortableContext items={order} strategy={verticalListSortingStrategy}>
            <ul>
              {order.filter(allowed).map((c) => (
                <ColumnRow
                  key={c}
                  column={c}
                  canMove={canMove}
                  shown={!hidden.includes(c)}
                  onToggle={() => changeHidden(hidden.includes(c) ? hidden.filter((h) => h !== c) : [...hidden, c])}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        <div className="flex justify-between border-t border-border px-1.5 pt-2 text-xs text-muted-foreground">
          <button type="button" disabled={hidden.length === 0} onClick={() => changeHidden([])} className="hover:text-foreground disabled:opacity-50">
            {t('showAllColumns')}
          </button>
          {canMove && (
            <button
              type="button"
              disabled={order.every((c, i) => c === COLUMNS[i])}
              onClick={() => void changeOrder([...COLUMNS])}
              className="hover:text-foreground disabled:opacity-50"
            >
              {t('usualOrder')}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
