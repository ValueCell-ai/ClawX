/**
 * Settings Page
 * Application configuration
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Sun, Moon, Monitor, RefreshCw, ExternalLink, Copy, FileText, CircleQuestionMark, ChevronRight, ChevronDown, Loader2, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from 'sonner';
import { useSettingsStore } from '@/stores/settings';
import { useGatewayStore } from '@/stores/gateway';
import { UpdateSettings } from '@/components/settings/UpdateSettings';
import { IssueReportExport } from '@/components/settings/IssueReportExport';
import { toUserMessage } from '@/lib/error-message';
import {
  clearUiTelemetry,
  getUiTelemetrySnapshot,
  subscribeUiTelemetry,
  trackUiEvent,
  type UiTelemetryEntry,
} from '@/lib/telemetry';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '@/i18n';
import {
  hostApi,
  type OpenClawCompactionReserveResult,
  type OpenClawDoctorResult,
} from '@/lib/host-api';
import { hostEvents } from '@/lib/host-events';
import { cn } from '@/lib/utils';
import { isGatewayRestarting } from '@/lib/gateway-status';
type ControlUiInfo = {
  url: string;
  token: string;
  port: number;
};

const settingsCardClass = 'min-w-0 rounded-xl border border-border bg-surface-modal px-4';
const settingsHeadingClass = 'py-3.5 font-sans text-base font-medium tracking-normal text-foreground';
const settingsRowsClass = 'divide-y divide-border';

function SettingsRow({ title, description, htmlFor, children }: {
  title: string;
  description?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 py-3.5">
      <div className="min-w-0">
        {htmlFor ? <Label htmlFor={htmlFor} className="text-sm font-medium">{title}</Label>
          : <p className="text-sm font-medium">{title}</p>}
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function SettingsValueRow({ title, htmlFor, description, testId, children }: {
  title: string;
  htmlFor: string;
  description?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div data-testid={testId} className="grid min-w-0 gap-2 py-3.5 md:grid-cols-[12rem_minmax(0,1fr)] md:items-start md:gap-4">
      <Label htmlFor={htmlFor} className="text-sm font-medium md:pt-2.5">{title}</Label>
      <div className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 items-center gap-2">{children}</div>
        {description && <p className="text-meta text-muted-foreground">{description}</p>}
      </div>
    </div>
  );
}

export function SettingsPreferences({ section }: { section: 'general' | 'advanced' | 'about' }) {
  const { t, i18n } = useTranslation('settings');
  const location = useLocation();
  const {
    theme,
    setTheme,
    language,
    setLanguage,
    chatReplyDisplayMode,
    setChatReplyDisplayMode,
    launchAtStartup,
    setLaunchAtStartup,
    gatewayAutoStart,
    setGatewayAutoStart,
    proxyEnabled,
    proxyServer,
    proxyHttpServer,
    proxyHttpsServer,
    proxyAllServer,
    proxyBypassRules,
    setProxyEnabled,
    setProxyServer,
    setProxyHttpServer,
    setProxyHttpsServer,
    setProxyAllServer,
    setProxyBypassRules,
    autoCheckUpdate,
    setAutoCheckUpdate,
    devModeUnlocked,
    setDevModeUnlocked,
    telemetryEnabled,
    setTelemetryEnabled,
  } = useSettingsStore();

  const { status: gatewayStatus, restart: restartGateway } = useGatewayStore();
  const [controlUiInfo, setControlUiInfo] = useState<ControlUiInfo | null>(null);
  const [openclawCliCommand, setOpenclawCliCommand] = useState('');
  const [openclawCliError, setOpenclawCliError] = useState<string | null>(null);
  const [proxyServerDraft, setProxyServerDraft] = useState('');
  const [proxyHttpServerDraft, setProxyHttpServerDraft] = useState('');
  const [proxyHttpsServerDraft, setProxyHttpsServerDraft] = useState('');
  const [proxyAllServerDraft, setProxyAllServerDraft] = useState('');
  const [proxyBypassRulesDraft, setProxyBypassRulesDraft] = useState('');
  const [proxyEnabledDraft, setProxyEnabledDraft] = useState(false);
  const [savingProxy, setSavingProxy] = useState(false);
  const [showTelemetryViewer, setShowTelemetryViewer] = useState(false);
  const [telemetryEntries, setTelemetryEntries] = useState<UiTelemetryEntry[]>([]);

  const isWindows = window.electron.platform === 'win32';
  const showCliTools = true;
  const [showLogs, setShowLogs] = useState(false);
  const [logContent, setLogContent] = useState('');
  const [doctorRunningMode, setDoctorRunningMode] = useState<'diagnose' | 'fix' | null>(null);
  const [doctorResult, setDoctorResult] = useState<OpenClawDoctorResult | null>(null);
  const [compactionReserve, setCompactionReserve] = useState<OpenClawCompactionReserveResult | null>(null);

  const handleShowLogs = async () => {
    try {
      const logs = await hostApi.logs.recent(100);
      setLogContent(logs.content);
      setShowLogs(true);
    } catch {
      setLogContent('(Failed to load logs)');
      setShowLogs(true);
    }
  };

  const handleOpenLogDir = async () => {
    try {
      const { dir: logDir } = await hostApi.logs.dir();
      if (logDir) {
        await hostApi.shell.showItemInFolder(logDir);
      }
    } catch {
      // ignore
    }
  };

  const handleRunOpenClawDoctor = async (mode: 'diagnose' | 'fix') => {
    setDoctorRunningMode(mode);
    try {
      const result = await hostApi.app.openClawDoctor(mode);
      setDoctorResult(result);
      if (result.success) {
        toast.success(mode === 'fix' ? t('developer.doctorFixSucceeded') : t('developer.doctorSucceeded'));
      } else {
        toast.error(result.error || (mode === 'fix' ? t('developer.doctorFixFailed') : t('developer.doctorFailed')));
      }
    } catch (error) {
      const message =
        toUserMessage(error) || (mode === 'fix' ? t('developer.doctorFixRunFailed') : t('developer.doctorRunFailed'));
      toast.error(message);
      setDoctorResult({
        mode,
        success: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        command: 'openclaw doctor',
        cwd: '',
        durationMs: 0,
        error: message,
      });
    } finally {
      setDoctorRunningMode(null);
    }
  };

  const handleCopyDoctorOutput = async () => {
    if (!doctorResult) return;
    const payload = [
      `command: ${doctorResult.command}`,
      `cwd: ${doctorResult.cwd}`,
      `exitCode: ${doctorResult.exitCode ?? 'null'}`,
      `durationMs: ${doctorResult.durationMs}`,
      '',
      '[stdout]',
      doctorResult.stdout.trim() || '(empty)',
      '',
      '[stderr]',
      doctorResult.stderr.trim() || '(empty)',
    ].join('\n');

    try {
      await navigator.clipboard.writeText(payload);
      toast.success(t('developer.doctorCopied'));
    } catch (error) {
      toast.error(`Failed to copy doctor output: ${String(error)}`);
    }
  };

  const refreshControlUiInfo = async () => {
    try {
      const result = await hostApi.gateway.controlUi();
      if (result.success && result.url && result.token && typeof result.port === 'number') {
        setControlUiInfo({ url: result.url, token: result.token, port: result.port });
      }
    } catch {
      // Ignore refresh errors
    }
  };

  const handleCopyGatewayToken = async () => {
    if (!controlUiInfo?.token) return;
    try {
      await navigator.clipboard.writeText(controlUiInfo.token);
      toast.success(t('developer.tokenCopied'));
    } catch (error) {
      toast.error(`Failed to copy token: ${String(error)}`);
    }
  };

  useEffect(() => {
    if (!showCliTools) return;
    let cancelled = false;

    (async () => {
      try {
        const result = await hostApi.openclaw.getCliCommand();
        if (cancelled) return;
        if (result.success && result.command) {
          setOpenclawCliCommand(result.command);
          setOpenclawCliError(null);
        } else {
          setOpenclawCliCommand('');
          setOpenclawCliError(result.error || 'OpenClaw CLI unavailable');
        }
      } catch (error) {
        if (cancelled) return;
        setOpenclawCliCommand('');
        setOpenclawCliError(String(error));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [devModeUnlocked, showCliTools]);

  useEffect(() => {
    if (!devModeUnlocked) {
      setCompactionReserve(null);
      return;
    }
    let cancelled = false;
    void hostApi.openclaw.getCompactionReserve()
      .then((result) => {
        if (!cancelled) setCompactionReserve(result);
      })
      .catch(() => {
        if (!cancelled) setCompactionReserve(null);
      });
    return () => {
      cancelled = true;
    };
  }, [devModeUnlocked]);

  useEffect(() => {
    const section = new URLSearchParams(location.search).get('section');
    if (section !== 'developer') return;
    const target = document.getElementById(section);
    target?.scrollIntoView({ block: 'start' });
    target?.focus({ preventScroll: true });
  }, [location.search, section]);

  const handleCopyCliCommand = async () => {
    if (!openclawCliCommand) return;
    try {
      await navigator.clipboard.writeText(openclawCliCommand);
      toast.success(t('developer.cmdCopied'));
    } catch (error) {
      toast.error(`Failed to copy command: ${String(error)}`);
    }
  };

  useEffect(() => {
    const unsubscribe = hostEvents.onOpenClawCliInstalled((installedPath) => {
      toast.success(`openclaw CLI installed at ${installedPath}`);
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!devModeUnlocked) return;
    setTelemetryEntries(getUiTelemetrySnapshot(200));
    const unsubscribe = subscribeUiTelemetry((entry) => {
      setTelemetryEntries((prev) => {
        const next = [...prev, entry];
        if (next.length > 200) {
          next.splice(0, next.length - 200);
        }
        return next;
      });
    });
    return unsubscribe;
  }, [devModeUnlocked]);

  useEffect(() => {
    setProxyEnabledDraft(proxyEnabled);
  }, [proxyEnabled]);

  useEffect(() => {
    setProxyServerDraft(proxyServer);
  }, [proxyServer]);

  useEffect(() => {
    setProxyHttpServerDraft(proxyHttpServer);
  }, [proxyHttpServer]);

  useEffect(() => {
    setProxyHttpsServerDraft(proxyHttpsServer);
  }, [proxyHttpsServer]);

  useEffect(() => {
    setProxyAllServerDraft(proxyAllServer);
  }, [proxyAllServer]);

  useEffect(() => {
    setProxyBypassRulesDraft(proxyBypassRules);
  }, [proxyBypassRules]);

  const proxySettingsDirty = useMemo(() => {
    return (
      proxyEnabledDraft !== proxyEnabled ||
      proxyServerDraft.trim() !== proxyServer ||
      proxyHttpServerDraft.trim() !== proxyHttpServer ||
      proxyHttpsServerDraft.trim() !== proxyHttpsServer ||
      proxyAllServerDraft.trim() !== proxyAllServer ||
      proxyBypassRulesDraft.trim() !== proxyBypassRules
    );
  }, [
    proxyAllServer,
    proxyAllServerDraft,
    proxyBypassRules,
    proxyBypassRulesDraft,
    proxyEnabled,
    proxyEnabledDraft,
    proxyHttpServer,
    proxyHttpServerDraft,
    proxyHttpsServer,
    proxyHttpsServerDraft,
    proxyServer,
    proxyServerDraft,
  ]);

  const handleSaveProxySettings = async () => {
    setSavingProxy(true);
    try {
      const normalizedProxyServer = proxyServerDraft.trim();
      const normalizedHttpServer = proxyHttpServerDraft.trim();
      const normalizedHttpsServer = proxyHttpsServerDraft.trim();
      const normalizedAllServer = proxyAllServerDraft.trim();
      const normalizedBypassRules = proxyBypassRulesDraft.trim();
      await hostApi.settings.setMany({
        proxyEnabled: proxyEnabledDraft,
        proxyServer: normalizedProxyServer,
        proxyHttpServer: normalizedHttpServer,
        proxyHttpsServer: normalizedHttpsServer,
        proxyAllServer: normalizedAllServer,
        proxyBypassRules: normalizedBypassRules,
      });

      setProxyServer(normalizedProxyServer);
      setProxyHttpServer(normalizedHttpServer);
      setProxyHttpsServer(normalizedHttpsServer);
      setProxyAllServer(normalizedAllServer);
      setProxyBypassRules(normalizedBypassRules);
      setProxyEnabled(proxyEnabledDraft);

      toast.success(t('gateway.proxySaved'));
      trackUiEvent('settings.proxy_saved', { enabled: proxyEnabledDraft });
    } catch (error) {
      toast.error(`${t('gateway.proxySaveFailed')}: ${toUserMessage(error)}`);
    } finally {
      setSavingProxy(false);
    }
  };

  const telemetryStats = useMemo(() => {
    let errorCount = 0;
    let slowCount = 0;
    for (const entry of telemetryEntries) {
      if (entry.event.endsWith('_error') || entry.event.includes('request_error')) {
        errorCount += 1;
      }
      const durationMs = typeof entry.payload.durationMs === 'number' ? entry.payload.durationMs : Number.NaN;
      if (Number.isFinite(durationMs) && durationMs >= 800) {
        slowCount += 1;
      }
    }
    return { total: telemetryEntries.length, errorCount, slowCount };
  }, [telemetryEntries]);

  const telemetryByEvent = useMemo(() => {
    const map = new Map<
      string,
      {
        event: string;
        count: number;
        errorCount: number;
        slowCount: number;
        totalDuration: number;
        timedCount: number;
        lastTs: string;
      }
    >();

    for (const entry of telemetryEntries) {
      const current = map.get(entry.event) ?? {
        event: entry.event,
        count: 0,
        errorCount: 0,
        slowCount: 0,
        totalDuration: 0,
        timedCount: 0,
        lastTs: entry.ts,
      };

      current.count += 1;
      current.lastTs = entry.ts;

      if (entry.event.endsWith('_error') || entry.event.includes('request_error')) {
        current.errorCount += 1;
      }

      const durationMs = typeof entry.payload.durationMs === 'number' ? entry.payload.durationMs : Number.NaN;
      if (Number.isFinite(durationMs)) {
        current.totalDuration += durationMs;
        current.timedCount += 1;
        if (durationMs >= 800) {
          current.slowCount += 1;
        }
      }

      map.set(entry.event, current);
    }

    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 12);
  }, [telemetryEntries]);

  const handleCopyTelemetry = async () => {
    try {
      const serialized = telemetryEntries.map((entry) => JSON.stringify(entry)).join('\n');
      await navigator.clipboard.writeText(serialized);
      toast.success(t('developer.telemetryCopied'));
    } catch (error) {
      toast.error(`${t('common:status.error')}: ${String(error)}`);
    }
  };

  const handleClearTelemetry = () => {
    clearUiTelemetry();
    setTelemetryEntries([]);
    toast.success(t('developer.telemetryCleared'));
  };

  const handleLanguageChange = (nextLanguage: string) => {
    if (nextLanguage === language) return;
    const translateNext = i18n.getFixedT(nextLanguage, 'settings');
    setLanguage(nextLanguage);
    toast.success(translateNext('appearance.menuLanguageUpdated'));
  };

  const gatewayRestarting = isGatewayRestarting(gatewayStatus);
  const gatewayStateLabel = gatewayRestarting ? 'common:gateway.restarting' : `common:status.${gatewayStatus.state}`;

  return (
    <div data-testid="settings-preferences" className="space-y-4">
      {section === 'general' && (
        <section className={cn(settingsCardClass, settingsRowsClass)}>
          <SettingsRow title={t('appearance.theme')}>
            <div role="group" aria-label={t('appearance.theme')} className="flex flex-wrap gap-1">
              {([{ id: 'light', icon: Sun }, { id: 'dark', icon: Moon }, { id: 'system', icon: Monitor }] as const)
                .map(({ id, icon: Icon }) => (
                  <Button
                    key={id}
                    variant="ghost"
                    size="sm"
                    aria-pressed={theme === id}
                    className={cn('text-muted-foreground', theme === id && 'bg-black/5 text-foreground dark:bg-white/10')}
                    onClick={() => setTheme(id)}
                  >
                    <Icon aria-hidden="true" className="mr-2 h-4 w-4" />
                    {t(`appearance.${id}`)}
                  </Button>
                ))}
            </div>
          </SettingsRow>
          <SettingsRow title={t('appearance.language')}>
            <div role="group" aria-label={t('appearance.language')} className="flex flex-wrap gap-1">
              {SUPPORTED_LANGUAGES.map((lang) => (
                <Button
                  key={lang.code}
                  variant="ghost"
                  size="sm"
                  aria-pressed={language === lang.code}
                  className={cn('text-muted-foreground', language === lang.code && 'bg-black/5 text-foreground dark:bg-white/10')}
                  onClick={() => handleLanguageChange(lang.code)}
                >
                  {lang.label}
                </Button>
              ))}
            </div>
          </SettingsRow>
          <SettingsRow title={t('appearance.replyDisplay.title')}>
            <div role="group" aria-label={t('appearance.replyDisplay.title')} className="flex flex-wrap gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={chatReplyDisplayMode === 'concise'}
                    className={cn('gap-1.5 text-muted-foreground', chatReplyDisplayMode === 'concise' && 'bg-black/5 text-foreground dark:bg-white/10')}
                    onClick={() => setChatReplyDisplayMode('concise')}
                  >
                    {t('appearance.replyDisplay.concise')}
                    <CircleQuestionMark aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent data-testid="reply-display-help" side="top" align="end" className="max-w-xs">{t('appearance.replyDisplay.description')}</TooltipContent>
              </Tooltip>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={chatReplyDisplayMode === 'detailed'}
                className={cn('text-muted-foreground', chatReplyDisplayMode === 'detailed' && 'bg-black/5 text-foreground dark:bg-white/10')}
                onClick={() => setChatReplyDisplayMode('detailed')}
              >
                {t('appearance.replyDisplay.detailed')}
              </Button>
            </div>
          </SettingsRow>
          <SettingsRow title={t('appearance.launchAtStartup')} htmlFor="settings-launch-at-startup">
            <Switch id="settings-launch-at-startup" checked={launchAtStartup} onCheckedChange={setLaunchAtStartup} />
          </SettingsRow>
        </section>
      )}

      {section === 'advanced' && (
        <>
          <section className={settingsCardClass} aria-labelledby="settings-service-privacy-title" data-testid="settings-service-privacy">
            <h2 id="settings-service-privacy-title" className={settingsHeadingClass}>{t('advanced.servicesPrivacy')}</h2>
            <div className={cn('border-t border-border', settingsRowsClass)}>
              <div data-testid="settings-gateway-section">
                <SettingsRow title={t('gateway.title')}>
                  <span className="text-meta text-muted-foreground">{t('gateway.port')} {gatewayStatus.port}</span>
                  <Badge role="status" variant={gatewayRestarting ? 'warning' : gatewayStatus.state === 'running' ? 'success' : gatewayStatus.state === 'error' ? 'destructive' : 'secondary'}>
                    {t(gatewayStateLabel)}
                  </Badge>
                  <Button variant="outline" size="sm" onClick={restartGateway}>
                    <RefreshCw aria-hidden="true" className="mr-1.5 size-4" />{t('common:actions.restart')}
                  </Button>
                  <Button variant="outline" size="sm" aria-expanded={showLogs} onClick={showLogs ? () => setShowLogs(false) : handleShowLogs}>
                    <FileText aria-hidden="true" className="mr-1.5 size-4" />{t('gateway.logs')}
                  </Button>
                </SettingsRow>
                {showLogs && (
                  <div className="space-y-2 pb-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">{t('gateway.appLogs')}</p>
                      <Button variant="outline" size="sm" onClick={handleOpenLogDir}>
                        <ExternalLink aria-hidden="true" className="mr-1.5 size-4" />{t('gateway.openFolder')}
                      </Button>
                    </div>
                    <pre className="clawx-scroll-fade max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-input p-3 font-mono text-meta text-muted-foreground">
                      {logContent || t('chat:noLogs')}
                    </pre>
                  </div>
                )}
              </div>
              <SettingsRow title={t('gateway.autoStart')} htmlFor="settings-gateway-auto-start">
                <Switch id="settings-gateway-auto-start" checked={gatewayAutoStart} onCheckedChange={setGatewayAutoStart} />
              </SettingsRow>
              <SettingsRow title={t('advanced.telemetry')} description={t('advanced.telemetryDesc')} htmlFor="settings-telemetry">
                <Switch id="settings-telemetry" checked={telemetryEnabled} onCheckedChange={setTelemetryEnabled} />
              </SettingsRow>
            </div>
          </section>

          <section id="developer" tabIndex={-1} aria-labelledby="settings-developer-heading" data-testid="settings-developer-section" className={settingsCardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
              <div className="min-w-0">
                <h2 id="settings-developer-heading" data-testid="settings-developer-title" className="text-base font-medium">
                  <Label htmlFor="settings-developer-mode" className="text-base font-medium">{t('developer.title')}</Label>
                </h2>
                <p className="mt-1 text-sm text-muted-foreground" data-testid="settings-developer-mode-desc">{t('advanced.devModeDesc')}</p>
              </div>
              <Switch id="settings-developer-mode" aria-label={t('advanced.devMode')} checked={devModeUnlocked} onCheckedChange={setDevModeUnlocked} data-testid="settings-dev-mode-switch" />
            </div>
            {devModeUnlocked && (
              <div data-testid="settings-developer-advanced" className={cn('border-t border-border', settingsRowsClass)}>
                <div data-testid="settings-proxy-section">
                  <SettingsRow title={t('gateway.proxyTitle')}>
                    <Switch id="settings-proxy-enabled" aria-label={t('gateway.proxyTitle')} checked={proxyEnabledDraft} onCheckedChange={setProxyEnabledDraft} data-testid="settings-proxy-toggle" />
                    <Button size="sm" onClick={handleSaveProxySettings} disabled={savingProxy || !proxySettingsDirty} data-testid="settings-proxy-save-button">
                      {savingProxy ? <Loader2 aria-hidden="true" className="mr-1.5 size-4 animate-spin" /> : <Save aria-hidden="true" className="mr-1.5 size-4" />}
                      {savingProxy ? t('common:status.saving') : t('common:actions.save')}
                    </Button>
                  </SettingsRow>
                  {proxyEnabledDraft && (
                    <div className="space-y-4 py-3.5">
                      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                        <div className="min-w-0 space-y-2">
                          <Label htmlFor="proxy-server" className="text-sm font-medium">{t('gateway.proxyServer')}</Label>
                          <Input id="proxy-server" value={proxyServerDraft} onChange={event => setProxyServerDraft(event.target.value)} placeholder="http://127.0.0.1:7890" className="h-9 bg-surface-modal text-sm" />
                          <p className="text-meta text-muted-foreground">{t('gateway.proxyServerHelp')}</p>
                        </div>
                        <div className="min-w-0 space-y-2">
                          <Label htmlFor="proxy-bypass" className="text-sm font-medium">{t('gateway.proxyBypass')}</Label>
                          <Input id="proxy-bypass" value={proxyBypassRulesDraft} onChange={event => setProxyBypassRulesDraft(event.target.value)} placeholder="<local>;localhost;127.0.0.1;::1" className="h-9 bg-surface-modal text-sm" />
                          <p className="text-meta text-muted-foreground">{t('gateway.proxyBypassHelp')}</p>
                        </div>
                      </div>
                      <details className="group" data-testid="settings-proxy-overrides">
                        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                          <ChevronRight aria-hidden="true" className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                          {t('gateway.proxyOverrides')}
                        </summary>
                        <div className="grid min-w-0 gap-4 pt-4 sm:grid-cols-2">
                          {[
                            { id: 'proxy-http-server', label: 'proxyHttpServer', value: proxyHttpServerDraft, update: setProxyHttpServerDraft, placeholder: 'http://127.0.0.1:7890' },
                            { id: 'proxy-https-server', label: 'proxyHttpsServer', value: proxyHttpsServerDraft, update: setProxyHttpsServerDraft, placeholder: 'http://127.0.0.1:7890' },
                            { id: 'proxy-all-server', label: 'proxyAllServer', value: proxyAllServerDraft, update: setProxyAllServerDraft, placeholder: 'socks5://127.0.0.1:7891' },
                          ].map(field => (
                            <div key={field.id} className="min-w-0 space-y-2">
                              <Label htmlFor={field.id} className="text-sm font-medium">{t(`gateway.${field.label}`)}</Label>
                              <Input id={field.id} value={field.value} onChange={event => field.update(event.target.value)} placeholder={proxyServerDraft || field.placeholder} className="h-9 bg-surface-modal text-sm" />
                            </div>
                          ))}
                        </div>
                        <p className="pt-2 text-meta text-muted-foreground">{t('gateway.proxyOverridesHelp')}</p>
                      </details>
                    </div>
                  )}
                </div>
                <div data-testid="settings-runtime-section" className={settingsRowsClass}>
                  <SettingsRow title={t('developer.console')}>
                    <Button variant="outline" size="sm" data-testid="settings-open-dev-console"
                      onClick={() => void hostApi.gateway.controlUi().then(async result => {
                        if (!result.success || !result.url) throw new Error(result.error || t('developer.consoleUnavailable'));
                        await hostApi.shell.openExternal(result.url);
                      }).catch(error => toast.error(toUserMessage(error) || t('developer.consoleUnavailable')))}>
                      <ExternalLink aria-hidden="true" className="mr-1.5 size-4" />{t('developer.openConsole')}
                    </Button>
                  </SettingsRow>
                  <SettingsValueRow title={t('developer.gatewayToken')} htmlFor="settings-gateway-token">
                    <Input id="settings-gateway-token" data-testid="settings-developer-gateway-token" readOnly value={controlUiInfo?.token || ''} placeholder={t('developer.tokenUnavailable')} className="h-9 min-w-0 flex-1 bg-surface-input font-mono text-sm" />
                    <Button type="button" variant="outline" size="sm" onClick={refreshControlUiInfo} disabled={!devModeUnlocked}>
                      <RefreshCw aria-hidden="true" className="mr-1.5 size-4" />{t('common:actions.load')}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={handleCopyGatewayToken} disabled={!controlUiInfo?.token}>
                      <Copy aria-hidden="true" className="mr-1.5 size-4" />{t('common:actions.copy')}
                    </Button>
                  </SettingsValueRow>
                  {showCliTools && (
                    <SettingsValueRow title={t('developer.cli')} htmlFor="settings-cli-command" description={isWindows ? t('developer.cliPowershell') : undefined}>
                      <Input id="settings-cli-command" readOnly value={openclawCliCommand} placeholder={openclawCliError || t('developer.cmdUnavailable')} className="h-9 min-w-0 flex-1 bg-surface-input font-mono text-sm" />
                      <Button type="button" variant="outline" size="sm" onClick={handleCopyCliCommand} disabled={!openclawCliCommand}>
                        <Copy aria-hidden="true" className="mr-1.5 size-4" />{t('common:actions.copy')}
                      </Button>
                    </SettingsValueRow>
                  )}
                  <SettingsValueRow testId="settings-developer-compaction-reserve" title={t('developer.compactionReserve')} htmlFor="settings-compaction-reserve" description={t('developer.compactionReserveDesc')}>
                    <Input id="settings-compaction-reserve" readOnly value={compactionReserve?.reserveTokensFloor?.toLocaleString() || ''} placeholder={t('developer.compactionReserveUnavailable')} className="h-9 min-w-0 flex-1 bg-surface-input font-mono text-sm" />
                  </SettingsValueRow>
                </div>
                <div data-testid="settings-diagnostics-section" className={settingsRowsClass}>
                  <div>
                    <SettingsRow title={t('developer.doctor')}>
                      <Button type="button" variant="outline" size="sm" onClick={() => void handleRunOpenClawDoctor('diagnose')} disabled={doctorRunningMode !== null}>
                        <RefreshCw aria-hidden="true" className={cn('mr-1.5 size-4', doctorRunningMode === 'diagnose' && 'animate-spin')} />
                        {doctorRunningMode === 'diagnose' ? t('common:status.running') : t('developer.runDoctor')}
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => void handleRunOpenClawDoctor('fix')} disabled={doctorRunningMode !== null}>
                        <RefreshCw aria-hidden="true" className={cn('mr-1.5 size-4', doctorRunningMode === 'fix' && 'animate-spin')} />
                        {doctorRunningMode === 'fix' ? t('common:status.running') : t('developer.runDoctorFix')}
                      </Button>
                      {doctorResult && <Button type="button" variant="outline" size="sm" onClick={handleCopyDoctorOutput}>
                        <Copy aria-hidden="true" className="mr-1.5 size-4" />{t('common:actions.copy')}
                      </Button>}
                    </SettingsRow>
                    {doctorResult && (
                      <div className="space-y-3 pb-3.5" data-testid="settings-doctor-result">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-meta text-muted-foreground">
                          <Badge variant={doctorResult.success ? 'success' : 'destructive'}>
                            {doctorResult.mode === 'fix' ? doctorResult.success ? t('developer.doctorFixOk') : t('developer.doctorFixIssue') : doctorResult.success ? t('developer.doctorOk') : t('developer.doctorIssue')}
                          </Badge>
                          <span>{t('developer.doctorExitCode')}: {doctorResult.exitCode ?? '—'}</span>
                          <span>{t('developer.doctorDuration')}: {Math.round(doctorResult.durationMs)} ms</span>
                        </div>
                        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-meta text-muted-foreground">
                          <dt>{t('developer.doctorCommand')}</dt><dd className="break-all font-mono">{doctorResult.command}</dd>
                          <dt>{t('developer.doctorWorkingDir')}</dt><dd className="break-all font-mono">{doctorResult.cwd || '—'}</dd>
                          {doctorResult.error && <><dt>{t('developer.doctorError')}</dt><dd className="break-words text-destructive">{doctorResult.error}</dd></>}
                        </dl>
                        <div className="grid min-w-0 gap-3 md:grid-cols-2">
                          {[['doctorStdout', doctorResult.stdout], ['doctorStderr', doctorResult.stderr]].map(([label, output]) => (
                            <div key={label} className="min-w-0 space-y-2">
                              <p className="text-sm font-medium">{t(`developer.${label}`)}</p>
                              <pre className="clawx-scroll-fade max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-input p-3 font-mono text-meta text-muted-foreground">{output.trim() || t('developer.doctorOutputEmpty')}</pre>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <div>
                    <SettingsRow title={t('developer.telemetryViewer')} description={t('developer.telemetryViewerDesc')}>
                      <Button type="button" variant="outline" size="sm" aria-expanded={showTelemetryViewer} onClick={() => setShowTelemetryViewer(prev => !prev)} data-testid="settings-telemetry-toggle">
                        {showTelemetryViewer ? t('common:actions.hide') : t('common:actions.show')}
                        <ChevronDown aria-hidden="true" className={cn('ml-1.5 size-4 transition-transform motion-reduce:transition-none', showTelemetryViewer && 'rotate-180')} />
                      </Button>
                    </SettingsRow>
                    {showTelemetryViewer && (
                      <div className="space-y-3 pb-3.5" data-testid="settings-telemetry-viewer">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-muted-foreground">
                            {[[t('developer.telemetryTotal'), telemetryStats.total], [t('developer.telemetryErrors'), telemetryStats.errorCount], [t('developer.telemetrySlow'), telemetryStats.slowCount]].map(([label, value]) => (
                              <div key={label} className="flex gap-1.5"><dt>{label}</dt><dd className="font-medium text-foreground tabular-nums">{value}</dd></div>
                            ))}
                          </dl>
                          <div className="flex gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={handleCopyTelemetry}>
                              <Copy aria-hidden="true" className="mr-1.5 size-4" />{t('common:actions.copy')}
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={handleClearTelemetry}>{t('common:actions.clear')}</Button>
                          </div>
                        </div>
                        <div className="clawx-scroll-fade max-h-80 overflow-auto rounded-lg border border-border bg-surface-input">
                          {telemetryByEvent.length > 0 && (
                            <div className="border-b border-border p-3">
                              <p className="mb-2 text-sm font-medium">{t('developer.telemetryAggregated')}</p>
                              <table className="w-full table-fixed text-meta">
                                <thead className="text-left text-muted-foreground"><tr>
                                  <th scope="col" className="w-2/5 pb-2 font-normal">{t('developer.telemetryEvent')}</th>
                                  <th scope="col" className="pb-2 text-right font-normal">{t('developer.telemetryTotal')}</th>
                                  <th scope="col" className="pb-2 text-right font-normal">{t('developer.telemetryAverage')}</th>
                                  <th scope="col" className="pb-2 text-right font-normal">{t('developer.telemetrySlow')}</th>
                                  <th scope="col" className="pb-2 text-right font-normal">{t('developer.telemetryErrors')}</th>
                                </tr></thead>
                                <tbody className="divide-y divide-border">
                                  {telemetryByEvent.map(item => <tr key={item.event}>
                                    <td className="break-all py-1.5 pr-2 font-mono">{item.event}</td>
                                    <td className="py-1.5 text-right tabular-nums">{item.count}</td>
                                    <td className="py-1.5 text-right tabular-nums">{item.timedCount > 0 ? Math.round(item.totalDuration / item.timedCount) : 0} ms</td>
                                    <td className="py-1.5 text-right tabular-nums">{item.slowCount}</td>
                                    <td className="py-1.5 text-right tabular-nums">{item.errorCount}</td>
                                  </tr>)}
                                </tbody>
                              </table>
                            </div>
                          )}
                          <div className="divide-y divide-border font-mono text-meta">
                            {telemetryEntries.length === 0 ? <p className="p-4 text-center text-muted-foreground">{t('developer.telemetryEmpty')}</p> : telemetryEntries.slice().reverse().map(entry => (
                              <div key={entry.id} className="space-y-2 p-3">
                                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                  <span className="break-all font-medium">{entry.event}</span>
                                  <span className="text-muted-foreground">{entry.ts}</span>
                                </div>
                                <pre className="whitespace-pre-wrap break-words text-muted-foreground">{JSON.stringify({ count: entry.count, ...entry.payload }, null, 2)}</pre>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {section === 'about' && (
        <>
          <section className={settingsCardClass}>
            <h2 className={settingsHeadingClass}>{t('updates.title')}</h2>
            <div className={cn('border-t border-border', settingsRowsClass)}>
              <UpdateSettings />
              <SettingsRow title={t('updates.autoCheck')} htmlFor="settings-auto-check-update">
                <Switch id="settings-auto-check-update" checked={autoCheckUpdate} onCheckedChange={setAutoCheckUpdate} />
              </SettingsRow>
            </div>
          </section>
          <section className={settingsCardClass} data-testid="settings-support-section">
            <h2 className={settingsHeadingClass}>{t('support.title')}</h2>
            <div className="border-t border-border">
              <SettingsRow title={t('about.appName')} description={t('about.basedOn')}>
                <Button variant="outline" size="sm" onClick={() => window.electron.openExternal('https://claw-x.com')}>
                  {t('about.docs')}
                </Button>
                <Button variant="outline" size="sm" onClick={() => window.electron.openExternal('https://github.com/ValueCell-ai/ClawX')}>
                  {t('about.github')}
                </Button>
                <Button variant="outline" size="sm" onClick={() =>
                  window.electron.openExternal('https://icnnp7d0dymg.feishu.cn/wiki/UyfOwQ2cAiJIP6kqUW8cte5Bnlc')}>
                  {t('about.faq')}
                </Button>
              </SettingsRow>
            </div>
            <div className="border-t border-border py-3.5">
              <IssueReportExport />
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export default SettingsPreferences;
