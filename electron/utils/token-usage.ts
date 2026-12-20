import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { resolveOpenClawStateDir } from './paths';
import { listConfiguredAgentIds } from './agent-config';
import type { TokenUsageHistoryEntry } from './token-usage-core';
import type { UsageScanOptions } from './token-usage-scan';

export {
  extractSessionIdFromTranscriptFileName,
  parseUsageEntriesFromJsonl,
  type TokenUsageHistoryEntry,
} from './token-usage-core';

const pending = new Map<number | undefined, Promise<TokenUsageHistoryEntry[]>>();

async function readUsageHistory(limit?: number): Promise<TokenUsageHistoryEntry[]> {
  const workerData: UsageScanOptions = {
    stateDir: resolveOpenClawStateDir(),
    configuredAgentIds: await listConfiguredAgentIds().catch(() => []),
    limit,
  };
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'token-usage-worker.js'), { workerData });
    const onExit = (code: number) => reject(new Error(`Usage worker exited without a result (code ${code})`));
    worker.once('exit', onExit);
    worker.once('error', reject);
    worker.once('message', entries => {
      worker.off('exit', onExit);
      resolve(entries);
    });
  });
}

export function getRecentTokenUsageHistory(limit?: number): Promise<TokenUsageHistoryEntry[]> {
  const maxEntries = typeof limit === 'number' && Number.isFinite(limit)
    ? Math.max(Math.floor(limit), 0)
    : undefined;
  if (maxEntries === 0) return Promise.resolve([]);
  // Share only overlapping reads. The next refresh must see deletions and new turns.
  const current = pending.get(maxEntries);
  if (current) return current;
  const request = readUsageHistory(maxEntries).finally(() => pending.delete(maxEntries));
  pending.set(maxEntries, request);
  return request;
}
