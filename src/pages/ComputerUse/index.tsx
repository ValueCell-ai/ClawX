import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSettingsStore } from '@/stores/settings';
import { useTranslation } from 'react-i18next';
import type { ComputerUseStatus } from '@shared/host-api/contract';
import { hostApi } from '@/lib/host-api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowUpRight, Monitor, PersonStanding } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '@/components/ui/tooltip';
import { useNewChatAction } from '@/components/layout/use-new-chat-action';
import { ManagementPageHeader } from '@/components/layout/ManagementPageHeader';
import computerUseHeaderIllustration from '@/assets/illustrations/computer-use-header.webp';

export function ComputerUse({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation(['common', 'settings']);
  const startComputerTask = useNewChatAction('computer-use');
  const devModeUnlocked = useSettingsStore((state) => state.devModeUnlocked);
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'status' | 'action' | null>(null);
  const [permissionRequestCompleted, setPermissionRequestCompleted] = useState(false);
  const snapshotVersion = useRef(0);

  useEffect(() => {
    if (!devModeUnlocked) return;
    let cancelled = false;
    let pending = false;
    const refresh = () => {
      if (pending) return;
      pending = true;
      const version = ++snapshotVersion.current;
      void hostApi.computerUse.status().then((next) => {
        if (!cancelled && version === snapshotVersion.current) {
          setStatus(next);
          setFailure((current) => current === 'status' ? null : current);
        }
      }).catch(() => {
        if (!cancelled && version === snapshotVersion.current) setFailure((current) => current ?? 'status');
      }).finally(() => { pending = false; });
    };
    refresh();
    const timer = window.setInterval(refresh, 2000);
    window.addEventListener('focus', refresh);
    return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [devModeUnlocked]);

  const run = async (operation: () => Promise<ComputerUseStatus>, requestingPermissions = false) => {
    setBusy(true);
    setFailure(null);
    setPermissionRequestCompleted(false);
    try {
      const next = await operation();
      ++snapshotVersion.current;
      setStatus(next);
      setFailure(null);
      setPermissionRequestCompleted(requestingPermissions);
    } catch {
      setFailure('action');
      // A failed reconciliation may still have persisted a safe disabled state.
      try {
        const next = await hostApi.computerUse.status();
        ++snapshotVersion.current;
        setStatus(next);
      } catch { /* Keep the last snapshot. */ }
    } finally {
      setBusy(false);
    }
  };
  const permissions = status?.permissions;
  const granted = permissions?.accessibility && permissions.screenRecording === 'granted';
  const transitioning = status?.state === 'starting' || status?.state === 'stopping';
  const runtimeState = !status ? (failure === 'status' ? 'statusError' : 'loading') : transitioning ? status.state
    : !status.enabled ? 'off' : status.running ? 'running' : 'unavailable';
  const missingDevelopmentDriver = import.meta.env.DEV && status?.reason === 'missingBinary';
  const reason = missingDevelopmentDriver ? 'missingBinaryDev' : status?.reason;
  const runtimeTone = runtimeState === 'running' ? 'success'
    : (runtimeState === 'unavailable' && !missingDevelopmentDriver) || runtimeState === 'statusError' ? 'warning' : 'secondary';
  const canRetry = runtimeState === 'unavailable' && status?.supported
    && (status.reason === 'startupFailed' || status.reason === 'exited');

  return (
    <div className={embedded ? "flex h-full min-h-0 flex-col overflow-hidden" : "flex flex-col -m-6 dark:bg-background h-[calc(100%+3rem)] overflow-hidden"} data-testid="computer-use-page">
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col p-6 md:p-8">
        <ManagementPageHeader
          title={t('computerUse.title')}
          description={t('computerUse.description')}
          illustration={devModeUnlocked ? computerUseHeaderIllustration : undefined}
        />
        <div className="clawx-scroll-fade -mr-2 min-h-0 flex-1 space-y-4 overflow-y-auto pr-2">
          {!devModeUnlocked ? (
            <div className="rounded-xl border border-border bg-surface-modal p-4">
              <p className="text-sm text-muted-foreground">{t('settings:navigation.computer-use.developerHint')}</p>
              <Button variant="outline" size="sm" asChild className="mt-3">
                <Link to="/settings/advanced">{t('settings:navigation.openAdvanced')}</Link>
              </Button>
            </div>
          ) : (
            <div data-testid="computer-use-settings" className="space-y-6 [container-type:inline-size]" aria-busy={busy}>
              <section className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface-modal p-4">
                <div className="min-w-0 space-y-2">
                  <label htmlFor="computer-use-enabled" className="block text-base font-medium">{t('computerUse.enable')}</label>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Badge variant={runtimeTone} role="status" aria-label={t('computerUse.runtimeStatus')} data-testid="computer-use-runtime">
                      <span id="computer-use-runtime">{t(`computerUse.${runtimeState}`)}</span>
                    </Badge>
                    {reason && <p data-testid="computer-use-reason" className="text-meta text-muted-foreground">{t(`computerUse.reasons.${reason}`)}</p>}
                    {status && !status.supported && !reason && <p className="text-meta text-muted-foreground">{t('computerUse.unsupported')}</p>}
                    {canRetry && (
                      <Button data-testid="computer-use-retry" variant="outline" size="sm" disabled={busy}
                        onClick={() => void run(hostApi.computerUse.retry)}>{t('computerUse.retry')}</Button>
                    )}
                    {runtimeState === 'running' && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="link"
                            className="h-auto min-h-6 gap-1 whitespace-normal p-0 text-muted-foreground hover:text-primary"
                            disabled={busy}
                            onClick={startComputerTask}
                            data-testid="computer-use-start-task"
                          >
                            {t('computerUse.startTask')}
                            <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipPortal>
                          <TooltipContent>{t('computerUse.startTaskHint')}</TooltipContent>
                        </TooltipPortal>
                      </Tooltip>
                    )}
                  </div>
                  {status && failure === 'status' && <p role="status" className="text-meta text-muted-foreground">{t('computerUse.statusError')}</p>}
                  {failure === 'action' && <p role="alert" className="text-sm text-destructive">{t('computerUse.error')}</p>}
                </div>
                <Switch id="computer-use-enabled" data-testid="computer-use-toggle" aria-describedby="computer-use-runtime"
                  checked={status?.enabled ?? false} disabled={busy || !status || (!status.supported && !status.enabled)}
                  onCheckedChange={(enabled) => void run(() => hostApi.computerUse.setEnabled(enabled))} />
              </section>
              {permissions && (
                <section className="space-y-3">
                  <h2 className="text-base font-medium">{t('computerUse.permissions')}</h2>
                  <dl className="grid gap-3 [@container(min-width:40rem)]:grid-cols-2">
                    {[
                      { key: 'accessibility', testId: 'computer-use-accessibility', icon: PersonStanding, allowed: permissions.accessibility },
                      { key: 'screenRecording', testId: 'computer-use-screen-recording', icon: Monitor, allowed: permissions.screenRecording === 'granted' },
                    ].map(({ key, testId, icon: Icon, allowed }) => (
                      <div key={key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-border bg-surface-modal p-4">
                        <dt className="flex items-center gap-3 text-sm font-medium">
                          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-input">
                            <Icon aria-hidden="true" className="size-5" />
                          </span>
                          {t(`computerUse.${key}`)}
                        </dt>
                        <dd className="flex">
                          <Badge variant={allowed ? 'success' : 'warning'} data-testid={testId}>
                            {t(allowed ? 'computerUse.granted' : 'computerUse.notGranted')}
                          </Badge>
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {!granted && (
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      {permissionRequestCompleted && status?.enabled ? (
                        <p role="status" data-testid="computer-use-permission-feedback" className="text-sm text-amber-700 dark:text-amber-400">
                          {t('computerUse.permissionRequestIncomplete')}
                        </p>
                      ) : (
                        <p className="text-sm text-muted-foreground" data-testid="computer-use-permission-hint">{t('computerUse.permissionHint')}</p>
                      )}
                      <Button data-testid="computer-use-request-permissions" variant="outline" size="sm"
                        disabled={busy || !status?.enabled || !status.supported}
                        onClick={() => void run(hostApi.computerUse.requestPermissions, true)}>{t('computerUse.request')}</Button>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
