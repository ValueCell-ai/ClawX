/** Normalize only the account's own prefix. Other slashes belong to the model ID. */
export function normalizeModelIdForRuntimeProvider(
  modelId: string | null | undefined,
  runtimeProviderKey: string,
): string {
  const value = modelId?.trim() ?? '';
  const prefix = runtimeProviderKey === 'openai' && value.startsWith('openai-codex/')
    ? 'openai-codex/'
    : `${runtimeProviderKey}/`;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}
