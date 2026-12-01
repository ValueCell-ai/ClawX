import { resolveRuntimeProviderKey } from '@/lib/model-options';
import { PROVIDER_TYPE_INFO, type ProviderAccount, type ProviderVendorInfo } from '@/lib/providers';
import type { AgentSummary } from '@/types/agent';

/** Display labels only: usage grouping and filtering must keep the recorded IDs. */
export function buildUsageProviderNames(accounts: ProviderAccount[], vendors: ProviderVendorInfo[]): Map<string, string> {
  const names = new Map<string, string>(PROVIDER_TYPE_INFO.map(provider => [provider.id, provider.name]));
  for (const vendor of vendors) names.set(vendor.id, vendor.name);

  const runtimeAccounts = new Map<string, ProviderAccount[]>();
  for (const account of accounts) {
    const key = resolveRuntimeProviderKey(account);
    runtimeAccounts.set(key, [...(runtimeAccounts.get(key) ?? []), account]);
  }
  for (const [key, matches] of runtimeAccounts) {
    const labels = new Set(matches.map(account => account.label.trim()).filter(Boolean));
    if (labels.size === 1) {
      names.set(key, [...labels][0]);
    } else {
      // A transcript's runtime key cannot identify one of several named accounts.
      const vendorIds = new Set(matches.map(account => account.vendorId));
      const vendorName = vendorIds.size === 1 ? names.get(matches[0].vendorId) : undefined;
      if (vendorName) names.set(key, vendorName);
    }
  }
  for (const account of accounts) {
    names.set(account.id, account.label.trim() || names.get(account.vendorId) || account.id);
  }
  return names;
}

export function buildUsageAgentNames(agents: Pick<AgentSummary, 'id' | 'name'>[]): Map<string, string> {
  return new Map(agents.map(agent => [agent.id, agent.name.trim() || agent.id]));
}
