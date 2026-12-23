'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  MAX_SECTION_CONTENT,
  MAX_SECTION_TITLE,
} from '@/lib/ai/section-limits';

import { api, errorText } from './shared';

/** A new section: a name and anything the person wants to write about it. */
export function NewServiceForm({
  onDone,
  onCancel,
  cancelLabel,
}: {
  onDone: (id: string) => Promise<void> | void;
  onCancel: () => void;
  cancelLabel?: string;
}) {
  const t = useTranslations('Agents.setup');
  const id = useId();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  const add = async () => {
    setSaving(true);
    try {
      const res = await api<{ id: string }>('/api/ai/knowledge', 'POST', {
        title,
        content,
      });
      await onDone(res.id);
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>{t('knowledge.name')}</Label>
        <Input
          id={`${id}-name`}
          value={title}
          maxLength={MAX_SECTION_TITLE}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-text`}>{t('knowledge.newText')}</Label>
        <Textarea
          id={`${id}-text`}
          value={content}
          rows={7}
          className="min-h-36"
          maxLength={MAX_SECTION_CONTENT}
          onChange={(e) => setContent(e.target.value)}
          placeholder={t('knowledge.serviceHint')}
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          size="lg"
          onClick={onCancel}
          disabled={saving}
        >
          {cancelLabel ?? t('cancel')}
        </Button>
        <Button size="lg" onClick={add} disabled={saving || !title.trim()}>
          {saving && <Loader2 className="animate-spin" />}{' '}
          {t('knowledge.addSection')}
        </Button>
      </div>
    </div>
  );
}
