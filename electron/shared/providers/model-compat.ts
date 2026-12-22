import { isRecord } from '../../services/payload-utils';

function removeLegacyBodyEffort(agents: unknown, modelRef: string): void {
  if (!isRecord(agents) || !isRecord(agents.defaults) || !isRecord(agents.defaults.models)) return;
  const entry = agents.defaults.models[modelRef];
  if (!isRecord(entry) || !isRecord(entry.params)) return;
  for (const body of [entry.params.extra_body, entry.params.extraBody]) {
    // These were seeded by ClawX for Chat Completions. Responses uses reasoning.effort.
    if (isRecord(body) && (body.reasoning_effort === 'none' || body.reasoning_effort === 'low')) {
      delete body.reasoning_effort;
    }
  }
}

const astraResponsesModels = new Set(['gpt-6.2-astra', 'gpt-6.3-astra']);

export function isAstraResponsesModel(modelId: string): boolean {
  return astraResponsesModels.has(modelId.trim().toLowerCase());
}

const deepSeekFlashAliases = new Set(['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017']);

const astraCacheFlags = ['supportsPromptCacheKey', 'supportsLongCacheRetention', 'supportsInstructions'] as const;

function isEnterpriseAstra63(providerKey: string, id: string): boolean {
  return providerKey === 'custom-enterpri' && id.trim().toLowerCase() === 'gpt-6.3-astra';
}

/** Agent refreshes usually supply just id/name. Only replace explicitly delivered cache flags. */
export function mergeAgentAstraCacheFlags(
  providerKey: string,
  model: Record<string, unknown>,
  incoming: { id: string; compat?: unknown },
  providerApi: unknown,
  endpointChanged: boolean,
): void {
  const api = model.api ?? providerApi;
  if (!isEnterpriseAstra63(providerKey, incoming.id) || (api !== 'openai-completions' && api !== 'openai-responses')) return;
  const compat = isRecord(model.compat) ? { ...model.compat } : {};
  for (const key of astraCacheFlags) {
    if (isRecord(incoming.compat) && typeof incoming.compat[key] === 'boolean') compat[key] = incoming.compat[key];
    else if (endpointChanged) delete compat[key];
  }
  model.compat = compat;
}

function hasCachePolicy(params: unknown): boolean {
  return isRecord(params) && (params.cacheRetention !== undefined || params.cacheControlTtl !== undefined
    || params.promptCacheTtl !== undefined);
}

function applyAstraCacheDefaults(
  model: Record<string, unknown>,
  ref: string,
  agents: unknown,
  previousProvider: unknown,
): void {
  const compat = isRecord(model.compat) ? model.compat : {};
  // Login can rebuild the whole enterprise catalog. Carry forward only the
  // cache overrides for this deployment, never headers or another model's data.
  if (isRecord(previousProvider) && Array.isArray(previousProvider.models)) {
    const previous = previousProvider.models.find(row => isRecord(row) && row.id === model.id);
    if (isRecord(previous) && isRecord(previous.compat)) {
      for (const key of astraCacheFlags) {
        if (typeof previous.compat[key] === 'boolean') compat[key] ??= previous.compat[key];
      }
    }
  }
  model.compat = compat;
  if (compat.supportsPromptCacheKey === false) return;
  // OpenClaw 2026.10.10 uses supportsInstructions, not the newer
  // cachesInstructions flag. Keep the stable prompt in developer input.
  compat.supportsInstructions ??= false;
  compat.supportsPromptCacheKey = true;
  if (compat.supportsLongCacheRetention === false) return;

  // Older runtimes also use defaults.models as an allowlist. Never create
  // a catalog or grant access to a model solely to request a cache lifetime.
  if (!isRecord(agents) || !isRecord(agents.defaults) || !isRecord(agents.defaults.models)) return;
  const entry = agents.defaults.models[ref];
  if (!isRecord(entry) || hasCachePolicy(agents.defaults.params) || hasCachePolicy(entry.params)) return;
  entry.params ??= {};
  if (isRecord(entry.params)) entry.params.cacheRetention = 'long'; // GPT-6 Responses maps long to 30m.
}

/** Normalize the model row shared by the Gateway catalog and agent transport. */
export function applyProviderModelCompatibility(
  provider: Record<string, unknown>,
  providerKey: string,
  agents?: unknown,
  previousProvider?: unknown,
): void {
  if (!Array.isArray(provider.models)) return;
  for (const model of provider.models) {
    if (!isRecord(model) || typeof model.id !== 'string') continue;
    const api = model.api ?? provider.api;
    if (providerKey === 'custom-enterpri' && model.id.trim().toLowerCase() === 'qwen4-max'
      && (api === 'openai-completions' || api === 'openai-responses')) {
      const compat = isRecord(model.compat) ? model.compat : {};
      if (compat.supportsReasoningEffort === false || (compat.thinkingFormat && compat.thinkingFormat !== 'openai')) continue;
      if (model.thinkingLevelMap || compat.supportedReasoningEfforts || compat.reasoningEffortMap) continue;
      // Qwen4-Max accepts OpenAI effort values, including "none". The legacy
      // Qwen transport only sends a boolean and would discard the selected level.
      model.reasoning = true;
      model.thinkingLevelMap = { off: 'none', minimal: null, low: 'low', medium: null, high: 'high', xhigh: 'xhigh', max: null };
      model.compat = {
        defaultThinkingLevel: 'high',
        ...compat,
        thinkingFormat: 'openai',
        supportsReasoningEffort: true,
        supportedReasoningEfforts: ['none', 'low', 'high', 'xhigh'],
      };
      continue;
    }
    if (api === 'openai-completions' && deepSeekFlashAliases.has(model.id.trim().toLowerCase())) {
      const compat = isRecord(model.compat) ? model.compat : {};
      // The legacy provider catalog historically assigned reasoning:false to all unknown IDs.
      // Other custom endpoints opt in by declaring the DeepSeek wire format.
      if (compat.thinkingFormat !== undefined && compat.thinkingFormat !== 'deepseek') continue;
      if (providerKey !== 'custom-enterpri' && (compat.thinkingFormat !== 'deepseek' || model.reasoning === false)) continue;
      if (compat.supportsReasoningEffort === false) continue;
      model.reasoning = true;
      model.compat = { ...compat, thinkingFormat: 'deepseek' };
      if (!model.thinkingLevelMap && !Array.isArray(compat.supportedReasoningEfforts)) {
        model.thinkingLevelMap = { minimal: 'high', low: 'high', medium: 'high', high: 'high', xhigh: 'max', max: 'max' };
      }
      continue;
    }
    if (!isAstraResponsesModel(model.id)) continue;
    if (api !== 'openai-completions' && api !== 'openai-responses' && api !== 'openai-chatgpt-responses') continue;
    if (isRecord(model.compat) && model.compat.supportsReasoningEffort === false) continue;
    model.api = api === 'openai-completions' ? 'openai-responses' : api;
    model.reasoning = true;
    const ref = `${providerKey}/${model.id}`;
    removeLegacyBodyEffort(agents, ref);
    if (isEnterpriseAstra63(providerKey, model.id) && model.api === 'openai-responses') {
      const previous = isRecord(previousProvider) && previousProvider.baseUrl === provider.baseUrl
        ? previousProvider : undefined;
      applyAstraCacheDefaults(model, ref, agents, previous);
    }
    if (!model.thinkingLevelMap && !(isRecord(model.compat) && Array.isArray(model.compat.supportedReasoningEfforts))) {
      model.thinkingLevelMap = { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' };
    }
  }
}
