'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';

import { SetupSkipButton } from '@/components/setup-skip-button';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { ModelChoice } from './model-choice';
import { NewServiceForm } from './new-service-form';
import { Box } from './shared';
import { ReadyReplies, type HomeProps } from './setup-home';

/** Setup before the agent has anything to work with: three steps. */
export function FirstVisit({
  data,
  canEdit,
  reload,
  onOpen,
  onTest,
  onSkip,
}: HomeProps & { onSkip: () => void }) {
  const t = useTranslations('Agents.setup');
  const connected = data.config.configured;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-foreground text-xl font-semibold tracking-tight">
            {t('first.title')}
          </h2>
          <p className="text-muted-foreground mt-0.5 text-sm">
            {canEdit ? t('first.description') : t('adminOnly')}
          </p>
        </div>
        <SetupSkipButton page="agents" className="shrink-0" />
      </div>

      <Step
        number={1}
        title={t('first.connect')}
        hint={t(data.config.models?.length ? 'models.hint' : 'first.connectHint')}
        done={connected}
        open={!connected && canEdit}
      >
        <ModelChoice
          config={data.config}
          canEdit={canEdit}
          onSaved={reload}
          short
        />
      </Step>

      <Step
        number={2}
        title={t('first.service')}
        hint={t('first.serviceHint')}
        open={connected && canEdit}
      >
        <NewServiceForm
          onDone={async () => {
            await reload();
            onOpen('knowledge');
          }}
          onCancel={onSkip}
          cancelLabel={t('first.later')}
        />
      </Step>

      {onTest && <Step
        number={3}
        title={t('first.test')}
        hint={t('first.testHint')}
        open={connected}
      >
        <Button variant="outline" size="lg" onClick={onTest}>
          {t('testIt')}
        </Button>
      </Step>}

      <ReadyReplies onOpen={onOpen} />
    </div>
  );
}

function Step({
  number,
  title,
  hint,
  done,
  open,
  children,
}: {
  number: number;
  title: string;
  hint: string;
  done?: boolean;
  open: boolean;
  children: ReactNode;
}) {
  return (
    <Box tone={open ? 'active' : 'plain'} className="flex gap-3">
      <span
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
          open || done
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted text-muted-foreground'
        )}
      >
        {done ? <Check className="h-4 w-4" /> : number}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-foreground text-base font-semibold">{title}</h3>
        <p className="text-muted-foreground">{hint}</p>
        {open && <div className="mt-4">{children}</div>}
      </div>
    </Box>
  );
}
