import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Loader2,
  BookOpen,
  QrCode,
  RefreshCw,
  ExternalLink,
  Eye,
  EyeOff,
  Check,
  AlertCircle,
  CheckCircle,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog } from '@/components/ui/dialog';
import { ConfigDialogContent } from '@/components/ui/config-dialog-content';
import { SplitPanelLayout, SplitPanelHeading, SplitPanelOption } from '@/components/ui/split-panel-layout';
import { ChannelLogo } from './ChannelLogo';

import { hostApi, type DingTalkWorkspaceAuthResult } from '@/lib/host-api';
import { hostEvents } from '@/lib/host-events';
import { cn } from '@/lib/utils';
import type { ChannelErrorEvent, ChannelQrEvent } from '@shared/host-events/contract';
import {
  CHANNEL_META,
  type ChannelType,
  type ChannelConfigField,
} from '@/types/channel';
import {
  isCanonicalOpenClawAccountId,
  usesPluginManagedQrAccounts,
} from '@/lib/channel-alias';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

export type ChannelSetup = { opener: HTMLButtonElement } & (
  | { mode: 'app'; type: ChannelType; apps: ChannelType[]; accountsByApp?: Partial<Record<ChannelType, string[]>> }
  | { mode: 'add'; type: ChannelType; existingAccountIds: string[] }
  | { mode: 'edit'; type: ChannelType; accountId: string }
  | { mode: 'authorize'; type: 'dingtalk'; accountId: string }
);

interface ChannelConfigModalProps {
  setup: ChannelSetup;
  onClose: () => void;
  onChannelSaved?: (channelType: ChannelType) => void | Promise<void>;
}

const inputClasses = 'h-9 rounded-lg bg-surface-modal font-sans text-sm shadow-none';
const labelClasses = 'text-sm font-medium';

function existingIds(setup: ChannelSetup, type: ChannelType) {
  if (setup.mode === 'add') return setup.existingAccountIds;
  if (setup.mode === 'app') return setup.accountsByApp?.[type];
}

function initialAccountId(setup: ChannelSetup, type: ChannelType) {
  const ids = existingIds(setup, type);
  if (!ids || usesPluginManagedQrAccounts(type)) return '';
  let id: string;
  do {
    id = `${type}-${crypto.randomUUID().slice(0, 8)}`;
  } while (ids.includes(id));
  return id;
}

export function ChannelConfigModal({
  setup,
  onClose: onDismiss,
  onChannelSaved,
}: ChannelConfigModalProps) {
  const { t, i18n } = useTranslation('channels');
  const [open, setOpen] = useState(true);
  const onClose = useCallback(() => setOpen(false), []);
  const [selectedType, setSelectedType] = useState(setup.type);
  const accountId = setup.mode === 'edit' || setup.mode === 'authorize' ? setup.accountId : undefined;
  const existingAccountIds = existingIds(setup, selectedType);
  const drafts = useRef(new Map<ChannelType, { values: Record<string, string>; id: string }>());
  const [configValues, setConfigValues] = useState<Record<string, string>>({});
  const [accountIdInput, setAccountIdInput] = useState(() => initialAccountId(setup, setup.type));
  const [accountIdError, setAccountIdError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const meta = CHANNEL_META[selectedType];
  const appName = t(`meta.${selectedType}.name`);
  const isExistingConfig = setup.mode === 'edit';
  const shouldLoadConfig = isExistingConfig && meta.connectionType !== 'qr';
  const [loadingConfig, setLoadingConfig] = useState(shouldLoadConfig);
  const [dingtalkWorkspaceAuth, setDingtalkWorkspaceAuth] = useState<DingTalkWorkspaceAuthResult | null>(
    setup.mode === 'authorize' ? { success: true, status: 'needs_auth' } : null,
  );
  const dingtalkWorkspaceAuthActiveRef = useRef(false);
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    errors: string[];
    warnings: string[];
  } | null>(null);

  const shouldUseCredentialValidation = meta.supportsCredentialValidation === true;
  const isFeishu = selectedType === 'feishu';
  const isQr = meta.connectionType === 'qr';

  // Main returns stable error codes next to its English fallback text so the
  // modal can show localized messages (e.g. Feishu App Secret pasted as App ID).
  const localizeValidationErrors = useCallback((response: {
    errors?: string[];
    errorCodes?: Array<{ code: string; params?: Record<string, string> }>;
  }): string[] => {
    const fallback = response.errors ?? [];
    if (!response.errorCodes?.length) return fallback;
    return response.errorCodes.map(({ code, params }, index) => {
      const key = `dialog.validationErrors.${code}`;
      const localized = t(key, { ...params, defaultValue: '' });
      return localized || fallback[index] || fallback[0] || code;
    });
  }, [t]);
  const showAccountIdEditor = existingAccountIds !== undefined && !usesPluginManagedQrAccounts(selectedType);
  const resolvedAccountId = showAccountIdEditor ? accountIdInput.trim() : accountId;

  useEffect(() => {
    if (!shouldLoadConfig) return;
    let cancelled = false;
    void hostApi.channels.formValues(selectedType, accountId)
      .then(result => {
        if (!cancelled && result.success && result.values) setConfigValues(result.values);
      })
      .catch(() => {
        if (!cancelled) setConfigValues({});
      })
      .finally(() => {
        if (!cancelled) setLoadingConfig(false);
      });
    return () => { cancelled = true; };
  }, [accountId, selectedType, shouldLoadConfig]);

  function selectApp(type: ChannelType) {
    if (type === selectedType) return;
    drafts.current.set(selectedType, { values: configValues, id: accountIdInput });
    const draft = drafts.current.get(type);
    setConfigValues(draft?.values ?? {});
    setAccountIdInput(draft?.id ?? initialAccountId(setup, type));
    setAccountIdError(null);
    setSelectedType(type);
    setShowSecrets({});
    setTouched({});
    setValidationResult(null);
    setQrCode(null);
  }

  const finishSave = useCallback(async (channelType: ChannelType) => {
    await onChannelSaved?.(channelType);
  }, [onChannelSaved]);

  const finishSaveRef = useRef(finishSave);
  const onCloseRef = useRef(onClose);
  const translateRef = useRef(t);

  useEffect(() => {
    finishSaveRef.current = finishSave;
  }, [finishSave]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  const completeDingtalkWorkspaceAuth = useCallback(async () => {
    dingtalkWorkspaceAuthActiveRef.current = false;
    toast.success(translateRef.current('dialog.dingtalkWorkspaceAuthSuccess'));
    // Refresh the configured channel view so the authorization reminder and
    // its action disappear as soon as DWS reports success.
    await finishSaveRef.current('dingtalk');
    onCloseRef.current();
  }, []);

  useEffect(() => () => {
    if (dingtalkWorkspaceAuthActiveRef.current) {
      void hostApi.channels.dingtalkWorkspaceAuthCancel(resolvedAccountId);
    }
  }, [resolvedAccountId]);

  useEffect(() => {
    if (dingtalkWorkspaceAuth?.status !== 'pending' && dingtalkWorkspaceAuth?.status !== 'starting') return;
    let stopped = false;
    const poll = async () => {
      try {
        const result = await hostApi.channels.dingtalkWorkspaceAuthStatus(resolvedAccountId);
        if (stopped) return;
        setDingtalkWorkspaceAuth(result);
        if (result.status === 'authorized') {
          await completeDingtalkWorkspaceAuth();
        }
      } catch {
        // The active CLI process remains authoritative; retry on the next tick.
      }
    };
    const timer = window.setInterval(() => void poll(), 2_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [completeDingtalkWorkspaceAuth, dingtalkWorkspaceAuth?.status, resolvedAccountId]);

  const startDingtalkWorkspaceAuth = useCallback(async () => {
    setDingtalkWorkspaceAuth({ success: true, status: 'starting' });
    dingtalkWorkspaceAuthActiveRef.current = true;
    try {
      const result = await hostApi.channels.dingtalkWorkspaceAuthStart(resolvedAccountId);
      setDingtalkWorkspaceAuth(result);
      if (result.status === 'authorized') {
        await completeDingtalkWorkspaceAuth();
        return;
      }
      // Device flow does not open a browser itself. Desktop loopback OAuth
      // does, so only auto-open here when DWS returned a device user code.
      if (result.status === 'pending' && result.verificationUriComplete && result.userCode) {
        void hostApi.shell.openExternal(result.verificationUriComplete).catch(() => {});
      }
    } catch {
      setDingtalkWorkspaceAuth({ success: false, status: 'error', errorCode: 'authorization_failed' });
    }
  }, [completeDingtalkWorkspaceAuth, resolvedAccountId]);

  const skipDingtalkWorkspaceAuth = useCallback(() => {
    dingtalkWorkspaceAuthActiveRef.current = false;
    void hostApi.channels.dingtalkWorkspaceAuthCancel(resolvedAccountId);
    onClose();
  }, [onClose, resolvedAccountId]);

  function normalizeQrImageSource(data: { qr?: string; raw?: string }): string | null {
    const qr = typeof data.qr === 'string' ? data.qr.trim() : '';
    if (qr) {
      if (qr.startsWith('data:image') || qr.startsWith('http://') || qr.startsWith('https://')) {
        return qr;
      }
      return `data:image/png;base64,${qr}`;
    }

    const raw = typeof data.raw === 'string' ? data.raw.trim() : '';
    if (!raw) return null;
    if (raw.startsWith('data:image') || raw.startsWith('http://') || raw.startsWith('https://')) {
      return raw;
    }
    return null;
  }

  useEffect(() => {
    if (!open || meta.connectionType !== 'qr') return;
    const channelType = selectedType;

    const onQr = (data: ChannelQrEvent) => {
      const nextQr = normalizeQrImageSource(data);
      if (!nextQr) return;
      setQrCode(nextQr);
      setConnecting(false);
    };

    const onSuccess = async () => {
      setConnecting(true);
      toast.success(translateRef.current('toast.qrConnected', { name: translateRef.current(`meta.${channelType}.name`) }));
      try {
        if (channelType === 'whatsapp') {
          const saveResult = await hostApi.channels.saveConfig({
            channelType: 'whatsapp',
            config: { enabled: true },
            accountId: resolvedAccountId,
          });
          if (!saveResult?.success) {
            throw new Error(saveResult?.error || 'Failed to save WhatsApp config');
          }
        }

        try {
          await finishSaveRef.current(channelType);
        } catch (postSaveError) {
          toast.warning(translateRef.current('toast.savedButRefreshFailed'));
          console.warn('Channel saved but post-save refresh failed:', postSaveError);
        }
        onCloseRef.current();
      } catch (error) {
        toast.error(translateRef.current('toast.configFailed', { error: String(error) }));
        setConnecting(false);
      }
    };

    const onError = (payload: ChannelErrorEvent) => {
      const err = typeof payload === 'string'
        ? payload
        : String(payload.message || payload);
      toast.error(translateRef.current('toast.qrFailed', { name: translateRef.current(`meta.${channelType}.name`), error: err }));
      setQrCode(null);
      setConnecting(false);
    };

    const removeQrListener = hostEvents.onChannelQr(channelType, onQr);
    const removeSuccessListener = hostEvents.onChannelSuccess(channelType, onSuccess);
    const removeErrorListener = hostEvents.onChannelError(channelType, onError);

    return () => {
      removeQrListener();
      removeSuccessListener();
      removeErrorListener();
      hostApi.channels.cancelLogin(channelType, resolvedAccountId ? { accountId: resolvedAccountId } : undefined)
        .catch(() => { });
    };
  }, [meta.connectionType, open, resolvedAccountId, selectedType]);

  const handleValidate = async () => {
    if (!shouldUseCredentialValidation) return;

    setValidationResult(null);
    setValidating(true);
    try {
      const result = await hostApi.channels.validateCredentials(selectedType, configValues, resolvedAccountId);

      const warnings = result.warnings || [];
      if (result.valid && result.details) {
        const details = result.details;
        if (details.botUsername) warnings.push(`Bot: @${details.botUsername}`);
        if (details.guildName) warnings.push(`Server: ${details.guildName}`);
        if (details.channelName) warnings.push(`Channel: #${details.channelName}`);
      }

      setValidationResult({
        valid: result.valid || false,
        errors: localizeValidationErrors(result),
        warnings,
      });
    } catch (error) {
      setValidationResult({
        valid: false,
        errors: [String(error)],
        warnings: [],
      });
    } finally {
      setValidating(false);
    }
  };

  const handleConnect = async () => {
    setConnecting(true);
    setValidationResult(null);

    try {
      if (showAccountIdEditor) {
        const nextAccountId = accountIdInput.trim();
        if (!nextAccountId) {
          const message = t('account.invalidId');
          setAccountIdError(message);
          toast.error(message);
          setConnecting(false);
          return;
        }
        if (!isCanonicalOpenClawAccountId(nextAccountId)) {
          const message = t('account.invalidCanonicalId');
          setAccountIdError(message);
          toast.error(message);
          setConnecting(false);
          return;
        }
        const duplicateExists = existingAccountIds.includes(nextAccountId);
        if (duplicateExists) {
          const message = t('account.accountIdExists', { accountId: nextAccountId });
          setAccountIdError(message);
          toast.error(message);
          setConnecting(false);
          return;
        }
        setAccountIdError(null);
      }

      if (meta.connectionType === 'qr') {
        await hostApi.channels.startLogin(selectedType, resolvedAccountId ? { accountId: resolvedAccountId } : undefined);
        return;
      }

      let discoveredDomain: string | undefined;
      if (shouldUseCredentialValidation) {
        const validationResponse = await hostApi.channels.validateCredentials(
          selectedType,
          configValues,
          resolvedAccountId,
        );

        if (!validationResponse.valid) {
          const errors = localizeValidationErrors(validationResponse);
          setValidationResult({
            valid: false,
            errors: errors.length > 0 ? errors : [t('dialog.validationFailed')],
            warnings: validationResponse.warnings || [],
          });
          setConnecting(false);
          return;
        }

        const warnings = validationResponse.warnings || [];
        if (validationResponse.details) {
          const details = validationResponse.details;
          if (details.botUsername) warnings.push(`Bot: @${details.botUsername}`);
          if (details.guildName) warnings.push(`Server: ${details.guildName}`);
          if (details.channelName) warnings.push(`Channel: #${details.channelName}`);
          if (typeof details.domain === 'string' && details.domain.trim()) {
            discoveredDomain = details.domain.trim();
          }
        }

        setValidationResult({
          valid: true,
          errors: [],
          warnings,
        });
      }

      const config: Record<string, unknown> = { ...configValues };
      if (discoveredDomain) {
        config.domain = discoveredDomain;
      }
      const saveResult = await hostApi.channels.saveConfig({ channelType: selectedType, config, accountId: resolvedAccountId });
      if (!saveResult?.success) {
        throw new Error(saveResult?.error || 'Failed to save channel config');
      }
      if (typeof saveResult.warning === 'string' && saveResult.warning) {
        const warningKey = `health.reasons.${saveResult.warning}`;
        toast.warning(i18n.exists(warningKey, { ns: 'channels' }) ? t(warningKey) : saveResult.warning);
      }

      try {
        await finishSave(selectedType);
      } catch (postSaveError) {
        toast.warning(t('toast.savedButRefreshFailed'));
        console.warn('Channel saved but post-save refresh failed:', postSaveError);
      }

      toast.success(t('toast.channelSaved', { name: appName }));
      toast.success(t('toast.channelConnecting', { name: appName }));

      if (selectedType === 'dingtalk') {
        try {
          const authStatus = await hostApi.channels.dingtalkWorkspaceAuthStatus(resolvedAccountId);
          if (authStatus.status === 'needs_auth') {
            setConnecting(false);
            setDingtalkWorkspaceAuth(authStatus);
            await startDingtalkWorkspaceAuth();
            return;
          }
        } catch {
          // Workspace OAuth is optional and must never turn a successful chat
          // configuration save into a failure.
        }
      }
      onClose();
    } catch (error) {
      toast.error(t('toast.configFailed', { error: String(error) }));
      setConnecting(false);
    }
  };

  const isFormValid = () => {
    return meta.configFields
      .filter((field) => field.required)
      .every((field) => configValues[field.key]?.trim());
  };

  const updateConfigValue = (key: string, value: string) => {
    setConfigValues((prev) => ({ ...prev, [key]: value }));
    setValidationResult(null);
  };

  const toggleSecretVisibility = (key: string) => {
    setShowSecrets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const workspaceAuth = selectedType === 'dingtalk' ? dingtalkWorkspaceAuth : null;
  const split = setup.mode === 'app' && !workspaceAuth;
  const busy = connecting || validating;
  const incomplete = !isFormValid() || (showAccountIdEditor && !accountIdInput.trim());
  const title = workspaceAuth ? t('dialog.dingtalkWorkspaceAuthTitle')
    : split ? t(setup.accountsByApp ? 'account.add' : 'dialog.addTitle')
    : t(isExistingConfig ? (isQr ? 'dialog.rescanTitle' : 'dialog.updateTitle') : 'dialog.configureTitle',
      { name: appName });

  const docsUrl = t(meta.docsUrl);
  const guide = !workspaceAuth && docsUrl && (
    <Button asChild variant="outline" size="sm" className={cn('gap-2', !split && 'mr-auto')}>
      <a href={docsUrl} target="_blank" rel="noopener noreferrer"
        aria-label={t('dialog.appGuide', { name: appName })}
        onClick={event => {
          event.preventDefault();
          void hostApi.shell.openExternal(docsUrl);
        }}>
        <BookOpen aria-hidden className="size-4" />
        {t('dialog.viewDocs')}
      </a>
    </Button>
  );

  const qrLabel = selectedType === 'wechat' ? t('dialog.wechatScanHint') : t('dialog.scanQR', { name: appName });
  const scanHint = selectedType === 'whatsapp' ? t('dialog.whatsappScanHint') : qrLabel;
  const content = workspaceAuth ? (
    <div className="space-y-4" data-testid="dingtalk-workspace-auth">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
        {workspaceAuth.status === 'authorized' ? (
          <CheckCircle className="h-7 w-7" />
        ) : workspaceAuth.status === 'error' ? (
          <AlertCircle className="h-7 w-7 text-destructive" />
        ) : (
          <ShieldCheck className="h-7 w-7" />
        )}
      </div>

      {workspaceAuth.status === 'starting' && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-black/10 dark:border-white/10 p-5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('dialog.dingtalkWorkspaceAuthStarting')}
        </div>
      )}

      {workspaceAuth.status === 'pending' && (
        <div className="rounded-2xl border border-black/10 dark:border-white/10 p-5 text-center space-y-4 bg-surface-input">
          {workspaceAuth.userCode && (
            <>
              <p className="text-sm text-muted-foreground">{t('dialog.dingtalkWorkspaceAuthCodeHint')}</p>
              <p className="font-mono text-3xl tracking-widest text-foreground" data-testid="dingtalk-workspace-code">
                {workspaceAuth.userCode}
              </p>
            </>
          )}
          {workspaceAuth.verificationUriComplete && (
            <Button
              size="sm"
              onClick={() => void hostApi.shell.openExternal(workspaceAuth.verificationUriComplete!)}
            >
              <ExternalLink className="h-4 w-4 mr-2" />
              {t('dialog.dingtalkWorkspaceAuthOpen')}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{t('dialog.dingtalkWorkspaceAuthWaiting')}</p>
        </div>
      )}

      {(workspaceAuth.status === 'error' || workspaceAuth.status === 'unavailable') && (
        <div className="rounded-2xl border border-destructive/20 bg-destructive/10 p-4 text-sm text-destructive">
          {t(`dialog.dingtalkWorkspaceAuthErrors.${
            workspaceAuth.status === 'unavailable'
              ? 'unavailable'
              : workspaceAuth.errorCode || 'authorization_failed'
          }`)}
        </div>
      )}
    </div>
  ) : loadingConfig ? (
    <div className="flex items-center justify-center py-10 rounded-2xl bg-transparent border border-black/10 dark:border-white/10">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      <span className="ml-2 text-sm text-muted-foreground">{t('dialog.loadingConfig')}</span>
    </div>
  ) : (
    <div className={isQr ? 'flex flex-1 flex-col gap-4' : 'space-y-4'}>
      {meta.prerequisites && !isExistingConfig && (
        <section aria-labelledby="channel-prerequisites" className="space-y-2">
          <h4 id="channel-prerequisites" className={labelClasses}>{t('dialog.prerequisites')}</h4>
          <p className="text-sm text-muted-foreground">{t(meta.prerequisites)}</p>
        </section>
      )}
      {!qrCode && showAccountIdEditor && (
        <div className="space-y-2">
          <Label htmlFor="account-id" className={labelClasses}>{t('account.customIdLabel')}</Label>
          <Input
            id="account-id"
            aria-describedby="account-id-hint"
            aria-invalid={!!accountIdError}
            value={accountIdInput}
            onChange={(event) => {
              setAccountIdInput(event.target.value);
              if (accountIdError) {
                setAccountIdError(null);
              }
            }}
            placeholder={t('account.customIdPlaceholder')}
            className={cn(inputClasses, accountIdError && 'border-destructive/50 focus-visible:ring-destructive/30')}
          />
          <p id="account-id-hint" className={cn('text-sm', accountIdError ? 'text-destructive' : 'text-muted-foreground')}>
            {accountIdError || t('account.customIdHint')}
          </p>
        </div>
      )}

      {isQr && (
        <div className={cn(
          'flex flex-1 flex-col items-center justify-center gap-4 py-4 text-center',
          // Balance the app heading above the short prompt without crowding a generated code.
          split && !qrCode && 'pb-16',
        )}>
          <p className="text-sm text-muted-foreground">{qrCode || !meta.setupHint ? scanHint : t(meta.setupHint)}</p>
          {qrCode && (
            <div className="mx-auto w-fit max-w-full rounded-lg border border-border p-3">
              {qrCode.startsWith('data:image') || qrCode.startsWith('http://') || qrCode.startsWith('https://') ? (
                <img src={qrCode} alt={qrLabel} className="aspect-square w-56 max-w-full object-contain rounded-2xl" />
              ) : (
                <div className="flex aspect-square w-56 max-w-full items-center justify-center">
                  <QrCode className="h-32 w-32 text-muted-foreground" />
                </div>
              )}
            </div>
          )}
          <Button
            size="sm"
            variant={qrCode ? 'outline' : 'default'}
            className="gap-2"
            disabled={busy || incomplete}
            onClick={() => {
              setQrCode(null);
              void handleConnect();
            }}
          >
            {qrCode ? (
              <><RefreshCw aria-hidden className="size-4" />{t('dialog.refreshCode')}</>
            ) : connecting ? (
              <><Loader2 aria-hidden className="size-4 animate-spin" />{t('dialog.generatingQR')}</>
            ) : (
              <><QrCode aria-hidden className="size-4" />{t('dialog.generateQRCode')}</>
            )}
          </Button>
        </div>
      )}

      {meta.configFields.length > 0 && <div className="space-y-4">
        {meta.configFields.map((field) => (
          <ConfigField
            key={field.key}
            field={field}
            value={configValues[field.key] || ''}
            onChange={(value) => updateConfigValue(field.key, value)}
            showSecret={showSecrets[field.key] || false}
            onToggleSecret={() => toggleSecretVisibility(field.key)}
            onBlur={() => setTouched(prev => ({ ...prev, [field.key]: true }))}
            error={isFeishu && touched[field.key] && field.required && !configValues[field.key]?.trim()
              ? t(field.key === 'appId' ? 'dialog.validationErrors.feishuAppIdRequired' : 'dialog.validationErrors.feishuAppSecretRequired')
              : undefined}
          />
        ))}
      </div>}

      {shouldUseCredentialValidation && validationResult && (
        <div
          className={cn(
            'p-4 rounded-2xl text-sm border',
            validationResult.valid
              ? 'bg-green-500/10 text-green-700 dark:text-green-400 border-green-500/20'
              : 'bg-destructive/10 text-destructive border-destructive/20'
          )}
        >
          <div className="flex items-start gap-2">
            {validationResult.valid ? (
              <CheckCircle className="h-4 w-4 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            )}
            <div className="min-w-0">
              <h4 className="font-medium mb-1">
                {validationResult.valid ? t('dialog.credentialsVerified') : t('dialog.validationFailed')}
              </h4>
              {validationResult.errors.length > 0 && (
                <ul className="list-disc list-inside space-y-0.5">
                  {validationResult.errors.map((err, index) => (
                    <li key={index}>{err}</li>
                  ))}
                </ul>
              )}
              {validationResult.valid && validationResult.warnings.length > 0 && (
                <div className="mt-1 text-green-600 dark:text-green-400 space-y-0.5">
                  {validationResult.warnings.map((info, index) => (
                    <p key={index} className="text-xs">{info}</p>
                  ))}
                </div>
              )}
              {!validationResult.valid && validationResult.warnings.length > 0 && (
                <div className="mt-2 text-yellow-600 dark:text-yellow-500">
                  <p className="font-medium text-xs uppercase mb-1">{t('dialog.warnings')}</p>
                  <ul className="list-disc list-inside space-y-0.5">
                    {validationResult.warnings.map((warn, index) => (
                      <li key={index}>{warn}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const footer = !loadingConfig && !isQr && (
    <>
      {workspaceAuth ? (
        <>
          <Button variant="outline" size="sm" onClick={skipDingtalkWorkspaceAuth}>
            {t('dialog.dingtalkWorkspaceAuthSkip')}
          </Button>
          {workspaceAuth.status === 'needs_auth' && (
            <Button size="sm" data-testid="dingtalk-workspace-auth-start" onClick={() => void startDingtalkWorkspaceAuth()}>
              {t('dialog.dingtalkWorkspaceAuthStart')}
            </Button>
          )}
          {(workspaceAuth.status === 'error' || workspaceAuth.status === 'unavailable') && (
            <Button size="sm" onClick={() => void startDingtalkWorkspaceAuth()}>
              {t('dialog.dingtalkWorkspaceAuthRetry')}
            </Button>
          )}
        </>
      ) : (
        <>
          {shouldUseCredentialValidation && (
            <Button variant="outline" size="sm" onClick={handleValidate} disabled={busy || incomplete}>
              {validating ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('dialog.validating')}
                </>
              ) : (
                <>
                  <ShieldCheck className="mr-2 h-4 w-4" />
                  {t('dialog.validateConfig')}
                </>
              )}
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => void handleConnect()}
            disabled={busy || incomplete}
          >
            {connecting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {shouldUseCredentialValidation ? t('dialog.validatingAndSaving') : t('common:status.saving')}
              </>
            ) : (
              <>
                <Check className="mr-2 h-4 w-4" />
                {isExistingConfig ? t('dialog.updateAndReconnect') : t('dialog.saveAndConnect')}
              </>
            )}
          </Button>
        </>
      )}
    </>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <ConfigDialogContent
        title={title}
        description={workspaceAuth ? t('dialog.dingtalkWorkspaceAuthDescription') : undefined}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
        layout={split ? 'split' : 'standard'}
        footer={!split && guide ? <>{guide}{footer}</> : footer}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (setup.opener.isConnected) setup.opener.focus();
          onDismiss();
        }}
      >
        {split ? (
          <SplitPanelLayout
            label={t('availableChannels')}
            detailTestId="channel-setup-detail"
            detailKey={selectedType}
            navigation={setup.apps.map(type => (
              <SplitPanelOption key={type} selected={selectedType === type} disabled={busy}
                icon={<ChannelLogo type={type} />} onClick={() => selectApp(type)}>
                {t(`meta.${type}.name`)}
              </SplitPanelOption>
            ))}
          >
            <div className="flex min-h-full flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <SplitPanelHeading title={appName} icon={<ChannelLogo type={selectedType} />} />
                {guide}
              </div>
              {content}
            </div>
          </SplitPanelLayout>
        ) : content}
      </ConfigDialogContent>
    </Dialog>
  );
}

interface ConfigFieldProps {
  field: ChannelConfigField;
  value: string;
  onChange: (value: string) => void;
  showSecret: boolean;
  onToggleSecret: () => void;
  onBlur: () => void;
  error?: string;
}

function ConfigField({ field, value, onChange, showSecret, onToggleSecret, onBlur, error }: ConfigFieldProps) {
  const { t } = useTranslation('channels');
  const isPassword = field.type === 'password';

  return (
    <div className="space-y-2">
      <Label htmlFor={field.key} className={labelClasses}>
        {t(field.label)}
        {field.required && <span aria-hidden="true" className="text-destructive ml-1">*</span>}
      </Label>
      <div className="relative">
        <Input
          id={field.key}
          type={isPassword && !showSecret ? 'password' : 'text'}
          placeholder={field.placeholder ? t(field.placeholder) : undefined}
          value={value}
          required={field.required}
          onBlur={onBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${field.key}-error` : field.description ? `${field.key}-hint` : undefined}
          onChange={(event) => onChange(event.target.value)}
          className={cn(inputClasses, isPassword && 'pr-10', error && 'border-destructive/50 focus-visible:border-destructive')}
        />
        {isPassword && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onToggleSecret}
            aria-label={t(showSecret ? 'common:actions.hide' : 'common:actions.show')}
            className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 text-muted-foreground"
          >
            {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </Button>
        )}
      </div>
      {error ? (
        <p id={`${field.key}-error`} className="text-xs text-destructive">{error}</p>
      ) : field.description && (
        <p id={`${field.key}-hint`} className="text-sm text-muted-foreground">{t(field.description)}</p>
      )}
    </div>
  );
}
