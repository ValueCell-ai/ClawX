import { isRecord } from '../../services/payload-utils';
import { CLAWX_OPENAI_IMAGE_PROVIDER_KEY } from '../../utils/openclaw-image-relay-constants';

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

export function isGptModel(modelId: string): boolean {
  return modelId.trim().toLowerCase().startsWith('gpt');
}

const astraReasoningModels = new Set(['gpt-6.2-astra', 'gpt-6.3-astra']);
const deepSeekFlashAliases = new Set(['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017']);

/** Normalize the model row shared by the Gateway catalog and agent transport. */
export function applyProviderModelCompatibility(
  provider: Record<string, unknown>,
  providerKey: string,
  agents?: unknown,
): void {
  if (providerKey === CLAWX_OPENAI_IMAGE_PROVIDER_KEY || !Array.isArray(provider.models)) return;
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
    if (!isGptModel(model.id)) continue;
    if (api !== 'openai-completions' && api !== 'openai-responses' && api !== 'openai-chatgpt-responses') continue;

    // Routing is independent of whether a deployment supports reasoning.
    if (api === 'openai-completions') model.api = 'openai-responses';
    const hasAstraProfile = astraReasoningModels.has(model.id.trim().toLowerCase());
    if (hasAstraProfile || (providerKey.startsWith('custom-') && /astra/i.test(model.id))) {
      removeLegacyBodyEffort(agents, `${providerKey}/${model.id}`);
    }
    if (!hasAstraProfile) continue;
    if (isRecord(model.compat) && model.compat.supportsReasoningEffort === false) continue;
    model.reasoning = true;
    if (!model.thinkingLevelMap && !(isRecord(model.compat) && Array.isArray(model.compat.supportedReasoningEfforts))) {
      model.thinkingLevelMap = { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' };
    }
  }
}
