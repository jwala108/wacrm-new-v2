'use client';

import { Copy, KeyRound, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { buildLoginMessage } from '@/lib/admin/login-message';

export interface LoginDetails {
  email: string;
  password: string;
  loginUrl: string;
}

/**
 * The login to send a client, right after create or password reset.
 * The password lives only in the parent's state: closing the card
 * drops it for good.
 */
export function LoginMessageCard({
  details,
  onClose,
}: {
  details: LoginDetails;
  onClose: () => void;
}) {
  const t = useTranslations('Agency');
  const message = buildLoginMessage(details);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  return (
    <Card className="border-primary/40">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-foreground">
              <KeyRound className="size-4 text-primary" />
              {t('loginTitle', { email: details.email })}
            </CardTitle>
            <CardDescription className="mt-1 text-muted-foreground">
              {t('loginDesc')}
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label={t('close')}
          >
            <X />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-muted/50 p-3 font-mono text-sm text-foreground">
          {message}
        </pre>
        <p className="text-sm font-medium text-amber-400">{t('shownOnce')}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={copy}>
            <Copy className="size-4" />
            {t('copyMessage')}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('close')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
