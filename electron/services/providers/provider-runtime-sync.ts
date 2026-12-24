import { normalizeModelIdForRuntimeProvider } from '../../../shared/model-id';
import type { GatewayManager } from '../../gateway/manager';
import { getProviderAccount, listProviderAccounts, providerAccountToConfig, withProviderAccountRollback } from './provider-store';
import { reloadOpenClawSecretsIfRunning } from '../../gateway/config-delivery';
import { miniMaxAuthMode } from './minimax-auth';
import { getProviderSecret } from '../secrets/secret-store';
import type { ProviderConfig } from '../../utils/secure-storage';
import { getAllProviders, getApiKey, getProvider } from '../../utils/secure-storage';
import { getProviderConfig, getProviderDefaultModel } from '../../utils/provider-registry';
import {
  checkProviderFallbackOwner,
  publishWithProviderKey,
  ensureAnthropicMessagesModelMaxTokens,
  ensureOpenClawProviderAgentRuntimePins,
  migrateAllAgentAuthProfilesToSqlite,
  pruneInvalidApiProviderEntries,
  removeProviderFromOpenClaw,
  removeProviderKeyFromOpenClaw,
  saveOAuthTokenToOpenClaw,
  saveProviderKeyToOpenClaw,
  OPENAI_CODEX_OAUTH_PROVIDER_CONFIG,
  setOpenClawDefaultModel,
  setOpenClawDefaultModelWithOverride,
  syncProviderConfigToOpenClaw,
  type ServiceFallbackEdit,
  updateAgentModelProvider,
  updateSingleAgentModelProvider,
  getProviderApiKeyFromOpenClaw,
} from '../../utils/openclaw-auth';
import {
  piAiModelsJsonModelEntry,
  type PiAiModelCostRates,
} from '../../shared/pi-ai-model-cost';
import { logger } from '../../utils/logger';
import { listAgentsSnapshot } from '../../utils/agent-config';
import { inferKnownModelContextWindow } from '../../shared/providers/model-capabilities';

/** OpenClaw Codex OAuth hooks only apply to the canonical `openai` provider id. */
const OPENAI_OAUTH_RUNTIME_PROVIDER = 'openai';
const OPENAI_OAUTH_DEFAULT_MODEL_REF = `${OPENAI_OAUTH_RUNTIME_PROVIDER}/gpt-5.6-sol`;

/**
 * Provider types that are not in the built-in provider registry (no `providerConfig.api`).
 * They require explicit api-protocol defaulting to `openai-completions`.
 */
function isUnregisteredProviderType(type: string): boolean {
  return type === 'custom' || type === 'ollama';
}

type RuntimeProviderSyncContext = {
  runtimeProviderKey: string;
  meta: ReturnType<typeof getProviderConfig>;
  api: string;
  openAiOAuth: boolean;
  miniMaxOAuth: boolean;
};

function normalizeProviderBaseUrl(
  config: ProviderConfig,
  baseUrl?: string,
  apiProtocol?: string,
): string | undefined {
  if (!baseUrl) {
    return undefined;
  }

  const normalized = baseUrl.trim().replace(/\/+$/, '');

  if (config.type === 'minimax-portal' || config.type === 'minimax-portal-cn') {
    return normalized.replace(/\/v1$/, '').replace(/\/anthropic$/, '').replace(/\/$/, '') + '/anthropic';
  }

  if (isUnregisteredProviderType(config.type)) {
    const protocol = apiProtocol || config.apiProtocol || 'openai-completions';
    if (protocol === 'openai-responses') {
      return normalized.replace(/\/responses?$/i, '');
    }
    if (protocol === 'openai-completions') {
      return normalized.replace(/\/chat\/completions$/i, '');
    }
    if (protocol === 'anthropic-messages') {
      return normalized.replace(/\/v1\/messages$/i, '').replace(/\/messages$/i, '');
    }
  }

  return normalized;
}

function resolveProviderHeaders(
  config: ProviderConfig,
  meta: ReturnType<typeof getProviderConfig>,
): Record<string, string> | undefined {
  const headers = { ...(meta?.headers ?? {}), ...(config.headers ?? {}) };
  if (config.type === 'tokendance') {
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === 'x-app-url') delete headers[name];
    }
    headers['X-App-URL'] = 'https://clawx.com.cn';
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

function shouldUseExplicitDefaultOverride(config: ProviderConfig, runtimeProviderKey: string): boolean {
  return Boolean(config.baseUrl || config.apiProtocol || runtimeProviderKey !== config.type);
}

export function getOpenClawProviderKey(type: string, providerId: string): string {
  if (isUnregisteredProviderType(type)) {
    // If the providerId is already a runtime key (e.g. re-seeded from openclaw.json
    // as "custom-XXXXXXXX"), return it directly to avoid double-hashing.
    const prefix = `${type}-`;
    if (providerId.startsWith(prefix)) {
      const tail = providerId.slice(prefix.length);
      if (tail.length === 8 && !tail.includes('-')) {
        return providerId;
      }
    }
    const suffix = providerId.replace(/-/g, '').slice(0, 8);
    return `${type}-${suffix}`;
  }
  if (type === 'minimax-portal-cn') {
    return 'minimax-portal';
  }
  // OpenClaw Z.AI provider key is always `zai` (Global UI vendor aliases here).
  if (type === 'zai-global') {
    return 'zai';
  }
  return type;
}

async function resolveRuntimeProviderKey(config: ProviderConfig): Promise<string> {
  const account = await getProviderAccount(config.id);
  if (account?.authMode === 'oauth_browser' && config.type === 'openai') {
    return OPENAI_OAUTH_RUNTIME_PROVIDER;
  }
  return getOpenClawProviderKey(config.type, config.id);
}

async function getBrowserOAuthRuntimeProvider(config: ProviderConfig): Promise<string | null> {
  const account = await getProviderAccount(config.id);
  if (account?.authMode !== 'oauth_browser') {
    return null;
  }

  const secret = await getProviderSecret(config.id);
  if (secret?.type !== 'oauth') {
    return null;
  }

  if (config.type === 'openai') {
    return OPENAI_OAUTH_RUNTIME_PROVIDER;
  }
  return null;
}

export function getProviderModelRef(config: ProviderConfig): string | undefined {
  const providerKey = getOpenClawProviderKey(config.type, config.id);

  const id = normalizeModelIdForRuntimeProvider(config.model || getProviderDefaultModel(config.type), providerKey);
  return id ? `${providerKey}/${id}` : undefined;
}

function getProviderFallbackModelRefs(config: ProviderConfig, providerMap: Map<string, ProviderConfig>): string[] {
  const seen = new Set<string>();
  const results: string[] = [];
  const providerKey = getOpenClawProviderKey(config.type, config.id);

  for (const fallbackModel of config.fallbackModels ?? []) {
    const normalizedModel = normalizeModelIdForRuntimeProvider(fallbackModel, providerKey);
    if (!normalizedModel) continue;
    const modelRef = `${providerKey}/${normalizedModel}`;

    if (seen.has(modelRef)) continue;
    seen.add(modelRef);
    results.push(modelRef);
  }

  for (const fallbackId of config.fallbackProviderIds ?? []) {
    if (!fallbackId || fallbackId === config.id) continue;

    const fallbackProvider = providerMap.get(fallbackId);
    if (!fallbackProvider) continue;

    const modelRef = getProviderModelRef(fallbackProvider);
    if (!modelRef || seen.has(modelRef)) continue;

    seen.add(modelRef);
    results.push(modelRef);
  }

  return results;
}

export async function syncProviderApiKeyToRuntime(
  providerType: string,
  providerId: string,
  apiKey: string,
): Promise<void> {
  const ock = getOpenClawProviderKey(providerType, providerId);
  await saveProviderKeyToOpenClaw(ock, apiKey);
}

export async function syncAllProviderAuthToRuntime(): Promise<void> {
  await migrateAllAgentAuthProfilesToSqlite();
  const accounts = await listProviderAccounts();
  for (const account of accounts) {
    const runtimeProviderKey = await resolveRuntimeProviderKey({
      id: account.id,
      name: account.label,
      type: account.vendorId,
      baseUrl: account.baseUrl,
      model: account.model,
      fallbackModels: account.fallbackModels,
      fallbackProviderIds: account.fallbackAccountIds,
      enabled: account.enabled,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    });

    const secret = await getProviderSecret(account.id);
    if (!secret) {
      continue;
    }

    if (secret.type === 'api_key') {
      await saveProviderKeyToOpenClaw(runtimeProviderKey, secret.apiKey);
      continue;
    }

    if (secret.type === 'local' && secret.apiKey) {
      await saveProviderKeyToOpenClaw(runtimeProviderKey, secret.apiKey);
      continue;
    }

    if (secret.type === 'oauth') {
      await saveOAuthTokenToOpenClaw(runtimeProviderKey, {
        access: secret.accessToken,
        refresh: secret.refreshToken,
        expires: secret.expiresAt,
        email: secret.email,
        projectId: secret.subject,
      });
    }
  }
}

async function syncProviderSecretToRuntime(
  config: ProviderConfig,
  runtimeProviderKey: string,
  apiKey: string | undefined,
): Promise<void> {
  if (apiKey !== undefined) {
    const trimmedKey = apiKey.trim();
    if (trimmedKey) {
      await saveProviderKeyToOpenClaw(runtimeProviderKey, trimmedKey);
    } else {
      // Clearing a key must leave the provider and its fallback policy intact.
      await removeProviderKeyFromOpenClaw(runtimeProviderKey);
    }
    return;
  }

  const secret = await getProviderSecret(config.id);
  if (secret?.type === 'api_key') {
    await saveProviderKeyToOpenClaw(runtimeProviderKey, secret.apiKey);
    return;
  }

  if (secret?.type === 'oauth') {
    await saveOAuthTokenToOpenClaw(runtimeProviderKey, {
      access: secret.accessToken,
      refresh: secret.refreshToken,
      expires: secret.expiresAt,
      email: secret.email,
      projectId: secret.subject,
    });
    return;
  }

  if (secret?.type === 'local' && secret.apiKey) {
    await saveProviderKeyToOpenClaw(runtimeProviderKey, secret.apiKey);
  }
}

async function resolveRuntimeSyncContext(config: ProviderConfig, apiKey?: string): Promise<RuntimeProviderSyncContext | null> {
  const account = await getProviderAccount(config.id);
  const runtimeProviderKey = getOpenClawProviderKey(config.type, config.id);
  const openAiOAuth = runtimeProviderKey === OPENAI_OAUTH_RUNTIME_PROVIDER && account?.authMode === 'oauth_browser';
  const miniMaxOAuth = runtimeProviderKey === 'minimax-portal'
    && await miniMaxAuthMode(config.id, account?.authMode, apiKey) === 'oauth_device';
  const meta = getProviderConfig(config.type);
  const api = openAiOAuth
    ? OPENAI_CODEX_OAUTH_PROVIDER_CONFIG.api
    : config.apiProtocol || (isUnregisteredProviderType(config.type) ? 'openai-completions' : meta?.api);
  if (!api) return null;

  return { runtimeProviderKey, meta, api, openAiOAuth, miniMaxOAuth };
}

async function syncRuntimeProviderConfig(
  config: ProviderConfig,
  context: RuntimeProviderSyncContext,
  fallbackEdit?: ServiceFallbackEdit,
): Promise<void> {
  const modelId = normalizeModelIdForRuntimeProvider(config.model, context.runtimeProviderKey) || undefined;
  await syncProviderConfigToOpenClaw(context.runtimeProviderKey, modelId, {
    baseUrl: context.openAiOAuth
      ? OPENAI_CODEX_OAUTH_PROVIDER_CONFIG.baseUrl
      : normalizeProviderBaseUrl(config, config.baseUrl || context.meta?.baseUrl, context.api),
    api: context.api,
    apiKeyEnv: context.openAiOAuth ? undefined : context.miniMaxOAuth ? 'minimax-oauth' : context.meta?.apiKeyEnv,
    authHeader: context.miniMaxOAuth || undefined,
    headers: resolveProviderHeaders(config, context.meta),
    ...(fallbackEdit ? { fallbackEdit } : {}),
  });
}

async function syncCustomProviderAgentModel(
  config: ProviderConfig,
  runtimeProviderKey: string,
  apiKey: string | undefined,
): Promise<void> {
  if (!isUnregisteredProviderType(config.type)) {
    return;
  }

  const resolvedKey = apiKey !== undefined ? (apiKey.trim() || null) : await getApiKey(config.id);
  if (!resolvedKey || !config.baseUrl) {
    return;
  }

  const modelId = normalizeModelIdForRuntimeProvider(config.model, runtimeProviderKey);
  await updateAgentModelProvider(runtimeProviderKey, {
    baseUrl: normalizeProviderBaseUrl(config, config.baseUrl, config.apiProtocol || 'openai-completions'),
    api: config.apiProtocol || 'openai-completions',
    models: modelId ? [piAiModelsJsonModelEntry(modelId)] : [],
    apiKey: resolvedKey,
  });
}

async function removeDeletedProviderFromOpenClaw(
  provider: ProviderConfig,
  providerId: string,
  runtimeProviderKey?: string,
): Promise<void> {
  const keys = new Set<string>();
  if (runtimeProviderKey) {
    keys.add(runtimeProviderKey);
  } else {
    keys.add(await resolveRuntimeProviderKey({ ...provider, id: providerId }));
  }
  keys.add(providerId);

  for (const key of keys) {
    await removeProviderFromOpenClaw(key);
  }

  // Legacy Codex OAuth used runtime key openai-codex; cleanup may leave a bare
  // models.providers.openai entry behind. Drop that slot when no API key credentials remain.
  if (runtimeProviderKey === OPENAI_OAUTH_RUNTIME_PROVIDER || runtimeProviderKey === 'openai-codex') {
    const openClawKey = await getProviderApiKeyFromOpenClaw('openai');
    if (openClawKey) {
      return;
    }
    const storeAccounts = await listProviderAccounts();
    for (const account of storeAccounts) {
      if (account.vendorId !== 'openai' || account.authMode === 'oauth_browser') {
        continue;
      }
      const apiKey = await getApiKey(account.id);
      if (apiKey) {
        return;
      }
    }
    await removeProviderFromOpenClaw('openai');
  }
}

function parseModelRef(modelRef: string): { providerKey: string; modelId: string } | null {
  const trimmed = modelRef.trim();
  const separatorIndex = trimmed.indexOf('/');
  if (separatorIndex <= 0 || separatorIndex >= trimmed.length - 1) {
    return null;
  }

  return {
    providerKey: trimmed.slice(0, separatorIndex),
    modelId: trimmed.slice(separatorIndex + 1),
  };
}

async function buildRuntimeProviderConfigMap(): Promise<Map<string, ProviderConfig>> {
  const configs = await getAllProviders();
  const runtimeMap = new Map<string, ProviderConfig>();

  for (const config of configs) {
    const runtimeKey = await resolveRuntimeProviderKey(config);
    runtimeMap.set(runtimeKey, config);
  }

  return runtimeMap;
}

async function buildAgentModelProviderEntry(
  config: ProviderConfig,
  modelId: string,
): Promise<{
  baseUrl?: string;
  api?: string;
  models?: Array<Record<string, unknown> & { id: string; name: string; cost: PiAiModelCostRates }>;
  apiKey?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
} | null> {
  const meta = getProviderConfig(config.type);
  const api = config.apiProtocol || (isUnregisteredProviderType(config.type) ? 'openai-completions' : meta?.api);
  const baseUrl = normalizeProviderBaseUrl(config, config.baseUrl || meta?.baseUrl, api);
  if (!api || !baseUrl) {
    return null;
  }

  let apiKey: string | undefined;
  let authHeader: boolean | undefined;

  if (isUnregisteredProviderType(config.type)) {
    apiKey = (await getApiKey(config.id)) || undefined;
  } else if (config.type === 'minimax-portal' || config.type === 'minimax-portal-cn') {
    const account = await getProviderAccount(config.id);
    authHeader = await miniMaxAuthMode(config.id, account?.authMode) === 'oauth_device';
    apiKey = authHeader ? 'minimax-oauth' : (await getApiKey(config.id)) || meta?.apiKeyEnv;
  }

  const registeredModel = meta?.models?.find((model) => model.id === modelId);
  const model: Record<string, unknown> & {
    id: string;
    name: string;
    cost: PiAiModelCostRates;
  } = {
    ...piAiModelsJsonModelEntry(modelId, registeredModel?.name ?? modelId),
    ...(registeredModel ? { ...registeredModel } : {}),
  };
  if (!isUnregisteredProviderType(config.type)
    && typeof registeredModel?.contextTokens !== 'number'
    && typeof registeredModel?.contextWindow !== 'number') {
    const contextWindow = inferKnownModelContextWindow(modelId, {
      providerKey: getOpenClawProviderKey(config.type, config.id),
      apiProtocol: api,
    });
    if (contextWindow !== undefined) {
      model.contextWindow = contextWindow;
    }
  }

  return {
    baseUrl,
    api,
    models: [model],
    apiKey,
    headers: resolveProviderHeaders(config, meta),
    authHeader,
  };
}

async function syncAgentModelsToRuntime(agentIds?: Set<string>, edited?: ProviderConfig): Promise<void> {
  const snapshot = await listAgentsSnapshot();
  const runtimeProviderConfigs = await buildRuntimeProviderConfigMap();
  // A legacy providers map can mask the newly committed account.
  if (edited) runtimeProviderConfigs.set(getOpenClawProviderKey(edited.type, edited.id), edited);

  const targets = snapshot.agents.filter((agent) => {
    if (!agent.modelRef) return false;
    if (!agentIds) return true;
    return agentIds.has(agent.id);
  });

  for (const agent of targets) {
    const parsed = parseModelRef(agent.modelRef || '');
    if (!parsed) {
      continue;
    }

    const providerConfig = runtimeProviderConfigs.get(parsed.providerKey);
    if (!providerConfig) {
      logger.warn(
        `[provider-runtime] No provider account mapped to runtime key "${parsed.providerKey}" for agent "${agent.id}"`,
      );
      continue;
    }

    const entry = await buildAgentModelProviderEntry(providerConfig, parsed.modelId);
    if (!entry) {
      continue;
    }

    await updateSingleAgentModelProvider(agent.id, parsed.providerKey, entry);
  }
}

export async function syncAgentModelOverrideToRuntime(agentId: string): Promise<void> {
  await syncAgentModelsToRuntime(new Set([agentId]));
}

/** Stage the account and key first. Only publish the new endpoint and chain together. */
export async function applyProviderFallbackEdit<T>(
  previous: ProviderConfig,
  config: ProviderConfig,
  apiKey: string | undefined,
  persist: () => Promise<T>,
): Promise<T> {
  const context = await resolveRuntimeSyncContext(config, apiKey);
  if (!context) throw new Error('FALLBACK_SCOPE_CHANGED');
  await checkProviderFallbackOwner(context.runtimeProviderKey);
  const providers = new Map((await getAllProviders()).map(provider => [provider.id, provider]));
  for (const account of await listProviderAccounts()) {
    providers.set(account.id, providerAccountToConfig(account));
  }
  const edit = {
    previous: getProviderFallbackModelRefs(previous, providers),
    next: getProviderFallbackModelRefs(config, providers),
  };
  const saved = await withProviderAccountRollback(config.id, persist, () =>
    publishWithProviderKey(context.runtimeProviderKey, apiKey, () =>
      syncRuntimeProviderConfig(config, context, edit)));
  // The native config has committed. Never restore old credentials against it,
  // even if a derived model file or the running Gateway needs a retry.
  await syncCustomProviderAgentModel(config, context.runtimeProviderKey, apiKey);
  await syncAgentModelsToRuntime(undefined, config);
  if (apiKey !== undefined) await reloadOpenClawSecretsIfRunning();
  return saved;
}

export async function syncUpdatedProviderToRuntime(
  config: ProviderConfig,
  apiKey: string | undefined,
  _gatewayManager?: GatewayManager,
): Promise<void> {
  const context = await resolveRuntimeSyncContext(config, apiKey);
  if (!context) return;
  await syncProviderSecretToRuntime(config, context.runtimeProviderKey, apiKey);
  await syncRuntimeProviderConfig(config, context);
  await syncCustomProviderAgentModel(config, context.runtimeProviderKey, apiKey);
  await syncAgentModelsToRuntime(undefined, config);
}

export const syncSavedProviderToRuntime = syncUpdatedProviderToRuntime;

export async function syncDeletedProviderToRuntime(
  provider: ProviderConfig | null,
  providerId: string,
  _gatewayManager?: GatewayManager,
  runtimeProviderKey?: string,
): Promise<void> {
  if (!provider?.type) {
    return;
  }

  const ock = runtimeProviderKey ?? await resolveRuntimeProviderKey({ ...provider, id: providerId });
  await removeDeletedProviderFromOpenClaw(provider, providerId, ock);

}

export async function syncDeletedProviderApiKeyToRuntime(
  provider: ProviderConfig | null,
  providerId: string,
  runtimeProviderKey?: string,
): Promise<void> {
  if (!provider?.type) {
    return;
  }

  const ock = runtimeProviderKey ?? await resolveRuntimeProviderKey({ ...provider, id: providerId });
  await removeProviderKeyFromOpenClaw(ock);
}

export async function syncDefaultProviderToRuntime(
  providerId: string,
  _gatewayManager?: GatewayManager,
  selectedModelId?: string,
): Promise<void> {
  let provider = await getProvider(providerId);
  if (!provider) {
    throw new Error(`Provider not found: ${providerId}`);
  }
  if (selectedModelId !== undefined) {
    const model = normalizeModelIdForRuntimeProvider(selectedModelId, await resolveRuntimeProviderKey(provider));
    if (!model) throw new Error('No model selected');
    provider = { ...provider, model };
  }
  if (!provider.model && isUnregisteredProviderType(provider.type)) {
    const account = await getProviderAccount(providerId);
    const selected = account?.metadata?.customModels?.find(id => id.trim());
    if (!selected) throw new Error('No configured model for this service');
    provider = { ...provider, model: selected };
  }

  // Self-heal: opportunistically remove any pre-existing models.providers
  // entries with an invalid `api` field so a switch to a healthy provider
  // can rescue the user from a previously broken config (e.g. the historical
  // openrouter `api: 'openrouter'` bug).  Covers both OAuth and non-OAuth
  // branches below.
  try {
    const removed = await pruneInvalidApiProviderEntries();
    if (removed.length > 0) {
      logger.warn(
        `[provider-runtime] Pruned invalid models.providers entries before switch: ${removed.join(', ')}`,
      );
    }
  } catch (err) {
    logger.warn('[provider-runtime] Failed to prune invalid provider entries before switch:', err);
  }

  // Self-heal: pin the embedded agent runtime for legacy OpenAI provider entries
  // (`openai`, `openai-codex`) that would otherwise be auto-routed to the
  // unbundled `codex` harness. Running this before every default-provider switch
  // repairs on-disk config written by earlier ClawX builds.
  try {
    const pinned = await ensureOpenClawProviderAgentRuntimePins();
    if (pinned.length > 0) {
      logger.warn(
        `[provider-runtime] Pinned embedded agent runtime for models.providers entries before switch: ${pinned.join(', ')}`,
      );
    }
  } catch (err) {
    logger.warn('[provider-runtime] Failed to pin embedded agent runtime for provider entries before switch:', err);
  }

  try {
    const healed = await ensureAnthropicMessagesModelMaxTokens();
    if (healed.length > 0) {
      logger.warn(
        `[provider-runtime] Ensured anthropic-messages maxTokens for models.providers entries before switch: ${healed.join(', ')}`,
      );
    }
  } catch (err) {
    logger.warn('[provider-runtime] Failed to ensure anthropic-messages maxTokens before switch:', err);
  }

  const ock = await resolveRuntimeProviderKey(provider);
  const providerKey = await getApiKey(providerId);
  const fallbackModels = undefined;
  const browserOAuthRuntimeProvider = await getBrowserOAuthRuntimeProvider(provider);
  const isOAuthProvider = Boolean(browserOAuthRuntimeProvider) || (ock === 'minimax-portal'
    && await miniMaxAuthMode(providerId, (await getProviderAccount(providerId))?.authMode) === 'oauth_device');

  if (!isOAuthProvider) {
    const model = normalizeModelIdForRuntimeProvider(provider.model, ock);
    const modelOverride = model ? `${ock}/${model}` : undefined;

    if (isUnregisteredProviderType(provider.type)) {
      await setOpenClawDefaultModelWithOverride(ock, modelOverride, {
        baseUrl: normalizeProviderBaseUrl(provider, provider.baseUrl, provider.apiProtocol || 'openai-completions'),
        api: provider.apiProtocol || 'openai-completions',
        headers: provider.headers,
      }, fallbackModels);
    } else if (shouldUseExplicitDefaultOverride(provider, ock)) {
      await setOpenClawDefaultModelWithOverride(ock, modelOverride, {
        baseUrl: normalizeProviderBaseUrl(
          provider,
          provider.baseUrl || getProviderConfig(provider.type)?.baseUrl,
          provider.apiProtocol || getProviderConfig(provider.type)?.api,
        ),
        api: provider.apiProtocol || getProviderConfig(provider.type)?.api,
        apiKeyEnv: getProviderConfig(provider.type)?.apiKeyEnv,
        headers: resolveProviderHeaders(provider, getProviderConfig(provider.type)),
      }, fallbackModels);
    } else {
      await setOpenClawDefaultModel(ock, modelOverride, fallbackModels);
    }

    if (providerKey) {
      await saveProviderKeyToOpenClaw(ock, providerKey);
    }
  } else {
    if (browserOAuthRuntimeProvider) {
      const secret = await getProviderSecret(provider.id);
      if (secret?.type === 'oauth') {
        await saveOAuthTokenToOpenClaw(browserOAuthRuntimeProvider, {
          access: secret.accessToken,
          refresh: secret.refreshToken,
          expires: secret.expiresAt,
          email: secret.email,
          projectId: secret.subject,
          accountId: secret.subject,
        });
      }

      const model = normalizeModelIdForRuntimeProvider(provider.model, browserOAuthRuntimeProvider);
      const modelOverride = model ? `${browserOAuthRuntimeProvider}/${model}` : OPENAI_OAUTH_DEFAULT_MODEL_REF;

      await setOpenClawDefaultModelWithOverride(
        browserOAuthRuntimeProvider,
        modelOverride,
        {
          baseUrl: OPENAI_CODEX_OAUTH_PROVIDER_CONFIG.baseUrl,
          api: OPENAI_CODEX_OAUTH_PROVIDER_CONFIG.api,
        },
        fallbackModels,
      );
      logger.info(`Configured openclaw.json for browser OAuth provider "${provider.id}"`);
      await syncAgentModelsToRuntime();
      return;
    }

    const defaultBaseUrl = provider.type === 'minimax-portal'
      ? 'https://api.minimax.io/anthropic'
      : 'https://api.minimaxi.com/anthropic';
    const api = 'anthropic-messages' as const;

    let baseUrl = provider.baseUrl || defaultBaseUrl;
    if (baseUrl) {
      baseUrl = baseUrl.replace(/\/v1$/, '').replace(/\/anthropic$/, '').replace(/\/$/, '') + '/anthropic';
    }

    const targetProviderKey = 'minimax-portal';

    await setOpenClawDefaultModelWithOverride(targetProviderKey, getProviderModelRef(provider), {
      baseUrl,
      api,
      authHeader: targetProviderKey === 'minimax-portal' ? true : undefined,
      apiKeyEnv: targetProviderKey === 'minimax-portal' ? 'minimax-oauth' : 'qwen-oauth',
    }, fallbackModels);

    logger.info(`Configured openclaw.json for OAuth provider "${provider.type}"`);

    const defaultModelId = provider.model?.split('/').pop();
    await updateAgentModelProvider(targetProviderKey, {
      baseUrl,
      api,
      authHeader: targetProviderKey === 'minimax-portal' ? true : undefined,
      apiKey: targetProviderKey === 'minimax-portal' ? 'minimax-oauth' : 'qwen-oauth',
      models: defaultModelId ? [piAiModelsJsonModelEntry(defaultModelId)] : [],
    });
  }

  if (
    isUnregisteredProviderType(provider.type) &&
    providerKey &&
    provider.baseUrl
  ) {
    const modelId = normalizeModelIdForRuntimeProvider(provider.model, ock);
    await updateAgentModelProvider(ock, {
      baseUrl: normalizeProviderBaseUrl(provider, provider.baseUrl, provider.apiProtocol || 'openai-completions'),
      api: provider.apiProtocol || 'openai-completions',
      models: modelId ? [piAiModelsJsonModelEntry(modelId)] : [],
      apiKey: providerKey,
    });
  }

  await syncAgentModelsToRuntime();

}
