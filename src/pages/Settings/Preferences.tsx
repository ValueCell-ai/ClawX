/**
 * Settings Page
 * Application configuration
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Sun, Moon, Monitor, RefreshCw, ExternalLink, Copy, CircleQuestionMark, ChevronDown, Loader2, Save, Globe, Github } from 'lucide-react';
import logoSvg from '@/assets/logo.svg';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import * as DropdownMenu from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import { useSettingsStore } from '@/stores/settings';
import { useGatewayStore } from '@/stores/gateway';
import { UpdateSettings } from '@/components/settings/UpdateSettings';
import { IssueReportExport } from '@/components/settings/IssueReportExport';
import { BrandWordmark } from '@/components/layout/BrandWordmark';
import { toUserMessage } from '@/lib/error-message';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '@/i18n';
import {
  hostApi,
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
        {htmlFor ? (
          // `htmlFor` names the row's Switch. Keep the <label for> association so assistive
          // tech still announces the switch by its title, but cancel the label's click
          // activation: clicking, double-clicking or drag-selecting the title text must
          // not toggle the switch; only the switch itself toggles.
          <Label htmlFor={htmlFor} className="text-sm font-medium" onClick={(event) => event.preventDefault()}>
            {title}
          </Label>
        ) : (
          <p className="text-sm font-medium">{title}</p>
        )}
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

/** Small "?" trigger that keeps a field's explanation off the page until it is needed. */
function HintIcon({ hint, testId }: { hint: string; testId: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-5 w-5 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={hint}
          data-testid={testId}
        >
          <CircleQuestionMark aria-hidden="true" className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-xs" data-testid={`${testId}-tip`}>{hint}</TooltipContent>
    </Tooltip>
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

  const isWindows = window.electron.platform === 'win32';
  const showCliTools = true;
  const [showLogs, setShowLogs] = useState(false);
  const [logContent, setLogContent] = useState('');
  const logPanelRef = useRef<HTMLPreElement>(null);
  const [doctorRunningMode, setDoctorRunningMode] = useState<'diagnose' | 'fix' | null>(null);
  const [doctorResult, setDoctorResult] = useState<OpenClawDoctorResult | null>(null);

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

  // The panel shows the tail of today's log, so open it at the newest line instead of
  // the oldest one; re-expanding refetches and lands on the new end again.
  useLayoutEffect(() => {
    const panel = logPanelRef.current;
    if (!showLogs || !panel) return;
    panel.scrollTop = panel.scrollHeight;
  }, [showLogs, logContent]);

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

  // Load the control-UI facts (token, port, URL) when the developer rows appear,
  // and refetch on every gateway state change so the read-only facts stay fresh;
  // the token itself is generated once and never rotates.
  useEffect(() => {
    if (!devModeUnlocked) {
      setControlUiInfo(null);
      return;
    }
    let cancelled = false;
    void hostApi.gateway.controlUi()
      .then((result) => {
        if (!cancelled && result.success && result.url && result.token && typeof result.port === 'number') {
          setControlUiInfo({ url: result.url, token: result.token, port: result.port });
        }
      })
      .catch(() => {
        // Keep the placeholder; the next gateway state change retries.
      });
    return () => {
      cancelled = true;
    };
  }, [devModeUnlocked, gatewayStatus.state]);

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
    } catch (error) {
      toast.error(`${t('gateway.proxySaveFailed')}: ${toUserMessage(error)}`);
    } finally {
      setSavingProxy(false);
    }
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
          {/* Privacy: what ClawX itself shares with the outside world. */}
          <section className={settingsCardClass} aria-labelledby="settings-privacy-title" data-testid="settings-privacy-section">
            <h2 id="settings-privacy-title" className={settingsHeadingClass}>{t('advanced.privacy')}</h2>
            <div className={cn('border-t border-border', settingsRowsClass)}>
              <SettingsRow title={t('advanced.telemetry')} description={t('advanced.telemetryDesc')} htmlFor="settings-telemetry">
                <Switch id="settings-telemetry" checked={telemetryEnabled} onCheckedChange={setTelemetryEnabled} />
              </SettingsRow>
            </div>
          </section>

          {/* The developer unlock stands outside the collections: it gates developer
              rows in the OpenClaw collection and in the ClawX one, so it belongs to
              neither. Plain heading, no <label for>: clicking the title must not
              toggle the switch. */}
          <section id="developer" tabIndex={-1} aria-labelledby="settings-developer-heading" data-testid="settings-developer-section" className={settingsCardClass}>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 py-3.5">
              <h2 id="settings-developer-heading" data-testid="settings-developer-title" className="font-sans text-base font-medium tracking-normal text-foreground">{t('developer.title')}</h2>
              <Switch id="settings-developer-mode" aria-label={t('advanced.devMode')} checked={devModeUnlocked} onCheckedChange={setDevModeUnlocked} data-testid="settings-dev-mode-switch" />
            </div>
          </section>

          {/* OpenClaw: the local service and the tools that operate it. Developer
              rows stay gated; the gateway rows above them are always visible. */}
          <section className={settingsCardClass} aria-labelledby="settings-openclaw-title" data-testid="settings-openclaw-section">
            <h2 id="settings-openclaw-title" className={settingsHeadingClass}>{t('advanced.openclawService')}</h2>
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
                </SettingsRow>
              </div>
              <SettingsRow title={t('gateway.autoStart')} htmlFor="settings-gateway-auto-start">
                <Switch id="settings-gateway-auto-start" checked={gatewayAutoStart} onCheckedChange={setGatewayAutoStart} />
              </SettingsRow>
              {devModeUnlocked && (
                <div data-testid="settings-openclaw-dev-tools" className={settingsRowsClass}>
                  <div data-testid="settings-proxy-section">
                    <SettingsRow title={t('gateway.proxyTitle')} description={t('gateway.proxyDesc')}>
                      <Switch id="settings-proxy-enabled" aria-label={t('gateway.proxyTitle')} checked={proxyEnabledDraft} onCheckedChange={setProxyEnabledDraft} data-testid="settings-proxy-toggle" />
                    </SettingsRow>
                    {proxyEnabledDraft && (
                      <div className="pb-3.5">
                        {/* One row per scope: the default, then the per-protocol overrides that
                            inherit it. Empty overrides show the inherited value as their placeholder. */}
                        <div className="grid min-w-0 grid-cols-[minmax(0,10rem)_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
                          {[
                            { id: 'proxy-server', label: t('gateway.proxyScopeDefault'), hint: t('gateway.proxyFieldsHint'), value: proxyServerDraft, update: setProxyServerDraft, placeholder: 'http://127.0.0.1:7890' },
                            { id: 'proxy-http-server', hint: undefined, label: t('gateway.proxyHttpServer'), value: proxyHttpServerDraft, update: setProxyHttpServerDraft, placeholder: proxyServerDraft || 'http://127.0.0.1:7890' },
                            { id: 'proxy-https-server', hint: undefined, label: t('gateway.proxyHttpsServer'), value: proxyHttpsServerDraft, update: setProxyHttpsServerDraft, placeholder: proxyServerDraft || 'http://127.0.0.1:7890' },
                            { id: 'proxy-all-server', hint: undefined, label: t('gateway.proxyAllServer'), value: proxyAllServerDraft, update: setProxyAllServerDraft, placeholder: proxyServerDraft || 'socks5://127.0.0.1:7891' },
                            { id: 'proxy-bypass', label: t('gateway.proxyBypass'), hint: t('gateway.proxyBypassHelp'), value: proxyBypassRulesDraft, update: setProxyBypassRulesDraft, placeholder: '<local>;localhost;127.0.0.1;::1' },
                          ].map(field => (
                            <Fragment key={field.id}>
                              <div className="flex min-w-0 items-center gap-1">
                                <Label htmlFor={field.id} className="text-sm font-medium">{field.label}</Label>
                                {field.hint && <HintIcon hint={field.hint} testId={`proxy-hint-${field.id}`} />}
                              </div>
                              <Input id={field.id} value={field.value} onChange={event => field.update(event.target.value)} placeholder={field.placeholder} className="h-9 bg-surface-modal text-sm" />
                            </Fragment>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* The save action exists only while the draft differs from the
                        saved settings; a clean form shows no button at all. */}
                    {proxySettingsDirty && (
                      <div className="flex justify-end pb-3.5">
                        <Button variant="outline" size="sm" onClick={handleSaveProxySettings} disabled={savingProxy} data-testid="settings-proxy-save-button">
                          {savingProxy ? <Loader2 aria-hidden="true" className="mr-1.5 size-4 animate-spin" /> : <Save aria-hidden="true" className="mr-1.5 size-4" />}
                          {savingProxy ? t('common:status.saving') : t('gateway.proxySave')}
                        </Button>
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
                  </div>
                  <div data-testid="settings-diagnostics-section" className={settingsRowsClass}>
                    <div>
                      <SettingsRow title={t('developer.doctor')}>
                        {/* Split button: diagnosing is the everyday action; the mutating
                            repair run lives behind the dropdown. */}
                        <div className="flex items-stretch">
                          <Button type="button" variant="outline" size="sm" className="rounded-r-none border-r-0" onClick={() => void handleRunOpenClawDoctor('diagnose')} disabled={doctorRunningMode !== null}>
                            <RefreshCw aria-hidden="true" className={cn('mr-1.5 size-4', doctorRunningMode === 'diagnose' && 'animate-spin')} />
                            {doctorRunningMode === 'diagnose' ? t('common:status.running') : t('developer.runDoctor')}
                          </Button>
                          <DropdownMenu.Root>
                            <DropdownMenu.Trigger asChild>
                              <Button type="button" variant="outline" size="sm" className="rounded-l-none px-2" aria-label={t('developer.doctorMoreActions')} title={t('developer.doctorMoreActions')} disabled={doctorRunningMode !== null} data-testid="settings-doctor-more">
                                <ChevronDown aria-hidden="true" className="size-4" />
                              </Button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content align="end" sideOffset={6} className="clawx-menu-list min-w-44 rounded-xl border border-border bg-surface-modal p-1.5 shadow-xl">
                                <DropdownMenu.Item className="clawx-menu-item flex h-9 items-center gap-2 text-sm" onSelect={() => void handleRunOpenClawDoctor('fix')} data-testid="settings-doctor-fix">
                                  <RefreshCw aria-hidden="true" className={cn('size-4', doctorRunningMode === 'fix' && 'animate-spin')} />
                                  {t('developer.runDoctorFix')}
                                </DropdownMenu.Item>
                              </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                          </DropdownMenu.Root>
                        </div>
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
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* ClawX configuration: ClawX's own diagnostics. Every row here is
              developer content, so the whole collection appears only unlocked. */}
          {devModeUnlocked && (
            <section className={settingsCardClass} aria-labelledby="settings-clawx-title" data-testid="settings-clawx-section">
              <h2 id="settings-clawx-title" className={settingsHeadingClass}>{t('advanced.clawxConfig')}</h2>
              <div className={cn('border-t border-border', settingsRowsClass)}>
                <div data-testid="settings-developer-advanced" className={settingsRowsClass}>
                  <div data-testid="settings-app-logs-section">
                    <SettingsRow title={t('gateway.appLogs')} description={t('developer.appLogsDesc')}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-expanded={showLogs}
                        onClick={showLogs ? () => setShowLogs(false) : handleShowLogs}
                        data-testid="settings-app-logs-toggle"
                      >
                        {showLogs ? t('common:actions.hide') : t('common:actions.show')}
                        <ChevronDown aria-hidden="true" className={cn('ml-1.5 size-4 transition-transform motion-reduce:transition-none', showLogs && 'rotate-180')} />
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={handleOpenLogDir}>
                        <ExternalLink aria-hidden="true" className="mr-1.5 size-4" />{t('gateway.openFolder')}
                      </Button>
                    </SettingsRow>
                    {showLogs && (
                      <div className="space-y-2 pb-3.5" data-testid="settings-app-logs">
                        <pre ref={logPanelRef} className="clawx-scroll-fade max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-input p-3 font-mono text-meta text-muted-foreground">
                          {logContent || t('chat:noLogs')}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}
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
              {/* Brand lockup matches the sidebar header scale; the attribution
                  sits beside it like a subtitle. */}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <div role="img" aria-label="ClawX" className="flex shrink-0 items-center gap-2">
                    <img src={logoSvg} alt="" className="h-[25.2px] w-auto" />
                    <BrandWordmark className="h-[17.1px] w-[68.4px]" />
                  </div>
                  <p className="min-w-0 text-sm text-muted-foreground">{t('about.basedOn')}</p>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => window.electron.openExternal('https://claw-x.com')}>
                    <Globe aria-hidden="true" className="mr-1.5 size-4" />
                    {t('about.docs')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => window.electron.openExternal('https://github.com/ValueCell-ai/ClawX')}>
                    <Github aria-hidden="true" className="mr-1.5 size-4" />
                    {t('about.github')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() =>
                    window.electron.openExternal('https://icnnp7d0dymg.feishu.cn/wiki/UyfOwQ2cAiJIP6kqUW8cte5Bnlc')}>
                    <CircleQuestionMark aria-hidden="true" className="mr-1.5 size-4" />
                    {t('about.faq')}
                  </Button>
                </div>
              </div>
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
