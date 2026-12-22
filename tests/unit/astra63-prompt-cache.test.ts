// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { applyProviderModelCompatibility } from '@electron/shared/providers/model-compat';

const requireRuntime = createRequire(import.meta.url);
const dist = join(process.cwd(), 'node_modules/openclaw/dist');
const enterprise = 'custom-enterpri';
const astra = 'gpt-6.3-astra';
let home: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'clawx-astra-cache-'));
  vi.stubEnv('OPENCLAW_HOME', home);
  vi.stubEnv('OPENCLAW_STATE_DIR', home);
  vi.stubEnv('OPENCLAW_CONFIG_PATH', join(home, 'openclaw.json'));
  vi.stubEnv('OPENCLAW_CACHE_RETENTION', undefined);
  vi.stubGlobal('fetch', () => { throw new Error('Unexpected network request'); });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

function createRequest({ provider = enterprise, id = astra, compat, cacheRetention, globalRetention, agentRetention }: {
  provider?: string;
  id?: string;
  compat?: Record<string, boolean>;
  cacheRetention?: 'none' | 'short';
  globalRetention?: 'none' | 'short';
  agentRetention?: 'none' | 'short';
} = {}) {
  // Exercise the pinned Gateway schemas and agent wrappers before inspecting the wire payload.
  const { m: modelsSchema, B: modelMapSchema } = requireRuntime(join(dist, 'zod-schema.core-BohYkI3l.mjs'));
  const { t: buildInline, n: complete } = requireRuntime(join(dist, 'model.inline-provider-DdzKreBd.mjs'));
  const { t: attach } = requireRuntime(join(dist, 'provider-hook-runtime-r4KU4Fhl.mjs'));
  const { n: webchatKey } = requireRuntime(join(dist, 'session-boundary-prompt-cache-key-xrPTEs08.mjs'));
  const { applyExtraParamsToAgent } = requireRuntime(join(dist, 'extra-params-BWYmu9bZ.mjs'));
  const { createOpenAIResponsesTransportStreamFn } = requireRuntime('@openclaw/ai/transports');

  const entry = cacheRetention ? { params: { cacheRetention } } : {};
  const agents = {
    defaults: {
      models: { [`${provider}/${id}`]: entry },
      ...(globalRetention ? { params: { cacheRetention: globalRetention } } : {}),
    },
    ...(agentRetention ? { list: [{ id: 'main', params: { cacheRetention: agentRetention } }] } : {}),
  };
  const spec = {
    api: 'openai-completions', baseUrl: 'https://router.invalid/v1',
    models: [{ id, name: id, reasoning: false, input: ['text'], contextWindow: 32_768, maxTokens: 1024,
      compat: { supportsUsageInStreaming: false, ...compat } }],
  };
  applyProviderModelCompatibility(spec, provider, agents);
  agents.defaults.models = modelMapSchema.parse(agents.defaults.models);
  const models = modelsSchema.parse({ providers: { [provider]: spec } });
  const config = { agents, models };
  const [inline] = buildInline(models.providers, {
    providerMetadataOwners: { providerEndpoints: [], providerRequests: new Map() },
  });
  const model = attach(complete(inline, models.providers[provider]), { provider, modelId: id, config, prepared: true });
  expect(model.api).toBe('openai-responses');
  const agent = { streamFn: createOpenAIResponsesTransportStreamFn() };
  applyExtraParamsToAgent(agent, config, provider, id, undefined, 'low', 'main', home, model, home);

  return async (sessionKey: string, content: string) => {
    let body: Record<string, unknown> = {};
    const result = await agent.streamFn(model, {
      systemPrompt: 'Fixed prompt', messages: [{ role: 'user', content, timestamp: 1 }],
    }, {
      apiKey: 'synthetic', reasoning: 'low', sessionId: sessionKey,
      promptCacheKey: webchatKey({ provider, model: id, agentId: 'main', sessionKey }),
      onPayload(raw: unknown) {
        body = JSON.parse(JSON.stringify(raw));
        throw new Error('Captured before dispatch');
      },
    }).result();
    expect(result.errorMessage).toBe('Captured before dispatch');
    expect(body.store).toBe(false);
    expect(body).not.toHaveProperty('prompt_cache_retention');
    return body;
  };
}

it('keeps a 30m enterprise Astra cache key stable within each webchat session', async () => {
  const request = createRequest();
  const first = await request('session-a', 'Hello');
  const next = await request('session-a', 'Continue');
  const other = await request('session-b', 'Hello');
  for (const body of [first, next, other]) {
    expect(body).toMatchObject({
      model: astra, prompt_cache_key: expect.stringMatching(/^openclaw-webchat-/),
      prompt_cache_options: { ttl: '30m' },
      input: [{ role: 'developer', content: [{ type: 'input_text', text: 'Fixed prompt' }] }, { role: 'user' }],
    });
    expect(body).not.toHaveProperty('instructions');
  }
  expect(next.prompt_cache_key).toBe(first.prompt_cache_key);
  expect(other.prompt_cache_key).not.toBe(first.prompt_cache_key);
}, 60_000);

it.each([
  ['disabled cache keys', { compat: { supportsPromptCacheKey: false } }, false],
  ['disabled retention', { cacheRetention: 'none' }, false],
  ['global opt-out', { globalRetention: 'none' }, false],
  ['agent opt-out', { agentRetention: 'none' }, false],
  ['global short retention', { globalRetention: 'short' }, true],
  ['short retention', { cacheRetention: 'short' }, true],
  ['disabled long retention', { compat: { supportsLongCacheRetention: false } }, true],
  ['Astra 6.2', { id: 'gpt-6.2-astra' }, false],
  ['other providers', { provider: 'custom-other' }, false],
] as const)('omits the 30m lifetime for %s', async (_, options, hasKey) => {
  const body = await createRequest(options)('session-a', 'Hello');
  expect(body).not.toHaveProperty('prompt_cache_options');
  expect('prompt_cache_key' in body).toBe(hasKey);
}, 60_000);

it.each([
  [undefined, 'unavailable'], [0, 'available'], [1024, 'available'],
] as const)('maps Responses cached_tokens %s to %s without changing totals', (cached, state) => {
  const { mapResponsesTerminalUsage } = requireRuntime('@openclaw/ai/internal/openai');
  const usage = mapResponsesTerminalUsage({
    input_tokens: 2048, output_tokens: 13,
    ...(cached === undefined ? {} : { input_tokens_details: { cached_tokens: cached, cache_write_tokens: 17 } }),
  });
  expect(usage).toMatchObject({
    cacheTelemetry: { state }, cacheRead: cached ?? 0, cacheWrite: cached === undefined ? 0 : 17,
    input: cached === undefined ? 2048 : 2048 - cached - 17, output: 13, totalTokens: 2061,
  });
});
