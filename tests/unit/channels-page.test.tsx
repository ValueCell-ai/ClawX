import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Channels } from '@/pages/Channels/index';
import enChannels from '@shared/i18n/locales/en/channels.json';
import { CHANNEL_META, SUPPORTED_CHANNEL_TYPES } from '@shared/types/channel';

const hostApiCallMock = vi.fn();
const subscribeHostEventMock = vi.fn();
const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();
const toastWarningMock = vi.fn();

const { gatewayState } = vi.hoisted(() => ({
  gatewayState: {
    status: { state: 'running', port: 18789 },
  },
}));

vi.mock('@/stores/gateway', () => ({
  useGatewayStore: (selector: (state: typeof gatewayState) => unknown) => selector(gatewayState),
}));

vi.mock('@/lib/host-api', () => ({
  hostApi: {
    agents: {
      list: () => hostApiCallMock('agents.list'),
    },
    channels: {
      accounts: (options?: { mode?: string; probe?: boolean }) => hostApiCallMock('channels.accounts', options),
      formValues: (channelType: string, accountId?: string) => {
        return hostApiCallMock('channels.formValues', { channelType, accountId });
      },
      saveConfig: (input: unknown) => hostApiCallMock('channels.saveConfig', input),
      deleteConfig: (channelType: string, accountId?: string) => {
        return hostApiCallMock('channels.deleteConfig', { channelType, accountId });
      },
      validateCredentials: (channelType: string, config: Record<string, unknown>, accountId?: string) => (
        hostApiCallMock('channels.validateCredentials', {
          channelType,
          config,
          ...(accountId ? { accountId } : {}),
        })
      ),
      saveBinding: (input: unknown) => hostApiCallMock('channels.saveBinding', input),
      deleteBinding: (input: unknown) => hostApiCallMock('channels.deleteBinding', input),
      startLogin: (channelType: string, input?: unknown) => hostApiCallMock('channels.startLogin', { channelType, input }),
      cancelLogin: (channelType: string, input?: unknown) => hostApiCallMock('channels.cancelLogin', { channelType, input }),
      dingtalkWorkspaceAuthStart: (accountId?: string) => hostApiCallMock('channels.dingtalkWorkspaceAuthStart', { accountId }),
      dingtalkWorkspaceAuthStatus: (accountId?: string) => hostApiCallMock('channels.dingtalkWorkspaceAuthStatus', { accountId }),
      dingtalkWorkspaceAuthCancel: (accountId?: string) => hostApiCallMock('channels.dingtalkWorkspaceAuthCancel', { accountId }),
      dingtalkWorkspaceAuthReset: (accountId?: string) => hostApiCallMock('channels.dingtalkWorkspaceAuthReset', { accountId }),
    },
    shell: {
      openExternal: (url: string) => hostApiCallMock('shell.openExternal', { url }),
    },
    diagnostics: {
      gatewaySnapshot: () => hostApiCallMock('diagnostics.gatewaySnapshot'),
    },
    gateway: {
      restart: () => hostApiCallMock('gateway.restart', { method: 'POST' }),
    },
  },
}));

vi.mock('@/lib/host-events', () => ({
  hostEvents: {
    onGatewayChannelStatus: (handler: unknown) => subscribeHostEventMock('gateway:channel-status', handler),
    onChannelQr: (channel: string, handler: unknown) => subscribeHostEventMock(`channel:${channel}-qr`, handler),
    onChannelSuccess: (channel: string, handler: unknown) => subscribeHostEventMock(`channel:${channel}-success`, handler),
    onChannelError: (channel: string, handler: unknown) => subscribeHostEventMock(`channel:${channel}-error`, handler),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const [, type] = /^meta\.(\w+)\.name$/.exec(key) ?? [];
      return type ? enChannels.meta[type as keyof typeof enChannels.meta].name : key;
    },
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
    warning: (...args: unknown[]) => toastWarningMock(...args),
  },
}));

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderChannels() {
  return render(<Channels />, { wrapper: TooltipProvider });
}

describe('Channels page status refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: {
        writeText: vi.fn(),
      },
      configurable: true,
    });
    gatewayState.status = { state: 'running', port: 18789 };
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          gatewayHealth: {
            state: 'healthy',
            reasons: [],
            consecutiveHeartbeatMisses: 0,
          },
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'connected',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'connected',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }

      if (path === 'agents.list') {
        return {
          success: true,
          agents: [],
        };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });
  });

  it('defines exactly the eight ClawX-supported channel integrations', () => {
    expect(Object.keys(CHANNEL_META).sort()).toEqual([...SUPPORTED_CHANNEL_TYPES].sort());
  });

  it('filters runtime channel groups that ClawX does not support', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    const unsupportedChannelTypes = [
      'signal',
      'imessage',
      'matrix',
      'line',
      'msteams',
      'googlechat',
      'mattermost',
    ];
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'connected',
              accounts: [],
            },
            ...unsupportedChannelTypes.map((channelType) => ({
              channelType,
              defaultAccountId: 'default',
              status: 'connected',
              accounts: [{
                accountId: 'default',
                name: `unsupported-${channelType}`,
                configured: true,
                status: 'connected',
                isDefault: true,
              }],
            })),
          ],
        };
      }
      if (path === 'agents.list') return { success: true, agents: [] };
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    await waitFor(() => {
      expect(screen.getByText('Feishu / Lark')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'account.add' })).toBeInTheDocument();
    });
    for (const channelType of unsupportedChannelTypes) {
      expect(screen.queryByText(channelType, { exact: true })).not.toBeInTheDocument();
      expect(screen.queryByText(`unsupported-${channelType}`)).not.toBeInTheDocument();
    }
  });

  it('blocks saving when custom account ID is non-canonical', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'connected',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'connected',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }

      if (path === 'agents.list') {
        return {
          success: true,
          agents: [],
        };
      }

      if (path === 'channels.validateCredentials') {
        return {
          success: true,
          valid: true,
          warnings: [],
        };
      }

      if (path === 'channels.saveConfig') {
        return {
          success: true,
        };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    await waitFor(() => {
      expect(screen.getByText('Feishu / Lark')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'account.add' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'account.add' })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('account.customIdLabel'), {
      target: { value: '测试账号' },
    });
    const appIdInput = document.getElementById('appId') as HTMLInputElement | null;
    const appSecretInput = document.getElementById('appSecret') as HTMLInputElement | null;
    expect(appIdInput).not.toBeNull();
    expect(appSecretInput).not.toBeNull();
    fireEvent.change(appIdInput!, { target: { value: 'cli_test' } });
    fireEvent.change(appSecretInput!, { target: { value: 'secret_test' } });

    fireEvent.click(screen.getByRole('button', { name: 'dialog.saveAndConnect' }));

    await waitFor(() => {
      expect(screen.getByText('account.invalidCanonicalId')).toBeInTheDocument();
    });
    expect(toastErrorMock).toHaveBeenCalledWith('account.invalidCanonicalId');

    const saveCalls = hostApiCallMock.mock.calls.filter(([path]) => path === 'channels.saveConfig');
    expect(saveCalls).toHaveLength(0);
  });

  it('saves QQ Bot without online validation and immediately refreshes the configuration', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return { success: true, channels: [] };
      }
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'channels.saveConfig') {
        return { success: true, activationPending: true };
      }
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    await screen.findByRole('button', { name: /QQ Bot/ });
    hostApiCallMock.mockClear();

    fireEvent.click(screen.getByRole('button', { name: /QQ Bot/ }));
    fireEvent.change(document.getElementById('appId') as HTMLInputElement, {
      target: { value: 'qq-app-id' },
    });
    fireEvent.change(document.getElementById('clientSecret') as HTMLInputElement, {
      target: { value: 'qq-client-secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'dialog.saveAndConnect' }));

    await waitFor(() => {
      expect(screen.queryByText('dialog.addTitle')).not.toBeInTheDocument();
    });
    expect(hostApiCallMock.mock.calls.some(([path]) => path === 'channels.validateCredentials')).toBe(false);
    const postSaveAccountCalls = hostApiCallMock.mock.calls.filter(
      ([path]) => path === 'channels.accounts',
    );
    expect(postSaveAccountCalls).toEqual([
      ['channels.accounts', expect.objectContaining({ mode: 'config', probe: false })],
    ]);
  });

  it('resets an existing DingTalk workspace authorization from the channel card', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    let reset = false;
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          channels: [{
            channelType: 'dingtalk',
            defaultAccountId: 'default',
            status: 'connected',
            ...(reset ? { statusNote: 'dingtalk_dws_auth_required' } : {}),
            accounts: [{
              accountId: 'default',
              name: 'default',
              configured: true,
              connected: true,
              status: 'connected',
              isDefault: true,
            }],
          }],
        };
      }
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'channels.dingtalkWorkspaceAuthReset') {
        reset = true;
        return { success: true, status: 'needs_auth' };
      }
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    fireEvent.keyDown(await screen.findByRole('button', { name: 'DingTalk' }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByTestId('dingtalk-workspace-reset'));
    fireEvent.click(await screen.findByRole('button', { name: 'account.resetWorkspaceAuthConfirmAction' }));

    await waitFor(() => {
      expect(hostApiCallMock).toHaveBeenCalledWith(
        'channels.dingtalkWorkspaceAuthReset',
        { accountId: 'default' },
      );
    });
    expect(await screen.findByTestId('dingtalk-workspace-authorize')).toBeInTheDocument();
    expect(toastSuccessMock).toHaveBeenCalledWith('toast.dingtalkWorkspaceAuthReset');
  });

  it('allows skipped DingTalk workspace authorization to be started later', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          channels: [{
            channelType: 'dingtalk',
            defaultAccountId: 'default',
            status: 'connected',
            statusNote: 'dingtalk_dws_auth_required',
            accounts: [{
              accountId: 'default',
              name: 'default',
              configured: true,
              connected: true,
              status: 'connected',
              isDefault: true,
            }],
          }],
        };
      }
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'channels.dingtalkWorkspaceAuthStart') {
        return {
          success: true,
          status: 'pending',
          verificationUriComplete: 'https://login.dingtalk.com/oauth2/auth?client_id=test',
        };
      }
      if (path === 'channels.dingtalkWorkspaceAuthStatus') return { success: true, status: 'pending' };
      if (path === 'channels.dingtalkWorkspaceAuthCancel') return { success: true, status: 'needs_auth' };
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    fireEvent.click(await screen.findByTestId('dingtalk-workspace-authorize'));

    expect(await screen.findByTestId('dingtalk-workspace-auth')).toBeInTheDocument();
    expect(hostApiCallMock).not.toHaveBeenCalledWith(
      'channels.dingtalkWorkspaceAuthStart',
      expect.anything(),
    );
    fireEvent.click(screen.getByTestId('dingtalk-workspace-auth-start'));

    await waitFor(() => {
      expect(hostApiCallMock).toHaveBeenCalledWith(
        'channels.dingtalkWorkspaceAuthStart',
        { accountId: 'default' },
      );
    });
    expect(await screen.findByRole('button', { name: 'dialog.dingtalkWorkspaceAuthOpen' })).toBeInTheDocument();
  });

  it('offers DingTalk workspace authorization after a new bot is saved', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') return { success: true, channels: [] };
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'channels.saveConfig') return { success: true };
      if (path === 'channels.dingtalkWorkspaceAuthStatus') return { success: true, status: 'needs_auth' };
      if (path === 'channels.dingtalkWorkspaceAuthStart') {
        return {
          success: true,
          status: 'pending',
          verificationUri: 'https://login.dingtalk.com/oauth2/device/verify.htm',
          verificationUriComplete: 'https://login.dingtalk.com/oauth2/device/verify.htm?user_code=TEST-CODE',
          userCode: 'TEST-CODE',
        };
      }
      if (path === 'shell.openExternal') return { success: true };
      if (path === 'channels.dingtalkWorkspaceAuthCancel') return { success: true, status: 'needs_auth' };
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    fireEvent.click(await screen.findByRole('button', { name: /DingTalk/ }));
    fireEvent.change(document.getElementById('clientId') as HTMLInputElement, {
      target: { value: 'ding-client-id' },
    });
    fireEvent.change(document.getElementById('clientSecret') as HTMLInputElement, {
      target: { value: 'ding-client-secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'dialog.saveAndConnect' }));

    await waitFor(() => {
      expect(hostApiCallMock).toHaveBeenCalledWith('channels.dingtalkWorkspaceAuthStart', { accountId: undefined });
    });
    expect(await screen.findByTestId('dingtalk-workspace-code')).toHaveTextContent('TEST-CODE');
    expect(hostApiCallMock).toHaveBeenCalledWith('shell.openExternal', {
      url: 'https://login.dingtalk.com/oauth2/device/verify.htm?user_code=TEST-CODE',
    });

    fireEvent.click(screen.getByRole('button', { name: 'dialog.dingtalkWorkspaceAuthSkip' }));
    await waitFor(() => {
      expect(screen.queryByTestId('dingtalk-workspace-auth')).not.toBeInTheDocument();
    });
    expect(hostApiCallMock).toHaveBeenCalledWith('channels.dingtalkWorkspaceAuthCancel', { accountId: undefined });
  });

  it('validates Feishu credentials before saving and shows the localized rejection', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') return { success: true, channels: [] };
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'channels.validateCredentials') {
        return {
          success: true,
          valid: false,
          errors: ['App Secret is identical to App ID.'],
          errorCodes: [{ code: 'feishuAppSecretEqualsAppId' }],
          warnings: [],
        };
      }
      if (path === 'channels.saveConfig') return { success: true };
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    fireEvent.click(await screen.findByRole('button', { name: /Feishu/ }));
    fireEvent.change(document.getElementById('appId') as HTMLInputElement, {
      target: { value: 'cli_a8cf7d97fbb8d00d' },
    });
    fireEvent.change(document.getElementById('appSecret') as HTMLInputElement, {
      target: { value: 'cli_a8cf7d97fbb8d00d' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'dialog.saveAndConnect' }));

    await waitFor(() => {
      expect(screen.getByText('dialog.validationErrors.feishuAppSecretEqualsAppId')).toBeInTheDocument();
    });
    expect(hostApiCallMock.mock.calls.filter(([path]) => path === 'channels.validateCredentials')).toEqual([
      ['channels.validateCredentials', {
        channelType: 'feishu',
        config: { appId: 'cli_a8cf7d97fbb8d00d', appSecret: 'cli_a8cf7d97fbb8d00d' },
      }],
    ]);
    expect(hostApiCallMock.mock.calls.filter(([path]) => path === 'channels.saveConfig')).toHaveLength(0);
    expect(screen.getByText('dialog.addTitle')).toBeInTheDocument();
  });

  it('removes a channel optimistically before the host delete settles', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    const deleteDeferred = createDeferred<{ success: true }>();
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          channels: [{
            channelType: 'feishu',
            defaultAccountId: 'default',
            status: 'connected',
            accounts: [{
              accountId: 'default',
              name: 'Primary Account',
              configured: true,
              status: 'connected',
              isDefault: true,
            }],
          }],
        };
      }
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'channels.deleteConfig') return deleteDeferred.promise;
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Feishu / Lark' }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'account.deleteChannel' }));
    fireEvent.click(await screen.findByTestId('confirm-dialog-confirm-button'));

    await waitFor(() => {
      expect(screen.queryByTestId('confirm-dialog-confirm-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('channel-group-feishu')).not.toBeInTheDocument();
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();

    await act(async () => {
      deleteDeferred.resolve({ success: true });
      await deleteDeferred.promise;
    });
    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith('toast.channelDeleted');
    });
  });

  it('restores the config-backed view when an optimistic channel delete fails', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    const deleteDeferred = createDeferred<{ success: true }>();
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          channels: [{
            channelType: 'feishu',
            defaultAccountId: 'default',
            status: 'connected',
            accounts: [{
              accountId: 'default',
              name: 'Primary Account',
              configured: true,
              status: 'connected',
              isDefault: true,
            }],
          }],
        };
      }
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'channels.deleteConfig') return deleteDeferred.promise;
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Feishu / Lark' }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'account.deleteChannel' }));
    fireEvent.click(await screen.findByTestId('confirm-dialog-confirm-button'));

    await waitFor(() => {
      expect(screen.queryByTestId('channel-group-feishu')).not.toBeInTheDocument();
    });
    await act(async () => {
      deleteDeferred.reject(new Error('delete failed'));
      try {
        await deleteDeferred.promise;
      } catch {
        // Expected host failure.
      }
    });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith('toast.configFailed');
      expect(hostApiCallMock).toHaveBeenCalledWith(
        'channels.accounts',
        expect.objectContaining({ mode: 'config', probe: false }),
      );
      expect(screen.getByRole('button', { name: 'Feishu / Lark' })).toBeInTheDocument();
    });
  });

  it('refetches channel accounts when gateway channel-status events arrive', async () => {
    let channelStatusHandler: (() => void) | undefined;
    subscribeHostEventMock.mockImplementation((eventName: string, handler: () => void) => {
      if (eventName === 'gateway:channel-status') {
        channelStatusHandler = handler;
      }
      return vi.fn();
    });

    renderChannels();

    await waitFor(() => {
      expect(hostApiCallMock).toHaveBeenCalledWith('channels.accounts', expect.objectContaining({ mode: 'runtime' }));
      expect(hostApiCallMock).toHaveBeenCalledWith('agents.list');
    });
    expect(subscribeHostEventMock).toHaveBeenCalledWith('gateway:channel-status', expect.any(Function));

    await act(async () => {
      channelStatusHandler?.();
    });

    await waitFor(() => {
      const channelFetchCalls = hostApiCallMock.mock.calls.filter(([path, options]) => (
        path === 'channels.accounts' && (options as { mode?: string } | undefined)?.mode !== 'config'
      ));
      const agentFetchCalls = hostApiCallMock.mock.calls.filter(([path]) => path === 'agents.list');
      expect(channelFetchCalls).toHaveLength(2);
      expect(agentFetchCalls).toHaveLength(1);
    });
  });

  it('refetches when the gateway transitions to running after mount', async () => {
    gatewayState.status = { state: 'starting', port: 18789 };

    const { rerender } = renderChannels();

    await waitFor(() => {
      expect(hostApiCallMock).toHaveBeenCalledWith('channels.accounts', expect.objectContaining({ mode: 'runtime' }));
      expect(hostApiCallMock).toHaveBeenCalledWith('agents.list');
    });

    gatewayState.status = { state: 'running', port: 18789 };
    await act(async () => {
      rerender(<Channels />);
    });

    await waitFor(() => {
      const channelFetchCalls = hostApiCallMock.mock.calls.filter(([path, options]) => (
        path === 'channels.accounts' && (options as { mode?: string } | undefined)?.mode !== 'config'
      ));
      const agentFetchCalls = hostApiCallMock.mock.calls.filter(([path]) => path === 'agents.list');
      expect(channelFetchCalls).toHaveLength(2);
      expect(agentFetchCalls).toHaveLength(1);
    });
  });

  it('renders channel data without waiting for slow agents request', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());

    const agentsDeferred = createDeferred<{
      success: boolean;
      agents: Array<Record<string, unknown>>;
    }>();

    hostApiCallMock.mockImplementation((path: string) => {
      if (path === 'channels.accounts') {
        return Promise.resolve({
          success: true,
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'connected',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'connected',
                  isDefault: true,
                },
              ],
            },
          ],
        });
      }
      if (path === 'agents.list') {
        return agentsDeferred.promise;
      }
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    expect(await screen.findByText('Feishu / Lark')).toBeInTheDocument();

    await act(async () => {
      agentsDeferred.resolve({ success: true, agents: [] });
    });
  });

  it('treats WeChat accounts as plugin-managed QR accounts', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          channels: [
            {
              channelType: 'wechat',
              defaultAccountId: 'wx-bot-im-bot',
              status: 'connected',
              accounts: [
                {
                  accountId: 'wx-bot-im-bot',
                  name: 'WeChat ClawBot',
                  configured: true,
                  status: 'connected',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }

      if (path === 'agents.list') {
        return {
          success: true,
          agents: [],
        };
      }

      if (path === 'channels.cancelLogin') {
        return { success: true };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    await waitFor(() => {
      expect(screen.getByText('WeChat')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'account.add' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'account.add' })).toBeInTheDocument();
    });

    expect(screen.queryByLabelText('account.customIdLabel')).not.toBeInTheDocument();
  });

  it('keeps the last channel snapshot visible while refresh is pending', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());

    const channelsDeferred = createDeferred<{
      success: boolean;
      channels: Array<Record<string, unknown>>;
    }>();
    const agentsDeferred = createDeferred<{
      success: boolean;
      agents: Array<Record<string, unknown>>;
    }>();

    let refreshCallCount = 0;
    hostApiCallMock.mockImplementation((path: string) => {
      if (path === 'channels.accounts') {
        if (refreshCallCount === 0) {
          refreshCallCount += 1;
          return Promise.resolve({
            success: true,
            channels: [
              {
                channelType: 'feishu',
                defaultAccountId: 'default',
                status: 'connected',
                accounts: [
                  {
                    accountId: 'default',
                    name: 'Primary Account',
                    configured: true,
                    status: 'connected',
                    isDefault: true,
                  },
                ],
              },
            ],
          });
        }
        return channelsDeferred.promise;
      }

      if (path === 'agents.list') {
        if (refreshCallCount === 1) {
          return Promise.resolve({ success: true, agents: [] });
        }
        return agentsDeferred.promise;
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    expect(await screen.findByText('Feishu / Lark')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));

    expect(screen.getByText('Feishu / Lark')).toBeInTheDocument();

    await act(async () => {
      channelsDeferred.resolve({
        success: true,
        channels: [
          {
            channelType: 'feishu',
            defaultAccountId: 'default',
            status: 'connected',
            accounts: [
              {
                accountId: 'default',
                name: 'Primary Account',
                configured: true,
                status: 'connected',
                isDefault: true,
              },
            ],
          },
        ],
      });
      agentsDeferred.resolve({ success: true, agents: [] });
    });
  });

  it('keeps filled Feishu credentials when account ID is edited', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());

    renderChannels();

    await waitFor(() => {
      expect(screen.getByText('Feishu / Lark')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'account.add' }));

    const appIdInput = await screen.findByPlaceholderText('channels:meta.feishu.fields.appId.placeholder');
    const appSecretInput = screen.getByPlaceholderText('channels:meta.feishu.fields.appSecret.placeholder');
    const accountIdInput = screen.getByLabelText('account.customIdLabel');

    fireEvent.change(appIdInput, { target: { value: 'cli_test_app' } });
    fireEvent.change(appSecretInput, { target: { value: 'secret_test_value' } });
    fireEvent.change(accountIdInput, { target: { value: 'feishu-renamed-account' } });

    expect(appIdInput).toHaveValue('cli_test_app');
    expect(appSecretInput).toHaveValue('secret_test_value');
  });

  it('shows degraded gateway banner and copies diagnostics snapshot', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    const writeTextMock = vi.mocked(navigator.clipboard.writeText);

    hostApiCallMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          gatewayHealth: {
            state: 'degraded',
            reasons: ['channels_status_timeout'],
            consecutiveHeartbeatMisses: 1,
          },
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'degraded',
              statusReason: 'channels_status_timeout',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'degraded',
                  statusReason: 'channels_status_timeout',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }

      if (path === 'agents.list') {
        return {
          success: true,
          agents: [],
        };
      }

      if (path === 'diagnostics.gatewaySnapshot') {
        return {
          capturedAt: 123,
          platform: 'darwin',
          gateway: {
            state: 'degraded',
            reasons: ['channels_status_timeout'],
            consecutiveHeartbeatMisses: 1,
          },
          channels: [],
          clawxLogTail: 'clawx',
          gatewayLogTail: 'gateway',
          gatewayErrLogTail: '',
        };
      }

      if (path === 'gateway.restart' && init?.method === 'POST') {
        return { success: true };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    expect(await screen.findByTestId('channels-health-banner')).toBeInTheDocument();
    expect(screen.getByText('health.state.degraded')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('channels-copy-diagnostics'));

    await waitFor(() => {
      expect(hostApiCallMock).toHaveBeenCalledWith('diagnostics.gatewaySnapshot');
      expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining('"platform": "darwin"'));
    });
  });

  it('suppresses stale gateway-not-running health while gateway status is running', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());

    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          gatewayHealth: {
            state: 'degraded',
            reasons: ['gateway_not_running'],
            consecutiveHeartbeatMisses: 0,
          },
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'connected',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'connected',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }

      if (path === 'agents.list') {
        return { success: true, agents: [] };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    expect(await screen.findByText('Feishu / Lark')).toBeInTheDocument();
    expect(screen.queryByTestId('channels-health-banner')).not.toBeInTheDocument();
    expect(screen.queryByText('health.reasons.gateway_not_running')).not.toBeInTheDocument();
  });

  it('surfaces diagnostics fetch failure payloads instead of caching them as snapshots', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());

    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          gatewayHealth: {
            state: 'degraded',
            reasons: ['channels_status_timeout'],
            consecutiveHeartbeatMisses: 1,
          },
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'degraded',
              statusReason: 'channels_status_timeout',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'degraded',
                  statusReason: 'channels_status_timeout',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }
      if (path === 'agents.list') {
        return { success: true, agents: [] };
      }
      if (path === 'diagnostics.gatewaySnapshot') {
        return { success: false, error: 'snapshot failed' };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    expect(await screen.findByTestId('channels-health-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('channels-toggle-diagnostics'));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith('health.diagnosticsCopyFailed');
    });
    expect(screen.queryByTestId('channels-diagnostics')).not.toBeInTheDocument();
  });

  it('shows restart failure when gateway restart returns success=false', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());

    hostApiCallMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          gatewayHealth: {
            state: 'degraded',
            reasons: ['channels_status_timeout'],
            consecutiveHeartbeatMisses: 1,
          },
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'degraded',
              statusReason: 'channels_status_timeout',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'degraded',
                  statusReason: 'channels_status_timeout',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }
      if (path === 'agents.list') {
        return { success: true, agents: [] };
      }
      if (path === 'gateway.restart' && init?.method === 'POST') {
        return { success: false, error: 'restart failed' };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();
    expect(await screen.findByTestId('channels-health-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('channels-restart-gateway'));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith('health.restartFailed');
    });
    expect(toastSuccessMock).not.toHaveBeenCalledWith('health.restartTriggered');
  });

  it('refetches diagnostics snapshot every time the diagnostics panel is reopened', async () => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());

    let diagnosticsFetchCount = 0;
    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          gatewayHealth: {
            state: 'degraded',
            reasons: ['channels_status_timeout'],
            consecutiveHeartbeatMisses: 1,
          },
          channels: [
            {
              channelType: 'feishu',
              defaultAccountId: 'default',
              status: 'degraded',
              statusReason: 'channels_status_timeout',
              accounts: [
                {
                  accountId: 'default',
                  name: 'Primary Account',
                  configured: true,
                  status: 'degraded',
                  statusReason: 'channels_status_timeout',
                  isDefault: true,
                },
              ],
            },
          ],
        };
      }
      if (path === 'agents.list') {
        return { success: true, agents: [] };
      }
      if (path === 'diagnostics.gatewaySnapshot') {
        diagnosticsFetchCount += 1;
        return {
          capturedAt: diagnosticsFetchCount,
          platform: 'darwin',
          gateway: {
            state: 'degraded',
            reasons: ['channels_status_timeout'],
            consecutiveHeartbeatMisses: 1,
          },
          channels: [],
          clawxLogTail: `clawx-${diagnosticsFetchCount}`,
          gatewayLogTail: 'gateway',
          gatewayErrLogTail: '',
        };
      }

      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    expect(await screen.findByTestId('channels-health-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('channels-toggle-diagnostics'));
    await waitFor(() => {
      expect(screen.getByTestId('channels-diagnostics')).toHaveTextContent('"capturedAt": 1');
    });

    fireEvent.click(screen.getByTestId('channels-toggle-diagnostics'));
    expect(screen.queryByTestId('channels-diagnostics')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('channels-toggle-diagnostics'));
    await waitFor(() => {
      expect(screen.getByTestId('channels-diagnostics')).toHaveTextContent('"capturedAt": 2');
    });

    expect(diagnosticsFetchCount).toBe(2);
  });

  it.each([
    { recoveryState: 'verifying', healthState: 'degraded', reason: 'gateway_verifying' },
    { recoveryState: 'restart-executing', healthState: 'unresponsive', reason: 'gateway_unresponsive' },
    { recoveryState: 'external-unavailable', healthState: 'degraded', reason: 'external_gateway_unavailable' },
  ])('explains $recoveryState recovery through the existing diagnostics panel', async ({
    recoveryState,
    healthState,
    reason,
  }) => {
    subscribeHostEventMock.mockImplementation(() => vi.fn());
    const recovery = {
      state: recoveryState,
      lastAliveAt: 100,
      deadlineAt: 280,
      externallyManaged: recoveryState === 'external-unavailable',
    };

    hostApiCallMock.mockImplementation(async (path: string) => {
      if (path === 'channels.accounts') {
        return {
          success: true,
          gatewayHealth: {
            state: healthState,
            reasons: [reason],
            consecutiveHeartbeatMisses: 1,
            recovery,
          },
          channels: [],
        };
      }
      if (path === 'agents.list') return { success: true, agents: [] };
      if (path === 'diagnostics.gatewaySnapshot') {
        return {
          capturedAt: 123,
          platform: 'darwin',
          gateway: {
            state: healthState,
            reasons: [reason],
            consecutiveHeartbeatMisses: 1,
            recovery,
          },
          channels: [],
          clawxLogTail: 'clawx',
          gatewayLogTail: 'gateway',
          gatewayErrLogTail: '',
        };
      }
      throw new Error(`Unexpected host API path: ${path}`);
    });

    renderChannels();

    expect(await screen.findByTestId('channels-health-banner')).toBeInTheDocument();
    expect(screen.getByText(`health.reasons.${reason}`)).toBeInTheDocument();
    expect(screen.getByTestId('channels-recovery-status')).toHaveTextContent(`health.recovery.${recoveryState}`);

    fireEvent.click(screen.getByTestId('channels-toggle-diagnostics'));
    await waitFor(() => {
      expect(screen.getByTestId('channels-diagnostics')).toHaveTextContent(`"state": "${recoveryState}"`);
    });
  });
});
