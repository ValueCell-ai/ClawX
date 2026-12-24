// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ensureProviderStoreMigrated } from '@electron/services/providers/provider-migration';
import { listProviderAccounts } from '@electron/services/providers/provider-store';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@electron/services/providers/store-instance', () => ({ getClawXProviderStore: async () => store }));

describe('MiniMax account migration', () => {
  it.each([0, 2])('repairs only accounts backed by actual keys from schema %i', async (schemaVersion) => {
    store.clear();
    const entries = ['legacy', 'typed', 'device', 'unknown'].map(id => {
      const vendorId = id === 'legacy' ? 'minimax-portal-cn' : 'minimax-portal';
      return [id, schemaVersion === 0 ? { id, type: vendorId } : { id, vendorId, authMode: 'oauth_device' }];
    });
    store.set('schemaVersion', schemaVersion);
    store.set(schemaVersion === 0 ? 'providers' : 'providerAccounts', Object.fromEntries(entries));
    store.set('apiKeys', { legacy: 'old-key', device: 'stale-key' });
    store.set('providerSecrets', { typed: { type: 'api_key', apiKey: 'key' }, device: { type: 'oauth' } });
    await ensureProviderStoreMigrated();
    await ensureProviderStoreMigrated();
    expect(Object.fromEntries((await listProviderAccounts()).map(a => [a.id, a.authMode]))).toEqual({
      legacy: 'api_key', typed: 'api_key', device: 'oauth_device', unknown: 'oauth_device',
    });
    expect(store.get('apiKeys')).toEqual({ legacy: 'old-key', device: 'stale-key' });
  });
});
