import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { RefreshCw, AlertCircle, Plus, Copy, RotateCcw, ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useGatewayStore } from '@/stores/gateway';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ManagementPageHeader } from '@/components/layout/ManagementPageHeader';
import channelsHeaderIllustration from '@/assets/illustrations/channels-header.webp';
import {
  hostApi,
  type ChannelAccountsResult,
  type ChannelGroupItem,
  type DiagnosticsGatewaySnapshotResult,
  type GatewayHealthSummary,
} from '@/lib/host-api';
import { hostEvents } from '@/lib/host-events';
import { ChannelConfigModal, type ChannelSetup } from '@/components/channels/ChannelConfigModal';
import { isGatewayStopped } from '@/lib/gateway-status';
import { cn } from '@/lib/utils';
import {
  getPrimaryChannels,
  isSupportedChannelType,
  type ChannelType,
} from '@/types/channel';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ChannelLogo } from '@/components/channels/ChannelLogo';
import { ChannelAccountList, type ConfiguredApp, type DeleteTarget } from './ChannelAccountList';

// Lead with QR pairing on first setup, without reordering the management list or dialog.
const appCardTypes: ChannelType[] = [
  'wechat', 'whatsapp', 'feishu', 'dingtalk',
  'wecom', 'qqbot', 'telegram', 'discord',
];

type GatewayDiagnosticSnapshot = DiagnosticsGatewaySnapshotResult;

function isGatewayDiagnosticSnapshot(value: unknown): value is GatewayDiagnosticSnapshot {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const snapshot = value as Record<string, unknown>;
  return (
    typeof snapshot.capturedAt === 'number' &&
    typeof snapshot.platform === 'string' &&
    typeof snapshot.gateway === 'object' &&
    snapshot.gateway !== null &&
    Array.isArray(snapshot.channels) &&
    typeof snapshot.clawxLogTail === 'string' &&
    typeof snapshot.gatewayLogTail === 'string' &&
    typeof snapshot.gatewayErrLogTail === 'string'
  );
}

interface AgentItem {
  id: string;
  name: string;
}

type FetchPageDataOptions = {
  probe?: boolean;
  configOnly?: boolean;
  forceAgentsRefresh?: boolean;
};

function removeDeletedTarget(groups: ChannelGroupItem[], target: DeleteTarget): ChannelGroupItem[] {
  if (target.accountId) {
    return groups
      .map((group) => {
        if (group.channelType !== target.channelType) return group;
        return {
          ...group,
          accounts: group.accounts.filter((account) => account.accountId !== target.accountId),
        };
      })
      .filter((group) => group.accounts.length > 0);
  }

  return groups.filter((group) => group.channelType !== target.channelType);
}

const DEFAULT_GATEWAY_HEALTH: GatewayHealthSummary = {
  state: 'healthy',
  reasons: [],
  consecutiveHeartbeatMisses: 0,
};

function isStaleNotRunningHealthForRunningGateway(gatewayHealth: GatewayHealthSummary, gatewayState: string): boolean {
  return (
    gatewayState === 'running' &&
    gatewayHealth.state === 'degraded' &&
    gatewayHealth.reasons.includes('gateway_not_running')
  );
}

export function Channels({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation('channels');
  const gatewayStatus = useGatewayStore((state) => state.status);
  const lastGatewayStateRef = useRef(gatewayStatus.state);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [channelGroups, setChannelGroups] = useState<ChannelGroupItem[]>([]);
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [gatewayHealth, setGatewayHealth] = useState<GatewayHealthSummary>(DEFAULT_GATEWAY_HEALTH);
  const [diagnosticsSnapshot, setDiagnosticsSnapshot] = useState<GatewayDiagnosticSnapshot | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [setup, setSetup] = useState<ChannelSetup | null>(null);
  const [resetDingTalkWorkspaceAccountId, setResetDingTalkWorkspaceAccountId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const resetOpenerRef = useRef<HTMLButtonElement | null>(null);
  const deleteOpenerRef = useRef<HTMLButtonElement | null>(null);
  const convergenceRefreshTimersRef = useRef<number[]>([]);
  const fetchInFlightRef = useRef(false);
  const queuedFetchOptionsRef = useRef<FetchPageDataOptions | null>(null);
  const agentsFetchInFlightRef = useRef<Promise<void> | null>(null);
  const hasLoadedAgentsRef = useRef(false);

  const displayedChannelTypes = getPrimaryChannels();
  const displayedGatewayHealth = isStaleNotRunningHealthForRunningGateway(gatewayHealth, gatewayStatus.state)
    ? DEFAULT_GATEWAY_HEALTH
    : gatewayHealth;
  const visibleChannelGroups = useMemo(
    () => channelGroups.filter(
      (group): group is ConfiguredApp => (
        isSupportedChannelType(group.channelType)
      ),
    ),
    [channelGroups],
  );

  const hasStableValue = visibleChannelGroups.length > 0 || agents.length > 0;
  const isUsingStableValue = hasStableValue && (loading || Boolean(error));

  // Use refs to read current state inside fetchPageData without making it
  // a dependency — keeps the callback reference stable across renders so
  // downstream useEffects don't re-execute every time data changes.
  const channelGroupsRef = useRef(channelGroups);
  channelGroupsRef.current = channelGroups;
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const showConfigModalRef = useRef(Boolean(setup));
  showConfigModalRef.current = Boolean(setup);

  const ensureAgentsLoaded = useCallback(async () => {
    if (hasLoadedAgentsRef.current) return;
    if (agentsFetchInFlightRef.current) {
      await agentsFetchInFlightRef.current;
      return;
    }

    agentsFetchInFlightRef.current = (async () => {
      try {
        const agentsRes = await hostApi.agents.list();
        if (!agentsRes.success) {
          throw new Error(agentsRes.error || 'Failed to load agents');
        }
        setAgents(agentsRes.agents || []);
        hasLoadedAgentsRef.current = true;
      } catch (agentsError) {
        console.warn(`[channels-ui] load agents failed error=${String(agentsError)}`);
      } finally {
        agentsFetchInFlightRef.current = null;
      }
    })();

    await agentsFetchInFlightRef.current;
  }, []);

  const mergeFetchOptions = (
    base: FetchPageDataOptions | null,
    incoming: FetchPageDataOptions | undefined,
  ): FetchPageDataOptions => {
    if (!base) return incoming ?? {};
    if (!incoming) return base;
    return {
      probe: Boolean(base?.probe) || Boolean(incoming?.probe),
      // If either request needs runtime data, do not keep config-only mode.
      configOnly: Boolean(base?.configOnly) && Boolean(incoming?.configOnly),
      forceAgentsRefresh: Boolean(base?.forceAgentsRefresh) || Boolean(incoming?.forceAgentsRefresh),
    };
  };

  const fetchPageData = useCallback(
    async (options?: FetchPageDataOptions) => {
      if (fetchInFlightRef.current) {
        queuedFetchOptionsRef.current = mergeFetchOptions(queuedFetchOptionsRef.current, options);
        return;
      }
      fetchInFlightRef.current = true;
      const startedAt = Date.now();
      const probe = options?.probe === true;
      const configOnly = options?.configOnly === true;
      console.info(`[channels-ui] fetch start mode=${configOnly ? 'config' : 'runtime'} probe=${probe ? '1' : '0'}`);
      // Only show loading spinner on first load (stale-while-revalidate).
      // Keep the configuration modal mounted while its post-save OAuth flow
      // is active, even when this is the first channel and the lists are empty.
      const hasData = channelGroupsRef.current.length > 0
        || agentsRef.current.length > 0
        || showConfigModalRef.current;
      if (!hasData) {
        setLoading(true);
      }
      setError(null);
      if (options?.forceAgentsRefresh) {
        hasLoadedAgentsRef.current = false;
      }
      void ensureAgentsLoaded();
      try {
        const channelsRes = await hostApi.channels.accounts({
          mode: configOnly ? 'config' : 'runtime',
          probe,
        });

        const channelsPayload: ChannelAccountsResult = channelsRes;

        if (!channelsPayload.success) {
          throw new Error(channelsPayload.error || 'Failed to load channels');
        }

        setChannelGroups(channelsPayload.channels || []);
        setGatewayHealth(channelsPayload.gatewayHealth || DEFAULT_GATEWAY_HEALTH);
        setDiagnosticsSnapshot(null);
        setShowDiagnostics(false);
        console.info(
          `[channels-ui] fetch ok mode=${configOnly ? 'config' : 'runtime'} probe=${probe ? '1' : '0'} elapsedMs=${Date.now() - startedAt} view=${(channelsPayload.channels || []).map((item) => `${item.channelType}:${item.status}`).join(',')}`,
        );
      } catch (fetchError) {
        // Preserve previous data on error — don't clear channelGroups/agents.
        setError(String(fetchError));
        console.warn(
          `[channels-ui] fetch fail mode=${configOnly ? 'config' : 'runtime'} probe=${probe ? '1' : '0'} elapsedMs=${Date.now() - startedAt} error=${String(fetchError)}`,
        );
      } finally {
        fetchInFlightRef.current = false;
        setLoading(false);
        const queued = queuedFetchOptionsRef.current;
        if (queued) {
          queuedFetchOptionsRef.current = null;
          void fetchPageData(queued);
        }
      }
      // Stable reference — reads state via refs, no deps needed.
    },
    [ensureAgentsLoaded],
  );

  const clearConvergenceRefreshTimers = useCallback(() => {
    convergenceRefreshTimersRef.current.forEach((timerId) => {
      window.clearTimeout(timerId);
    });
    convergenceRefreshTimersRef.current = [];
  }, []);

  const scheduleConvergenceRefresh = useCallback(() => {
    clearConvergenceRefreshTimers();
    // Channel adapters can take time to reconnect after gateway restart.
    // First few rounds use probe=true to force runtime connectivity checks,
    // then fall back to cached pulls to reduce load.
    [
      { delay: 1200, probe: true },
      { delay: 2600, probe: false },
      { delay: 4500, probe: false },
      { delay: 7000, probe: false },
      { delay: 10500, probe: false },
    ].forEach(({ delay, probe }) => {
      const timerId = window.setTimeout(() => {
        void fetchPageData({ probe });
      }, delay);
      convergenceRefreshTimersRef.current.push(timerId);
    });
  }, [clearConvergenceRefreshTimers, fetchPageData]);

  useEffect(() => {
    void fetchPageData({ configOnly: true });
    void fetchPageData();
  }, [fetchPageData]);

  useEffect(() => {
    return () => {
      clearConvergenceRefreshTimers();
    };
  }, [clearConvergenceRefreshTimers]);

  useEffect(() => {
    // Throttle channel-status events to avoid flooding fetchPageData during AI tasks.
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    let pending = false;

    const unsubscribe = hostEvents.onGatewayChannelStatus(() => {
      if (throttleTimer) {
        pending = true;
        return;
      }
      void fetchPageData();
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        if (pending) {
          pending = false;
          void fetchPageData();
        }
      }, 2000);
    });
    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
      if (throttleTimer) {
        clearTimeout(throttleTimer);
      }
    };
  }, [fetchPageData]);

  useEffect(() => {
    const previousGatewayState = lastGatewayStateRef.current;
    lastGatewayStateRef.current = gatewayStatus.state;

    if (previousGatewayState !== 'running' && gatewayStatus.state === 'running') {
      void fetchPageData();
      scheduleConvergenceRefresh();
    }
  }, [fetchPageData, gatewayStatus.state, scheduleConvergenceRefresh]);

  const configuredGroups = displayedChannelTypes
    .map(type => visibleChannelGroups.find(group => group.channelType === type))
    .filter((group): group is ConfiguredApp => Boolean(group));

  const openAccountSetup = (opener: HTMLButtonElement) => {
    const accountsByApp = Object.fromEntries(configuredGroups.map(group => [
      group.channelType, group.accounts.map(account => account.accountId),
    ]));
    setSetup({ mode: 'app', type: configuredGroups[0].channelType, apps: displayedChannelTypes, accountsByApp, opener });
  };

  const handleRefresh = () => {
    void fetchPageData({ probe: true, forceAgentsRefresh: true });
  };

  const handleResetDingTalkWorkspaceAuth = async () => {
    const accountId = resetDingTalkWorkspaceAccountId;
    if (!accountId) return;
    try {
      const result = await hostApi.channels.dingtalkWorkspaceAuthReset(accountId);
      if (!result.success || result.status !== 'needs_auth') {
        throw new Error(result.errorCode || 'authorization_reset_failed');
      }
      setResetDingTalkWorkspaceAccountId(null);
      toast.success(t('toast.dingtalkWorkspaceAuthReset'));
      await fetchPageData({ configOnly: true });
    } catch {
      toast.error(t('toast.dingtalkWorkspaceAuthResetFailed'));
    }
  };

  const fetchDiagnosticsSnapshot = useCallback(async (): Promise<GatewayDiagnosticSnapshot> => {
    const response = await hostApi.diagnostics.gatewaySnapshot();
    if (response && typeof response === 'object') {
      const payload = response as Record<string, unknown>;
      if (payload.success === false || typeof payload.error === 'string') {
        throw new Error(
          typeof payload.error === 'string' ? payload.error : 'Failed to fetch gateway diagnostics snapshot',
        );
      }
    }
    if (!isGatewayDiagnosticSnapshot(response)) {
      throw new Error('Invalid gateway diagnostics snapshot response');
    }
    const snapshot = response;
    setDiagnosticsSnapshot(snapshot);
    return snapshot;
  }, []);

  const handleRestartGateway = async () => {
    try {
      const result = await hostApi.gateway.restart();
      if (result?.success !== true) {
        throw new Error('Failed to restart gateway');
      }
      setDiagnosticsSnapshot(null);
      setShowDiagnostics(false);
      toast.success(t('health.restartTriggered'));
      void fetchPageData({ probe: true });
    } catch (restartError) {
      toast.error(t('health.restartFailed', { error: String(restartError) }));
    }
  };

  const handleCopyDiagnostics = async () => {
    setDiagnosticsLoading(true);
    try {
      const snapshot = await fetchDiagnosticsSnapshot();
      await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
      toast.success(t('health.diagnosticsCopied'));
    } catch (copyError) {
      toast.error(t('health.diagnosticsCopyFailed', { error: String(copyError) }));
    } finally {
      setDiagnosticsLoading(false);
    }
  };

  const handleToggleDiagnostics = async () => {
    if (showDiagnostics) {
      setShowDiagnostics(false);
      return;
    }
    setDiagnosticsLoading(true);
    try {
      await fetchDiagnosticsSnapshot();
    } catch (diagnosticsError) {
      toast.error(t('health.diagnosticsCopyFailed', { error: String(diagnosticsError) }));
      setDiagnosticsLoading(false);
      return;
    } finally {
      setDiagnosticsLoading(false);
    }
    setShowDiagnostics(true);
  };

  const healthReasonLabel = useMemo(() => {
    const primaryReason = displayedGatewayHealth.reasons[0];
    if (!primaryReason) return '';
    return t(`health.reasons.${primaryReason}`);
  }, [displayedGatewayHealth.reasons, t]);

  const recoveryExplanation = useMemo(() => {
    const recoveryState = displayedGatewayHealth.recovery?.state;
    return recoveryState && recoveryState !== 'healthy'
      ? t(`health.recovery.${recoveryState}`)
      : '';
  }, [displayedGatewayHealth.recovery?.state, t]);

  const diagnosticsText = useMemo(
    () => (diagnosticsSnapshot ? JSON.stringify(diagnosticsSnapshot, null, 2) : ''),
    [diagnosticsSnapshot],
  );

  const handleBindAgent = async (channelType: string, accountId: string, agentId: string) => {
    try {
      if (!agentId) {
        await hostApi.channels.deleteBinding({ channelType, accountId });
      } else {
        await hostApi.channels.saveBinding({ channelType, accountId, agentId });
      }
      await fetchPageData();
      toast.success(t('toast.bindingUpdated'));
    } catch (bindError) {
      toast.error(t('toast.configFailed', { error: String(bindError) }));
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;

    // Close the dialog and update the list before waiting for OpenClaw's
    // coordinated config delivery. Main still owns the durable mutation; on
    // failure, reload the file-backed view to restore the actual state.
    setDeleteTarget(null);
    setChannelGroups((prev) => removeDeletedTarget(prev, target));

    try {
      await hostApi.channels.deleteConfig(target.channelType, target.accountId);
      toast.success(target.accountId ? t('toast.accountDeleted') : t('toast.channelDeleted'));
      window.setTimeout(() => {
        void fetchPageData();
      }, 1200);
    } catch (deleteError) {
      toast.error(t('toast.configFailed', { error: String(deleteError) }));
      void fetchPageData({ configOnly: true });
    }
  };

  if (loading && !hasStableValue) {
    return (
      <div className={embedded ? "flex h-full min-h-0 flex-col items-center justify-center" : "flex flex-col -m-6 dark:bg-background h-[calc(100%+3rem)] items-center justify-center"}>
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return (
    <div
      data-testid="channels-page"
      className={embedded ? "flex h-full min-h-0 flex-col overflow-hidden" : "flex flex-col -m-6 dark:bg-background h-[calc(100%+3rem)] overflow-hidden"}
    >
      <div className="w-full max-w-6xl mx-auto flex flex-col h-full p-6 md:p-8">
        <ManagementPageHeader
          title={t('title')}
          description={t('subtitle')}
          illustration={channelsHeaderIllustration}
          actions={(
            <>
              <Button variant="outline" size="sm" onClick={handleRefresh} disabled={gatewayStatus.state !== 'running'}>
                <RefreshCw className={cn('mr-2 h-4 w-4', isUsingStableValue && 'animate-spin')} />
                {t('refresh')}
              </Button>
              {configuredGroups.length > 0 && (
                <Button size="sm" onClick={event => openAccountSetup(event.currentTarget)}>
                  <Plus className="mr-2 h-4 w-4" />
                  {t('account.add')}
                </Button>
              )}
            </>
          )}
        />

        <div className="clawx-scroll-fade -mr-2 min-h-0 flex-1 overflow-y-auto pr-2">
          {isGatewayStopped(gatewayStatus) && (
            <div className="mb-8 p-4 rounded-xl border border-yellow-500/50 bg-yellow-500/10 flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-yellow-600 dark:text-yellow-400" />
              <span className="text-yellow-700 dark:text-yellow-400 text-sm font-medium">{t('gatewayWarning')}</span>
            </div>
          )}

          {gatewayStatus.state === 'running' && displayedGatewayHealth.state !== 'healthy' && (
            <div
              data-testid="channels-health-banner"
              className={cn(
                'mb-8 rounded-xl border p-4',
                displayedGatewayHealth.state === 'unresponsive'
                  ? 'border-destructive/50 bg-destructive/10'
                  : 'border-yellow-500/50 bg-yellow-500/10',
              )}
            >
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="flex items-start gap-3">
                  <AlertCircle
                    className={cn(
                      'mt-0.5 h-5 w-5 shrink-0',
                      displayedGatewayHealth.state === 'unresponsive'
                        ? 'text-destructive'
                        : 'text-yellow-600 dark:text-yellow-400',
                    )}
                  />
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {t(`health.state.${displayedGatewayHealth.state}`)}
                    </p>
                    {healthReasonLabel && <p className="mt-1 text-sm text-foreground/75">{healthReasonLabel}</p>}
                    {recoveryExplanation && (
                      <p data-testid="channels-recovery-status" className="mt-1 text-sm text-foreground/75">
                        {recoveryExplanation}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    data-testid="channels-restart-gateway"
                    size="sm"
                    variant="outline"
                    className="h-8 text-sm"
                    onClick={() => {
                      void handleRestartGateway();
                    }}
                  >
                    <RotateCcw className="mr-2 h-3.5 w-3.5" />
                    {t('health.restartGateway')}
                  </Button>
                  <Button
                    data-testid="channels-copy-diagnostics"
                    size="sm"
                    variant="outline"
                    className="h-8 text-sm"
                    disabled={diagnosticsLoading}
                    onClick={() => {
                      void handleCopyDiagnostics();
                    }}
                  >
                    <Copy className="mr-2 h-3.5 w-3.5" />
                    {t('health.copyDiagnostics')}
                  </Button>
                  <Button
                    data-testid="channels-toggle-diagnostics"
                    size="sm"
                    variant="outline"
                    className="h-8 text-sm"
                    disabled={diagnosticsLoading}
                    onClick={() => {
                      void handleToggleDiagnostics();
                    }}
                  >
                    {showDiagnostics ? (
                      <ChevronUp className="mr-2 h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="mr-2 h-3.5 w-3.5" />
                    )}
                    {showDiagnostics ? t('health.hideDiagnostics') : t('health.viewDiagnostics')}
                  </Button>
                </div>
              </div>

              {showDiagnostics && diagnosticsText && (
                <div className="mt-4 rounded-xl border border-black/10 dark:border-white/10 bg-background/80 p-3">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">{t('health.diagnosticsTitle')}</p>
                  <pre
                    data-testid="channels-diagnostics"
                    className="max-h-[320px] overflow-auto whitespace-pre-wrap break-all text-meta text-foreground/85"
                  >
                    {diagnosticsText}
                  </pre>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="mb-8 p-4 rounded-xl border border-destructive/50 bg-destructive/10 flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-destructive" />
              <span className="text-destructive text-sm font-medium">{error}</span>
            </div>
          )}

          {configuredGroups.length > 0 ? (
            <ChannelAccountList
              groups={configuredGroups}
              agents={agents}
              onSetup={setSetup}
              onBind={handleBindAgent}
              onDelete={(target, opener) => {
                deleteOpenerRef.current = opener;
                setDeleteTarget(target);
              }}
              onResetWorkspace={(id, opener) => {
                resetOpenerRef.current = opener;
                setResetDingTalkWorkspaceAccountId(id);
              }}
            />
          ) : (
            <section aria-labelledby="channel-apps-heading" className="[container-type:inline-size]">
              <p id="channel-apps-heading" className="mb-3 text-base text-muted-foreground">
                {t(error ? 'availableChannels' : 'emptyChannels')}
              </p>
              <div className="grid grid-cols-1 gap-3 [@container(min-width:27rem)]:grid-cols-2 [@container(min-width:50rem)]:grid-cols-4">
                {appCardTypes.map(type => (
                  <Button
                    key={type}
                    variant="outline"
                    className="group h-auto min-w-0 flex-col items-start justify-start whitespace-normal rounded-xl border-border bg-surface-modal p-4 text-left [overflow-wrap:anywhere] hover:border-primary/50 hover:bg-primary/5 focus-visible:ring-inset focus-visible:ring-offset-0 dark:hover:bg-primary/10"
                    onClick={event => setSetup({ mode: 'app', type, apps: displayedChannelTypes, opener: event.currentTarget })}
                  >
                    <span className="mb-4 flex w-full items-start justify-between">
                      <ChannelLogo type={type} variant="brand" className="h-8 w-8" />
                      <Plus aria-hidden="true" className="mt-0.5 h-5 w-5 text-muted-foreground group-hover:text-primary group-focus-visible:text-primary" />
                    </span>
                    <span className="text-base font-medium">{t(`meta.${type}.name`)}</span>
                  </Button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {setup && (
        <ChannelConfigModal
          setup={setup}
          onClose={() => setSetup(null)}
          onChannelSaved={async () => {
            // The host may still be restarting Gateway for plugin activation.
            // Read the committed file-backed view immediately and let the
            // existing convergence loop refresh runtime status asynchronously.
            // The modal owns closing so post-save flows (such as optional
            // DingTalk workspace OAuth) can continue after this refresh.
            await fetchPageData({ configOnly: true });
            scheduleConvergenceRefresh();
          }}
        />
      )}

      <ConfirmDialog
        open={resetDingTalkWorkspaceAccountId !== null}
        title={t('account.resetWorkspaceAuth')}
        message={t('account.resetWorkspaceAuthConfirm')}
        confirmLabel={t('account.resetWorkspaceAuthConfirmAction')}
        cancelLabel={t('common:actions.cancel')}
        variant="destructive"
        returnFocusTo={resetOpenerRef.current}
        onConfirm={() => {
          void handleResetDingTalkWorkspaceAuth();
        }}
        onCancel={() => setResetDingTalkWorkspaceAccountId(null)}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title={t(deleteTarget?.accountId ? 'account.delete' : 'account.deleteChannel')}
        message={deleteTarget?.accountId
          ? t('account.deleteConfirm', {
              app: t(`meta.${deleteTarget.channelType}.name`),
              account: deleteTarget.name ? `${deleteTarget.name} (${deleteTarget.accountId})` : deleteTarget.accountId,
            })
          : t('deleteConfirm', { app: deleteTarget && t(`meta.${deleteTarget.channelType}.name`) })}
        confirmLabel={t('common:actions.delete')}
        cancelLabel={t('common:actions.cancel')}
        variant="destructive"
        returnFocusTo={deleteOpenerRef.current}
        onConfirm={() => {
          void handleDelete();
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

export default Channels;
