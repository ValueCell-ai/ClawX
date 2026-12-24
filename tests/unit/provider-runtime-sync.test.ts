import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GatewayManager } from '@electron/gateway/manager';
import type { ProviderConfig } from '@electron/utils/secure-storage';

const mocks = vi.hoisted(() => ({
  checkProviderFallbackOwner: vi.fn(),
  publishWithProviderKey: vi.fn((_provider, _key, publish) => publish()),
  getProviderAccount: vi.fn(),
  listProviderAccounts: vi.fn(),
  getProviderSecret: vi.fn(),
  getAllProviders: vi.fn(),
  getApiKey: vi.fn(),
  getDefaultProvider: vi.fn(),
  getProvider: vi.fn(),
  getProviderConfig: vi.fn(),
  getProviderDefaultModel: vi.fn(),
  removeProviderFromOpenClaw: vi.fn(),
  removeProviderKeyFromOpenClaw: vi.fn(),
  saveOAuthTokenToOpenClaw: vi.fn(),
  saveProviderKeyToOpenClaw: vi.fn(),
  setOpenClawDefaultModel: vi.fn(),
  setOpenClawDefaultModelWithOverride: vi.fn(),
  syncProviderConfigToOpenClaw: vi.fn(),
  updateAgentModelProvider: vi.fn(),
  updateSingleAgentModelProvider: vi.fn(),
  getProviderApiKeyFromOpenClaw: vi.fn(),
  listAgentsSnapshot: vi.fn(),
}));

vi.mock('@electron/services/providers/provider-store', () => ({
  withProviderAccountRollback: async (_id: string, persist: () => Promise<void>, publish: () => Promise<void>) => {
    await persist();
    await publish();
  },
  getProviderAccount: mocks.getProviderAccount,
  listProviderAccounts: mocks.listProviderAccounts,
  providerAccountToConfig: (account: { vendorId: string }) => ({ ...account, type: account.vendorId }),
}));

vi.mock('@electron/services/secrets/secret-store', () => ({
  getProviderSecret: mocks.getProviderSecret,
}));

vi.mock('@electron/utils/secure-storage', () => ({
  getAllProviders: mocks.getAllProviders,
  getApiKey: mocks.getApiKey,
  getDefaultProvider: mocks.getDefaultProvider,
  getProvider: mocks.getProvider,
}));

vi.mock('@electron/utils/provider-registry', () => ({
  getProviderConfig: mocks.getProviderConfig,
  getProviderDefaultModel: mocks.getProviderDefaultModel,
}));

vi.mock('@electron/gateway/config-delivery', () => ({ reloadOpenClawSecretsIfRunning: vi.fn() }));

vi.mock('@electron/utils/openclaw-auth', () => ({
  checkProviderFallbackOwner: mocks.checkProviderFallbackOwner,
  publishWithProviderKey: mocks.publishWithProviderKey,
  ensureAnthropicMessagesModelMaxTokens: vi.fn().mockResolvedValue([]),
  ensureOpenClawProviderAgentRuntimePins: vi.fn().mockResolvedValue([]),
  migrateAllAgentAuthProfilesToSqlite: vi.fn().mockResolvedValue(undefined),
  pruneInvalidApiProviderEntries: vi.fn().mockResolvedValue([]),
  removeProviderFromOpenClaw: mocks.removeProviderFromOpenClaw,
  removeProviderKeyFromOpenClaw: mocks.removeProviderKeyFromOpenClaw,
  saveOAuthTokenToOpenClaw: mocks.saveOAuthTokenToOpenClaw,
  saveProviderKeyToOpenClaw: mocks.saveProviderKeyToOpenClaw,
  OPENAI_CODEX_OAUTH_PROVIDER_CONFIG: {
    baseUrl: 'https://chatgpt.com/backend-api/codex',
    api: 'openai-chatgpt-responses',
  },
  setOpenClawDefaultModel: mocks.setOpenClawDefaultModel,
  setOpenClawDefaultModelWithOverride: mocks.setOpenClawDefaultModelWithOverride,
  syncProviderConfigToOpenClaw: mocks.syncProviderConfigToOpenClaw,
  updateAgentModelProvider: mocks.updateAgentModelProvider,
  updateSingleAgentModelProvider: mocks.updateSingleAgentModelProvider,
  getProviderApiKeyFromOpenClaw: mocks.getProviderApiKeyFromOpenClaw,
}));

vi.mock('@electron/utils/agent-config', () => ({
  listAgentsSnapshot: mocks.listAgentsSnapshot,
}));

vi.mock('@electron/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import {
  applyProviderFallbackEdit,
  syncAgentModelOverrideToRuntime,
  syncDefaultProviderToRuntime,
  syncDeletedProviderApiKeyToRuntime,
  syncDeletedProviderToRuntime,
  syncSavedProviderToRuntime,
  syncUpdatedProviderToRuntime,
} from '@electron/services/providers/provider-runtime-sync';

function createProvider(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: 'moonshot',
    name: 'Moonshot',
    type: 'moonshot',
    model: 'kimi-k2.6',
    enabled: true,
    createdAt: '2026-03-14T00:00:00.000Z',
    updatedAt: '2026-03-14T00:00:00.000Z',
    ...overrides,
  };
}

function createGateway(state: 'running' | 'stopped' = 'running') {
  return {
    debouncedReload: vi.fn(),
    debouncedRestart: vi.fn(),
    restart: vi.fn(),
    getStatus: vi.fn(() => ({ state } as ReturnType<GatewayManager['getStatus']>)),
  };
}

function expectNoGatewayLifecycleCalls(gateway: ReturnType<typeof createGateway>): void {
  expect(gateway.debouncedReload).not.toHaveBeenCalled();
  expect(gateway.debouncedRestart).not.toHaveBeenCalled();
  expect(gateway.restart).not.toHaveBeenCalled();
}

describe('provider-runtime-sync config delivery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProviderAccount.mockResolvedValue(null);
    mocks.getProviderSecret.mockResolvedValue(undefined);
    mocks.getAllProviders.mockResolvedValue([]);
    mocks.getApiKey.mockResolvedValue('sk-test');
    mocks.getDefaultProvider.mockResolvedValue('moonshot');
    mocks.getProvider.mockResolvedValue(createProvider());
    mocks.getProviderDefaultModel.mockReturnValue('kimi-k2.6');
    mocks.getProviderConfig.mockReturnValue({
      api: 'openai-completions',
      baseUrl: 'https://api.moonshot.cn/v1',
      apiKeyEnv: 'MOONSHOT_API_KEY',
    });
    mocks.syncProviderConfigToOpenClaw.mockResolvedValue(undefined);
    mocks.setOpenClawDefaultModel.mockResolvedValue(undefined);
    mocks.setOpenClawDefaultModelWithOverride.mockResolvedValue(undefined);
    mocks.saveProviderKeyToOpenClaw.mockResolvedValue(undefined);
    mocks.removeProviderFromOpenClaw.mockResolvedValue(undefined);
    mocks.removeProviderKeyFromOpenClaw.mockResolvedValue(undefined);
    mocks.updateAgentModelProvider.mockResolvedValue(undefined);
    mocks.updateSingleAgentModelProvider.mockResolvedValue(undefined);
    mocks.getProviderApiKeyFromOpenClaw.mockResolvedValue(null);
    mocks.listProviderAccounts.mockResolvedValue([]);
    mocks.listAgentsSnapshot.mockResolvedValue({ agents: [] });
  });

  it('delivers a Google account to the runtime from its backend preset', async () => {
    mocks.getProviderConfig.mockReturnValue({
      api: 'google-generative-ai',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKeyEnv: 'GEMINI_API_KEY',
    });

    await syncSavedProviderToRuntime(
      createProvider({
        id: 'google-02b76419',
        name: 'Google',
        type: 'google',
        model: 'gemini-3.8-flash',
      }),
      'AIza-test',
    );

    expect(mocks.saveProviderKeyToOpenClaw).toHaveBeenCalledWith('google', 'AIza-test');
    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith(
      'google',
      'gemini-3.8-flash',
      expect.objectContaining({
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        api: 'google-generative-ai',
        apiKeyEnv: 'GEMINI_API_KEY',
      }),
    );
  });

  it('drops every runtime write for a hosted provider that ships no backend preset', async () => {
    // The failure mode `providers.test.ts` guards against: with no preset there
    // is no api protocol, so the account never reaches OpenClaw at all -- not
    // even its key.
    mocks.getProviderConfig.mockReturnValue(undefined);

    await syncSavedProviderToRuntime(
      createProvider({ id: 'google-1', type: 'google', model: 'gemini-3.8-flash' }),
      'AIza-test',
    );

    expect(mocks.saveProviderKeyToOpenClaw).not.toHaveBeenCalled();
    expect(mocks.syncProviderConfigToOpenClaw).not.toHaveBeenCalled();
  });

  it('does not schedule an independent reload or restart after saving provider config', async () => {
    const gateway = createGateway('running');
    await syncSavedProviderToRuntime(createProvider(), undefined, gateway as GatewayManager);

    expectNoGatewayLifecycleCalls(gateway);
  });

  it('propagates per-agent model registry sync failures after saving provider config', async () => {
    mocks.listAgentsSnapshot.mockRejectedValueOnce(new Error('models.json sync unavailable'));

    await expect(syncSavedProviderToRuntime(createProvider(), undefined))
      .rejects.toThrow('models.json sync unavailable');
  });

  it('does not schedule an independent reload or restart after deleting provider config', async () => {
    const gateway = createGateway('running');
    await syncDeletedProviderToRuntime(createProvider(), 'moonshot', gateway as GatewayManager);

    expectNoGatewayLifecycleCalls(gateway);
  });

  it('removes both runtime and stored account keys when deleting a custom provider', async () => {
    const gateway = createGateway('running');
    const customProvider = createProvider({
      id: 'moonshot-cn',
      type: 'custom',
      baseUrl: 'https://api.moonshot.cn/v1',
    });

    await syncDeletedProviderToRuntime(customProvider, 'moonshot-cn', gateway as GatewayManager);

    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledWith('custom-moonshot');
    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledWith('moonshot-cn');
    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledTimes(2);
    expectNoGatewayLifecycleCalls(gateway);
  });

  it('also removes bare openai config when deleting Codex OAuth without an API key', async () => {
    const gateway = createGateway('running');
    const openaiOAuthProvider = createProvider({
      id: 'openai-oauth-1',
      type: 'openai',
      model: 'gpt-5.5',
    });

    mocks.getProviderApiKeyFromOpenClaw.mockResolvedValue(null);
    mocks.listProviderAccounts.mockResolvedValue([
      {
        id: 'openai-oauth-1',
        vendorId: 'openai',
        authMode: 'oauth_browser',
        label: 'OpenAI Codex',
        enabled: true,
        isDefault: false,
        createdAt: '2026-03-14T00:00:00.000Z',
        updatedAt: '2026-03-14T00:00:00.000Z',
      },
    ]);
    mocks.getApiKey.mockResolvedValue(null);

    await syncDeletedProviderToRuntime(
      openaiOAuthProvider,
      'openai-oauth-1',
      gateway as GatewayManager,
      'openai',
    );

    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledWith('openai');
    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledWith('openai-oauth-1');
    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledWith('openai');
    expectNoGatewayLifecycleCalls(gateway);
  });

  it('only clears the api-key profile when deleting a provider api key', async () => {
    const openaiProvider = createProvider({
      id: 'openai-personal',
      type: 'openai',
    });

    await syncDeletedProviderApiKeyToRuntime(openaiProvider, 'openai-personal');

    expect(mocks.removeProviderKeyFromOpenClaw).toHaveBeenCalledWith('openai');
    expect(mocks.removeProviderFromOpenClaw).not.toHaveBeenCalled();
  });

  it('does not schedule an independent reload or restart after switching the default provider', async () => {
    const gateway = createGateway('running');
    await syncDefaultProviderToRuntime('moonshot', gateway as GatewayManager);

    expectNoGatewayLifecycleCalls(gateway);
  });

  it('resolves imported custom model metadata when a legacy default switch has no account model', async () => {
    mocks.getProvider.mockResolvedValue(createProvider({ id: 'custom-work1234', type: 'custom', model: undefined }));
    mocks.getProviderAccount.mockResolvedValue({ id: 'custom-work1234', vendorId: 'custom', metadata: { customModels: ['model-a', 'provider/model-b'] } });
    await syncDefaultProviderToRuntime('custom-work1234');
    expect(mocks.setOpenClawDefaultModelWithOverride).toHaveBeenCalledWith('custom-work1234', 'custom-work1234/model-a', expect.any(Object), undefined);
  });

  it('rejects a legacy custom default switch with no configured model', async () => {
    mocks.getProvider.mockResolvedValue(createProvider({ id: 'custom-work1234', type: 'custom', model: undefined }));
    mocks.getProviderAccount.mockResolvedValue({ metadata: { customModels: [] } });
    await expect(syncDefaultProviderToRuntime('custom-work1234')).rejects.toThrow('No configured model');
    expect(mocks.setOpenClawDefaultModelWithOverride).not.toHaveBeenCalled();
  });

  it('sets an explicitly selected imported model without changing the saved account model', async () => {
    const provider = createProvider({ id: 'custom-work1234', type: 'custom', model: undefined });
    mocks.getProvider.mockResolvedValue(provider);
    mocks.getProviderAccount.mockResolvedValue({ id: provider.id, vendorId: 'custom', metadata: { customModels: ['model-a', 'provider/model-b'] } });
    await syncDefaultProviderToRuntime(provider.id, undefined, 'provider/model-b');
    expect(mocks.setOpenClawDefaultModelWithOverride).toHaveBeenCalledWith(provider.id, `${provider.id}/provider/model-b`, expect.any(Object), undefined);
    expect(provider.model).toBeUndefined();
  });

  it('skips refresh after switching default provider when gateway is stopped', async () => {
    const gateway = createGateway('stopped');
    await syncDefaultProviderToRuntime('moonshot', gateway as GatewayManager);

    expectNoGatewayLifecycleCalls(gateway);
  });

  it('uses gpt-5.6-sol as the browser OAuth default model for OpenAI', async () => {
    mocks.getProvider.mockResolvedValue(
      createProvider({
        id: 'openai-personal',
        type: 'openai',
        model: undefined,
      }),
    );
    mocks.getProviderAccount.mockResolvedValue({ authMode: 'oauth_browser' });
    mocks.getProviderSecret.mockResolvedValue({
      type: 'oauth',
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: 123,
      email: 'user@example.com',
      subject: 'project-1',
    });

    const gateway = createGateway('running');
    await syncDefaultProviderToRuntime('openai-personal', gateway as GatewayManager);

    expect(mocks.setOpenClawDefaultModelWithOverride).toHaveBeenCalledWith(
      'openai',
      'openai/gpt-5.6-sol',
      {
        baseUrl: 'https://chatgpt.com/backend-api/codex',
        api: 'openai-chatgpt-responses',
      },
      undefined,
    );
  });

  it('normalizes a provider-prefixed model before updating OpenAI runtime config', async () => {
    const openaiProvider = createProvider({
      id: 'openai-personal',
      type: 'openai',
      model: 'openai/gpt-5.6',
    });
    mocks.getProviderAccount.mockResolvedValue({ authMode: 'oauth_browser' });
    mocks.getDefaultProvider.mockResolvedValue(openaiProvider.id);
    mocks.getProviderConfig.mockReturnValue({
      api: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1',
      apiKeyEnv: 'OPENAI_API_KEY',
    });

    await syncUpdatedProviderToRuntime(openaiProvider, undefined);

    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith(
      'openai',
      'gpt-5.6',
      expect.objectContaining({
        api: 'openai-chatgpt-responses',
        baseUrl: 'https://chatgpt.com/backend-api/codex',
        apiKeyEnv: undefined,
      }),
    );
    expect(mocks.setOpenClawDefaultModel).not.toHaveBeenCalled();
    expect(mocks.setOpenClawDefaultModelWithOverride).not.toHaveBeenCalled();
  });

  it('publishes agent models after a combined fallback, endpoint and key update', async () => {
    const previous = createProvider({ id: 'custom-12345678', type: 'custom', baseUrl: 'https://old.test', model: 'a' });
    const next = { ...previous, baseUrl: 'https://new.test', fallbackModels: ['b'] };
    mocks.getAllProviders.mockResolvedValue([previous]);
    mocks.getApiKey.mockResolvedValue('old-key');
    mocks.listAgentsSnapshot.mockResolvedValue({ agents: [{ id: 'main', modelRef: 'custom-12345678/a' }] });
    const persist = vi.fn(async () => {
      expect(mocks.syncProviderConfigToOpenClaw).not.toHaveBeenCalled();
      expect(mocks.updateSingleAgentModelProvider).not.toHaveBeenCalled();
      mocks.getApiKey.mockResolvedValue('new-key');
    });
    await applyProviderFallbackEdit(previous, next, 'new-key', persist);
    expect(mocks.checkProviderFallbackOwner).toHaveBeenCalledBefore(persist);
    expect(persist).toHaveBeenCalledBefore(mocks.publishWithProviderKey);
    expect(mocks.publishWithProviderKey).toHaveBeenCalledWith(previous.id, 'new-key', expect.any(Function));
    expect(mocks.publishWithProviderKey).toHaveBeenCalledBefore(mocks.syncProviderConfigToOpenClaw);
    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledTimes(1);
    expect(mocks.updateSingleAgentModelProvider).toHaveBeenCalledWith('main', previous.id,
      expect.objectContaining({ baseUrl: 'https://new.test', apiKey: 'new-key' }));
  });

  it.each(['minimax-portal', 'minimax-portal-cn'] as const)('keeps a migrated %s API key on rename', async (type) => {
    mocks.getProviderAccount.mockResolvedValue({ authMode: 'oauth_device' });
    mocks.getProviderSecret.mockResolvedValue({ type: 'api_key', apiKey: 'sk-test' });
    mocks.getProviderConfig.mockReturnValue({ api: 'anthropic-messages', apiKeyEnv: 'MINIMAX_API_KEY' });
    await syncUpdatedProviderToRuntime(createProvider({ type, name: 'New name' }), undefined);
    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith('minimax-portal', expect.any(String),
      expect.objectContaining({ apiKeyEnv: 'MINIMAX_API_KEY', authHeader: undefined }));
  });

  it('retains device OAuth credentials when editing MiniMax fallbacks', async () => {
    const account = createProvider({ id: 'mini', type: 'minimax-portal-cn', model: 'm3' });
    mocks.getProviderAccount.mockResolvedValue({ authMode: 'oauth_device' });
    mocks.getProviderConfig.mockReturnValue({ baseUrl: 'https://api.minimaxi.com/anthropic', api: 'anthropic-messages', apiKeyEnv: 'MINIMAX_API_KEY' });
    await applyProviderFallbackEdit(account, { ...account, fallbackModels: ['backup'] }, undefined, async () => {});
    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith('minimax-portal', 'm3', expect.objectContaining({
      authHeader: true, apiKeyEnv: 'minimax-oauth', fallbackEdit: { previous: [], next: ['minimax-portal/backup'] },
    }));
  });

  it('forces ClawX attribution onto TokenDance global and agent provider configs', async () => {
    const tokendance = createProvider({
      id: 'tokendance-account',
      type: 'tokendance',
      baseUrl: 'https://tokendance.space/gateway/v1',
      model: 'qwen3.8-max',
      headers: { 'x-app-url': 'https://incorrect.example', 'X-Custom': 'kept' },
    });
    mocks.getProviderConfig.mockReturnValue({
      api: 'openai-completions',
      baseUrl: 'https://tokendance.space/gateway/v1',
      apiKeyEnv: 'TOKENDANCE_API_KEY',
      headers: { 'X-App-URL': 'https://clawx.com.cn' },
    });
    mocks.getAllProviders.mockResolvedValue([tokendance]);
    mocks.listAgentsSnapshot.mockResolvedValue({
      agents: [{ id: 'main', modelRef: 'tokendance/qwen3.8-max' }],
    });

    await syncSavedProviderToRuntime(tokendance, 'td-secret');

    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith(
      'tokendance',
      'qwen3.8-max',
      expect.objectContaining({
        headers: {
          'X-App-URL': 'https://clawx.com.cn',
          'X-Custom': 'kept',
        },
      }),
    );
    expect(mocks.updateSingleAgentModelProvider).toHaveBeenCalledWith(
      'main',
      'tokendance',
      expect.objectContaining({
        headers: {
          'X-App-URL': 'https://clawx.com.cn',
          'X-Custom': 'kept',
        },
      }),
    );
  });

  it('syncs a targeted agent model override to runtime provider registry', async () => {
    mocks.getAllProviders.mockResolvedValue([
      createProvider({
        id: 'ark',
        type: 'ark',
        model: 'doubao-pro',
      }),
    ]);
    mocks.getProviderConfig.mockImplementation((providerType: string) => {
      if (providerType === 'ark') {
        return {
          api: 'openai-completions',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
          apiKeyEnv: 'ARK_API_KEY',
        };
      }
      return {
        api: 'openai-completions',
        baseUrl: 'https://api.moonshot.cn/v1',
        apiKeyEnv: 'MOONSHOT_API_KEY',
      };
    });
    mocks.listAgentsSnapshot.mockResolvedValue({
      agents: [
        {
          id: 'coder',
          modelRef: 'ark/ark-code-latest',
        },
      ],
    });

    await syncAgentModelOverrideToRuntime('coder');

    expect(mocks.updateSingleAgentModelProvider).toHaveBeenCalledWith(
      'coder',
      'ark',
      expect.objectContaining({
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        api: 'openai-completions',
        models: [{ id: 'ark-code-latest', name: 'ark-code-latest', cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
      }),
    );
  });

  it('writes registered context metadata to an agent model entry', async () => {
    const moonshot = createProvider({ model: 'kimi-k3' });
    mocks.getAllProviders.mockResolvedValue([moonshot]);
    mocks.getProviderConfig.mockReturnValue({
      api: 'openai-completions',
      baseUrl: 'https://api.moonshot.cn/v1',
      apiKeyEnv: 'MOONSHOT_API_KEY',
      models: [{
        id: 'kimi-k3',
        name: 'Kimi K3',
        reasoning: true,
        input: ['text', 'image'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1_000_000,
        maxTokens: 131_072,
      }],
    });
    mocks.listAgentsSnapshot.mockResolvedValue({
      agents: [{ id: 'main', modelRef: 'moonshot/kimi-k3' }],
    });

    await syncSavedProviderToRuntime(moonshot, 'sk-test');

    expect(mocks.updateSingleAgentModelProvider).toHaveBeenCalledWith(
      'main',
      'moonshot',
      expect.objectContaining({
        models: [expect.objectContaining({
          id: 'kimi-k3',
          reasoning: true,
          input: ['text', 'image'],
          contextWindow: 1_000_000,
          maxTokens: 131_072,
        })],
      }),
    );
  });

  it('syncs Ollama provider config to runtime without adding model prefix', async () => {
    const ollamaProvider = createProvider({
      id: 'ollamafd',
      type: 'ollama',
      name: 'Ollama',
      model: 'qwen3:30b',
      baseUrl: 'http://localhost:11434/v1',
    });

    mocks.getProviderConfig.mockReturnValue(undefined);
    mocks.getProviderSecret.mockResolvedValue({ type: 'local', apiKey: 'ollama-local' });

    const gateway = createGateway('running');
    await syncSavedProviderToRuntime(ollamaProvider, undefined, gateway as GatewayManager);

    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith(
      'ollama-ollamafd',
      'qwen3:30b',
      expect.objectContaining({
        baseUrl: 'http://localhost:11434/v1',
        api: 'openai-completions',
      }),
    );
    expectNoGatewayLifecycleCalls(gateway);
  });

  it('passes the bare GPT model ID to the agent catalog when selecting a custom default', async () => {
    const id = 'custom-12345678';
    mocks.getProvider.mockResolvedValue(createProvider({
      id, type: 'custom', model: `${id}/gpt-5.5`, baseUrl: 'https://example.com/v1',
    }));
    await syncDefaultProviderToRuntime(id);
    expect(mocks.updateAgentModelProvider).toHaveBeenCalledWith(id, expect.objectContaining({
      api: 'openai-completions',
      models: [expect.objectContaining({ id: 'gpt-5.5' })],
    }));
  });

  it('syncs Ollama as default provider with correct baseUrl and api protocol', async () => {
    const ollamaProvider = createProvider({
      id: 'ollamafd',
      type: 'ollama',
      name: 'Ollama',
      model: 'qwen3:30b',
      baseUrl: 'http://localhost:11434/v1',
    });

    mocks.getProvider.mockResolvedValue(ollamaProvider);
    mocks.getDefaultProvider.mockResolvedValue('ollamafd');
    mocks.getProviderConfig.mockReturnValue(undefined);
    mocks.getApiKey.mockResolvedValue('ollama-local');

    const gateway = createGateway('running');
    await syncDefaultProviderToRuntime('ollamafd', gateway as GatewayManager);

    expect(mocks.setOpenClawDefaultModelWithOverride).toHaveBeenCalledWith(
      'ollama-ollamafd',
      'ollama-ollamafd/qwen3:30b',
      expect.objectContaining({
        baseUrl: 'http://localhost:11434/v1',
        api: 'openai-completions',
      }),
      undefined,
    );
  });
  it('registers an edited Ollama account without changing the native primary', async () => {
    const ollamaProvider = createProvider({
      id: 'ollamafd',
      type: 'ollama',
      name: 'Ollama',
      model: 'qwen3:30b',
      baseUrl: 'http://localhost:11434/v1',
    });

    mocks.getProviderConfig.mockReturnValue(undefined);
    mocks.getProviderSecret.mockResolvedValue({ type: 'local', apiKey: 'ollama-local' });
    mocks.getDefaultProvider.mockResolvedValue('ollamafd');

    const gateway = createGateway('running');
    await syncUpdatedProviderToRuntime(ollamaProvider, undefined, gateway as GatewayManager);

    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith(
      'ollama-ollamafd',
      'qwen3:30b',
      expect.objectContaining({
        baseUrl: 'http://localhost:11434/v1',
        api: 'openai-completions',
      }),
    );
    expect(mocks.setOpenClawDefaultModelWithOverride).not.toHaveBeenCalled();
    // Should NOT call the non-override path
    expect(mocks.setOpenClawDefaultModel).not.toHaveBeenCalled();
    expectNoGatewayLifecycleCalls(gateway);
  });

  it('removes Ollama provider from runtime on delete', async () => {
    const ollamaProvider = createProvider({
      id: 'ollamafd',
      type: 'ollama',
      name: 'Ollama',
      model: 'qwen3:30b',
      baseUrl: 'http://localhost:11434/v1',
    });

    const gateway = createGateway('running');
    await syncDeletedProviderToRuntime(ollamaProvider, 'ollamafd', gateway as GatewayManager);

    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledWith('ollama-ollamafd');
    expect(mocks.removeProviderFromOpenClaw).toHaveBeenCalledWith('ollamafd');
    expectNoGatewayLifecycleCalls(gateway);
  });

  it('does not schedule an independent reload or restart after updating provider config', async () => {
    const gateway = createGateway('running');

    await syncUpdatedProviderToRuntime(createProvider(), undefined, gateway as GatewayManager);

    expectNoGatewayLifecycleCalls(gateway);
  });

  it('preserves native fallbacks during unrelated edits even when the service has saved fallback metadata', async () => {
    await syncUpdatedProviderToRuntime(createProvider({
      fallbackModels: ['kimi-backup'],
      fallbackProviderIds: ['legacy-account'],
    }), undefined);

    expect(mocks.syncProviderConfigToOpenClaw.mock.calls[0][2]).not.toHaveProperty('fallbackEdit');
    expect(mocks.setOpenClawDefaultModel).not.toHaveBeenCalled();
    expect(mocks.setOpenClawDefaultModelWithOverride).not.toHaveBeenCalled();
  });

  it('resolves explicit fallback edits from both current and legacy accounts without setting a primary', async () => {
    const provider = createProvider({
      fallbackModels: [' kimi-backup ', 'moonshot/kimi-backup', 'kimi-secondary'],
      fallbackProviderIds: ['backup', 'other', 'codex', 'missing-account', 'moonshot'],
    });
    mocks.getDefaultProvider.mockResolvedValue(undefined);
    mocks.getAllProviders.mockResolvedValue([
      provider,
      createProvider({ id: 'backup', type: 'custom', model: 'backup-model' }),
    ]);
    mocks.listProviderAccounts.mockResolvedValue([
      { id: 'other', vendorId: 'zai-global', model: 'glm' },
      { id: 'codex', authMode: 'oauth_browser', vendorId: 'openai', model: 'openai-codex/gpt-5' },
    ]);

    await applyProviderFallbackEdit(createProvider({ fallbackModels: ['old'] }), provider, undefined, async () => {});

    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith('moonshot', 'kimi-k2.6', expect.objectContaining({
      fallbackEdit: {
        previous: ['moonshot/old'],
        next: ['moonshot/kimi-backup', 'moonshot/kimi-secondary', 'custom-backup/backup-model', 'zai/glm', 'openai/gpt-5'],
      },
    }));
    expect(mocks.setOpenClawDefaultModel).not.toHaveBeenCalled();
  });

  it('applies an explicit clear even when the account preference refers to another provider', async () => {
    mocks.getDefaultProvider.mockResolvedValue('another-service');
    const provider = createProvider({ id: 'custom-12345678', type: 'custom', model: 'alpha', baseUrl: 'https://example.com/v1' });
    await applyProviderFallbackEdit({ ...provider, fallbackModels: ['beta'] }, { ...provider, fallbackModels: [] }, undefined, async () => {});

    expect(mocks.syncProviderConfigToOpenClaw).toHaveBeenCalledWith('custom-12345678', 'alpha', expect.objectContaining({
      fallbackEdit: { previous: ['custom-12345678/beta'], next: [] },
    }));
    expect(mocks.setOpenClawDefaultModelWithOverride).not.toHaveBeenCalled();
  });
});
