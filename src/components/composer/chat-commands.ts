// Common OpenClaw ACP commands. A local draft has no ACP session yet.
const CHAT_COMMANDS = ['status', 'compact', 'context', 'help', 'commands', 'subagents'] as const;
export type ChatCommand = typeof CHAT_COMMANDS[number];

export function availableChatCommands(advertised?: readonly unknown[]) {
  const names = advertised
    ? new Set(advertised.flatMap(item => item && typeof item === 'object' && 'name' in item
      && typeof item.name === 'string' ? [item.name] : []))
    : new Set<string>(CHAT_COMMANDS);
  return { names, suggestions: CHAT_COMMANDS.filter(command => names.has(command)) };
}
