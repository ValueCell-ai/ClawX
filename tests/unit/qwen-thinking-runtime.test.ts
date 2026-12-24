// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { applyProviderModelCompatibility } from '@electron/shared/providers/model-compat';

const provider = 'custom-enterpri';
const requireRuntime = createRequire(import.meta.url);
const dist = join(process.cwd(), 'node_modules/openclaw/dist');
let home: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'clawx-qwen-thinking-'));
  vi.stubEnv('OPENCLAW_HOME', home);
  vi.stubEnv('OPENCLAW_STATE_DIR', home);
  vi.stubEnv('OPENCLAW_CONFIG_PATH', join(home, 'openclaw.json'));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

it('leaves other Qwen deployments and explicit capability restrictions intact', () => {
  const id = 'qwen4-max';
  const rows = [
    { id: 'qwen4-max-preview', reasoning: false },
    { id, api: 'anthropic-messages' },
    { id, compat: { supportsReasoningEffort: false } },
    { id, compat: { thinkingFormat: 'qwen' } },
    { id, compat: { supportedReasoningEfforts: ['high'] } },
    { id, thinkingLevelMap: { off: null } },
  ];
  const entry = { api: 'openai-completions', models: structuredClone(rows) };
  applyProviderModelCompatibility(entry, provider);
  expect(entry.models).toEqual(rows);
  const other = { api: 'openai-completions', models: [{ id, reasoning: false }] };
  applyProviderModelCompatibility(other, 'custom-other');
  expect(other.models).toEqual([{ id, reasoning: false }]);
});

const qwen = ['off', 'low', 'high', 'xhigh', 'ultra'];
it.each([
  ['qwen4-max', 'openai-completions', 'openai-completions', qwen],
  ['qwen4-max', 'openai-responses', 'openai-responses', qwen],
  ['gpt-6.3-astra', 'openai-completions', 'openai-responses', ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']],
  ['gpt-4o', 'openai-completions', 'openai-responses', ['off', 'ultra']],
] as const)('projects %s on %s from the Gateway through the transport', async (id, api, route, levels) => {
  const { i: profile } = requireRuntime(join(dist, 'session-utils-model-h78SGs03.mjs'));
  const { s: providerLevel } = requireRuntime(join(dist, 'thinking-DRIfSqta.mjs'));
  const { createOpenClawTransportStreamFnForModel } = requireRuntime('@openclaw/ai/transports');
  const row = {
    id, api, reasoning: false, compat: { supportsUsageInStreaming: false },
    name: id, input: ['text'], contextWindow: 32_768, maxTokens: 1024,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  applyProviderModelCompatibility({ api, models: [row] }, provider);
  expect(row.api).toBe(route);
  expect(row.compat.supportsUsageInStreaming).toBe(false);
  const model = { ...row, provider, baseUrl: 'https://router.invalid/v1' };
  const options = { provider, model: id, agentRuntime: 'openclaw', providerPolicySource: 'active' };
  const facts = profile({ ...options, cfg: {}, agentId: 'main', modelCatalog: [model] });
  expect(facts.thinkingLevels.map(({ id }: { id: string }) => id)).toEqual(levels);
  if (id === 'qwen4-max') expect(facts.thinkingDefault).toBe('high');

  const stream = createOpenClawTransportStreamFnForModel(model);
  for (const level of levels) {
    const reasoning = providerLevel({ ...options, catalog: [model], level });
    const effort = level === 'ultra' ? levels.at(-2) : level === 'off' ? 'none' : level;
    let payload: Record<string, unknown> | undefined;
    const result = await stream(model, {
      messages: [{ role: 'user', content: 'test', timestamp: 1 }],
      tools: [{ name: 'read_clock', description: 'Read the clock', parameters: { type: 'object', properties: {} } }],
    }, {
      apiKey: 'synthetic', reasoning,
      onPayload(body: Record<string, unknown>) {
        payload = body;
        throw new Error('Captured before dispatch');
      },
    }).result();
    expect(result.errorMessage).toBe('Captured before dispatch');
    expect(payload).toMatchObject({ model: id, tools: [expect.any(Object)] });
    if (route === 'openai-completions') {
      expect(payload).toMatchObject({ reasoning_effort: effort });
      expect(payload).not.toHaveProperty('enable_thinking');
    } else {
      expect(payload).toHaveProperty('input');
      expect(payload).not.toHaveProperty('messages');
      if (model.reasoning) expect(payload).toMatchObject({ reasoning: { effort } });
      else expect(payload).not.toHaveProperty('reasoning.effort');
      expect(payload).not.toHaveProperty('reasoning_effort');
    }
  }
}, 60_000);
