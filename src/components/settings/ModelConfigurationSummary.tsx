import type { ReactNode, RefObject } from 'react';
import { Edit } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ModelChip } from '@/components/common/ModelChip';

export function ModelConfigurationSummary({ title, description, service, serviceIcon, model, configured, loading, onConfigure, triggerRef, prefix, actions }: {
  title: string;
  description: string;
  service?: string;
  serviceIcon?: ReactNode;
  model?: string;
  configured: boolean;
  loading: boolean;
  onConfigure: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  prefix: string;
  actions?: ReactNode;
}) {
  const { t } = useTranslation('settings');
  return (
    <div className="space-y-4">
      <div data-testid={`${prefix}-settings-toolbar`} className="flex items-center justify-between gap-3">
        <p data-testid={`${prefix}-settings-description`} className="min-w-0 text-sm leading-relaxed text-muted-foreground">{description}</p>
        <Button ref={triggerRef} data-testid={`${prefix}-configure`} type="button" size="sm" className="shrink-0 gap-2 shadow-none" disabled={loading} onClick={onConfigure}>
          <Edit aria-hidden="true" className="h-4 w-4" />
          {t('common:actions.edit')}
        </Button>
      </div>
      <div data-testid={`${prefix}-summary`} role="group" aria-label={title} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface-modal px-4 py-3" aria-live="polite">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {service && serviceIcon && !loading && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-black/5 dark:bg-white/5">{serviceIcon}</span>}
          <div className="min-w-0">
            <p data-testid={`${prefix}-service`} className="truncate text-sm font-medium" title={service}>{loading ? t('modelManagement.loading') : service || t('modelManagement.notConfigured')}</p>
            {model && !loading && <div data-testid={`${prefix}-model`} className="mt-1.5 flex min-w-0"><ModelChip modelName={model} /></div>}
          </div>
        </div>
        {(actions || (!loading && !configured)) && <div className="flex shrink-0 flex-wrap items-center gap-1">
          {!loading && !configured && <span className="mr-2 text-meta text-muted-foreground">{t('modelManagement.needsConfiguration')}</span>}
          {actions}
        </div>}
      </div>
    </div>
  );
}
