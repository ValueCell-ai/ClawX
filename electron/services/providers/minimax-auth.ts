import type { ProviderAccount } from '../../shared/providers/types';
import { getProviderSecret } from '../secrets/secret-store';

export function isMiniMaxPortal(type: string): boolean {
  return type === 'minimax-portal' || type === 'minimax-portal-cn';
}

/** Typed secrets take precedence over the vendor default cached by older builds. */
export async function miniMaxAuthMode(
  accountId: string,
  cached: ProviderAccount['authMode'] | undefined,
  pendingKey?: string,
): Promise<'api_key' | 'oauth_device'> {
  if (pendingKey?.trim()) return 'api_key';
  const secret = await getProviderSecret(accountId);
  if (secret?.type === 'oauth') return 'oauth_device';
  if (secret?.type === 'api_key' && secret.apiKey.trim() && secret.apiKey !== 'minimax-oauth') return 'api_key';
  return cached === 'api_key' ? 'api_key' : 'oauth_device';
}
