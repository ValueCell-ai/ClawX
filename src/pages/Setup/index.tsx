import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import {
  AlertCircle, CheckCircle2, ChevronRight, Cpu, FileText, FolderOpen, Loader2, Server, SlidersHorizontal, Terminal,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import clawxIcon from '@/assets/logo.svg';
import { BrandWordmark } from '@/components/layout/BrandWordmark';
import { TitleBar } from '@/components/layout/TitleBar';
import { Button } from '@/components/ui/button';
import { SUPPORTED_LANGUAGES } from '@/i18n';
import { isGatewayStopped } from '@/lib/gateway-status';
import { hostApi } from '@/lib/host-api';
import { hasConfiguredCredentials } from '@/lib/provider-accounts';
import { cn } from '@/lib/utils';
import { useGatewayStore } from '@/stores/gateway';
import { useProviderStore } from '@/stores/providers';
import { useSettingsStore } from '@/stores/settings';
import type { GatewayStatus } from '@/types/gateway';

type CheckState = 'pending' | 'ready' | 'idle' | 'failed';

function StatusRow({ id, icon: Icon, title, state, label, note, children }: {
  id: string;
  icon: LucideIcon;
  title: string;
  state: CheckState;
  label: string;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div data-testid={id} role="group" aria-label={title} className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Icon aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
        <div>
          <div className="font-medium">{title}</div>
          {note && <p className="mt-0.5 text-muted-foreground">{note}</p>}
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
        <span role="status" className={cn(
          'inline-flex items-center gap-1.5 text-muted-foreground',
          state === 'failed' && 'text-red-700 dark:text-red-400',
        )}>
          {state === 'ready' && <CheckCircle2 aria-hidden className="h-4 w-4 text-green-700 dark:text-green-400" />}
          {state === 'pending' && <Loader2 aria-hidden className="h-4 w-4 motion-safe:animate-spin" />}
          {state === 'failed' && <AlertCircle aria-hidden className="h-4 w-4" />}
          {label}
        </span>
        {children}
      </div>
    </div>
  );
}

async function pythonState(action: typeof hostApi.uv.status): Promise<CheckState> {
  const outcome = await action().catch(() => ({ success: false }));
  return outcome === null ? 'idle' : outcome.success ? 'ready' : 'failed';
}

// Read the Main-owned attempt on startup and when the Gateway starts again.
// A language change, remount or Strict Mode effect must never trigger installation.
function usePythonPreparation(gatewayState: GatewayStatus['state']) {
  const [result, setResult] = useState<{ gatewayState: GatewayStatus['state']; state: CheckState }>();
  const request = useRef(0);

  useEffect(() => {
    const id = ++request.current;
    void pythonState(hostApi.uv.status).then(state => {
      if (request.current === id) setResult({ gatewayState, state });
    });
  }, [gatewayState]);

  async function prepare() {
    const id = ++request.current;
    setResult(undefined);
    const state = await pythonState(hostApi.uv.installAll);
    if (request.current === id) setResult({ gatewayState, state });
  }

  const state: CheckState = result?.gatewayState === gatewayState ? result.state : 'pending';
  return { state, prepare };
}

function RuntimeLogs({ error }: { error?: string }) {
  const { t } = useTranslation('setup');
  const [content, setContent] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void hostApi.logs.recent(100).then(logs => {
      if (!cancelled) setContent(logs.content);
    }).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => { cancelled = true; };
  }, []);

  async function openFolder() {
    try {
      const { dir } = await hostApi.logs.dir();
      if (!dir) throw new Error('Missing log directory');
      const error = await hostApi.shell.openPath(dir);
      if (error) throw new Error(error);
    } catch {
      toast.error(t('logs.openFailed'));
    }
  }

  return (
    <section data-testid="setup-runtime-logs" className="mt-4 rounded-xl border border-border bg-surface-modal p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-medium">{t('logs.title')}</h2>
        <Button size="sm" variant="outline" onClick={openFolder}>
          <FolderOpen aria-hidden className="mr-2 h-4 w-4" />{t('logs.openFolder')}
        </Button>
      </div>
      <pre className="clawx-scroll-fade max-h-52 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-surface-input p-3 text-xs">
        {error && <span className="block text-red-700 dark:text-red-400">{error}</span>}
        {failed ? t('logs.failed') : content === null ? t('logs.loading') : content || t('logs.empty')}
      </pre>
    </section>
  );
}

function serviceState(status: GatewayStatus, initialized: boolean, lastError: string | null): CheckState {
  if (!initialized) return lastError ? 'failed' : 'pending';
  if (status.state === 'error') return 'failed';
  if (status.state === 'stopped') return status.error ? 'failed' : 'idle';
  return status.state === 'running' && status.gatewayReady === true ? 'ready' : 'pending';
}

export function Setup() {
  const { t } = useTranslation('setup');
  const navigate = useNavigate();
  const language = useSettingsStore(s => s.language);
  const setLanguage = useSettingsStore(s => s.setLanguage);
  const markSetupComplete = useSettingsStore(s => s.markSetupComplete);
  const { status, isInitialized, lastError, init, start } = useGatewayStore();
  const { accounts, statuses, loading, error, refreshProviderSnapshot } = useProviderStore();
  const python = usePythonPreparation(status.state);
  const [showLogs, setShowLogs] = useState(false);
  const [missingRuntime, setMissingRuntime] = useState(false);
  const stopped = isInitialized && isGatewayStopped(status);

  useEffect(() => {
    if (!stopped) return;
    let cancelled = false;
    void hostApi.openclaw.status().then(runtime => {
      if (!cancelled) setMissingRuntime(!runtime.packageExists || !runtime.isBuilt);
    }).catch(() => {
      // A failed diagnostic must not override the live Gateway status.
    });
    return () => { cancelled = true; };
  }, [stopped]);

  const service = serviceState(status, isInitialized, lastError);
  const configured = accounts.some(account => account.enabled !== false
    && hasConfiguredCredentials(account, statuses.find(item => item.id === account.id)));
  const model: CheckState = loading ? 'pending' : error ? 'failed' : configured ? 'ready' : 'idle';
  const needsModelSetup = model === 'idle';
  const showDiagnostics = service !== 'ready' || python.state === 'failed' || model === 'failed';

  function startService() {
    setMissingRuntime(false);
    void (isInitialized ? start() : init());
  }

  function finish(path: string) {
    markSetupComplete();
    navigate(path, { replace: true });
  }

  return (
    <div data-testid="setup-page" className="flex h-screen flex-col overflow-hidden bg-background text-sm text-foreground">
      <TitleBar />
      {window.electron?.platform === 'darwin' && <div className="drag-region h-8 shrink-0" />}
      <main className="clawx-scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-8">
        <div className="mx-auto my-auto w-full max-w-xl">
          <header data-testid="setup-welcome-step" className="mb-6 flex flex-col items-center gap-4 text-center">
            <img src={clawxIcon} alt="" className="w-16" />
            <h1 className="flex items-center justify-center gap-2 text-2xl font-medium">
              <Trans
                t={t}
                i18nKey="title"
                components={{ brand: <BrandWordmark testId="setup-wordmark" className="h-5 w-20 shrink-0" /> }}
              />
            </h1>
            <div role="group" aria-label={t('language')} className="flex flex-wrap justify-center gap-1">
              {SUPPORTED_LANGUAGES.map(lang => (
                <Button
                  key={lang.code}
                  lang={lang.code}
                  aria-pressed={language === lang.code}
                  variant="ghost"
                  size="sm"
                  className={language === lang.code ? 'bg-accent' : 'text-muted-foreground'}
                  onClick={() => setLanguage(lang.code)}
                >
                  {lang.label}
                </Button>
              ))}
            </div>
          </header>
          <div data-testid="setup-step-surface" className="divide-y divide-border rounded-xl border border-border bg-surface-modal px-5">
            <StatusRow
              id="setup-service" icon={Server} title={t('service.title')}
              state={service} label={t(`service.${service}`)}
              note={stopped && missingRuntime ? t('service.missing') : undefined}
            >
              {(service === 'idle' || service === 'failed') && (
                <Button size="sm" variant="outline" onClick={startService}>
                  {service === 'idle' ? t('service.start') : t('retry')}
                </Button>
              )}
            </StatusRow>
            <StatusRow
              id="setup-python" icon={Terminal} title={t('python.title')}
              state={python.state} label={t(`python.${python.state}`)}
            >
              {(python.state === 'idle' || python.state === 'failed') && (
                <Button size="sm" variant="outline" onClick={python.prepare}>
                  {python.state === 'idle' ? t('python.prepare') : t('retry')}
                </Button>
              )}
            </StatusRow>
            <StatusRow id="setup-model" icon={Cpu} title={t('model.title')} state={model} label={t(`model.${model}`)}>
              {model === 'failed' && <Button size="sm" variant="outline" onClick={refreshProviderSnapshot}>{t('retry')}</Button>}
            </StatusRow>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
            {(showDiagnostics || showLogs) && (
              <Button size="sm" variant="ghost" aria-expanded={showLogs} className="mr-auto text-muted-foreground" onClick={() => setShowLogs(!showLogs)}>
                <FileText aria-hidden className="mr-2 h-4 w-4" />{t(showLogs ? 'logs.hide' : 'logs.show')}
              </Button>
            )}
            <Button data-testid="setup-skip-button" variant={needsModelSetup ? 'outline' : 'default'} onClick={() => finish('/')}>
              {t(needsModelSetup ? 'model.explore' : 'enter')}
              {needsModelSetup && <ChevronRight aria-hidden className="ml-1 h-4 w-4" />}
            </Button>
            {needsModelSetup && (
              <Button data-testid="setup-configure-model" onClick={() => finish(accounts.length ? '/models' : '/models?add=provider')}>
                <SlidersHorizontal aria-hidden className="mr-2 h-4 w-4" />
                {t('model.configure')}
              </Button>
            )}
          </div>
          {showLogs && <RuntimeLogs error={service !== 'ready' ? status.error || lastError || undefined : undefined} />}
        </div>
      </main>
    </div>
  );
}
