'use client';

import { Copy, MessageCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button, buttonVariants } from '@/components/ui/button';

/** "Send on WhatsApp" and "Copy" for something shown only once. */
export function ShareOnce({ message, copy }: { message: string; copy: string }) {
  const t = useTranslations('Team.share');
  return (
    <div className="flex flex-wrap gap-2">
      <a
        href={`https://wa.me/?text=${encodeURIComponent(message)}`}
        target="_blank"
        rel="noreferrer noopener"
        className={buttonVariants({
          className: 'h-11 flex-1 basis-44 bg-emerald-700! text-white! hover:bg-emerald-800!',
        })}
      >
        <MessageCircle className="size-4" />
        {t('whatsapp')}
      </a>
      <Button
        variant="outline"
        className="h-11 flex-1 basis-28"
        onClick={() =>
          navigator.clipboard
            .writeText(copy)
            .then(() => toast.success(t('copied')))
            // Not allowed on http:// addresses.
            .catch(() => toast.error(t('copyFailed')))
        }
      >
        <Copy className="size-4" />
        {t('copy')}
      </Button>
    </div>
  );
}
