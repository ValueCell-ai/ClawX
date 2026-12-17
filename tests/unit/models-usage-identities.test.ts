import { describe, expect, it } from 'vitest';
import type { ProviderAccount } from '@/lib/providers';
import { buildUsageAgentNames, buildUsageProviderNames } from '@/pages/Models/usage-identities';

function account(id: string, label: string, vendorId: ProviderAccount['vendorId'] = 'custom'): ProviderAccount {
  return { id, label, vendorId, authMode: 'api_key', enabled: false, isDefault: false, createdAt: '', updatedAt: '' };
}

describe('usage identity labels', () => {
  it('uses saved service names for account and runtime IDs, including disabled accounts', () => {
    const names = buildUsageProviderNames([
      account('12345678-abcd', 'Work API'),
      account('zai-account', 'My GLM', 'zai'),
    ], []);
    expect(names.get('12345678-abcd')).toBe('Work API');
    expect(names.get('custom-12345678')).toBe('Work API');
    expect(names.get('zai')).toBe('My GLM');
  });

  it('uses known vendor names for historical IDs without guessing a particular account', () => {
    const names = buildUsageProviderNames([
      account('personal-openai', 'Personal', 'openai'),
      account('work-openai', 'Work', 'openai'),
    ], []);
    expect(names.get('openai')).toBe('OpenAI');
    expect(names.get('personal-openai')).toBe('Personal');
    expect(names.get('work-openai')).toBe('Work');
    expect(names.get('zai')).toBe('Z.AI (CN)');
    expect(names.has('custom-deleted1')).toBe(false);
  });

  it('resolves assistant names and retains IDs for unnamed assistants', () => {
    const names = buildUsageAgentNames([{ id: 'main', name: 'Main' }, { id: 'research', name: '研究搭档' }, { id: 'coder', name: '' }]);
    expect(names.get('main')).toBe('Main');
    expect(names.get('research')).toBe('研究搭档');
    expect(names.get('coder')).toBe('coder');
    expect(names.has('deleted-agent')).toBe(false);
  });
});
