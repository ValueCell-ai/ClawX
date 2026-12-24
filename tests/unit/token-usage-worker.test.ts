// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecentTokenUsageHistory } from '@electron/utils/token-usage';

const workers: EventEmitter[] = [];

vi.mock('@electron/utils/agent-config', () => ({ listConfiguredAgentIds: async () => ['main'] }));
vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    Worker: class extends EventEmitter {
      constructor() {
        super();
        workers.push(this);
      }
    },
  };
});

describe('token usage worker lifecycle', () => {
  beforeEach(() => { workers.length = 0; });

  it('shares overlapping scans only for matching limits and refreshes after success', async () => {
    const first = getRecentTokenUsageHistory();
    const second = getRecentTokenUsageHistory();
    const limited = getRecentTokenUsageHistory(1);
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    workers[0].emit('message', [{ totalTokens: 1 }, { totalTokens: 2 }]);
    workers[1].emit('message', [{ totalTokens: 1 }]);
    expect(await first).toBe(await second);
    expect(await limited).toHaveLength(1);

    const refresh = getRecentTokenUsageHistory();
    await vi.waitFor(() => expect(workers).toHaveLength(3));
    workers[2].emit('message', []);
    await expect(refresh).resolves.toEqual([]);
  });

  it('releases pending requests after a worker error or exit without a response', async () => {
    const read = getRecentTokenUsageHistory();
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    workers[0].emit('error', new Error('read failed'));
    await expect(read).rejects.toThrow('read failed');
    const retry = getRecentTokenUsageHistory();
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    workers[1].emit('exit', 1);
    await expect(retry).rejects.toThrow('without a result');
    await expect(getRecentTokenUsageHistory(0)).resolves.toEqual([]);
    expect(workers).toHaveLength(2);
  });
});
