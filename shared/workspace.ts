export const DEFAULT_WORKSPACE_CWD = '~/.openclaw/workspace';
export const MAX_RECENT_WORKSPACES = 10;

/** Only New Chat keys carry a user-selected workspace across catalog refreshes. */
export function getGeneratedChatAgentId(sessionKey: string): string | undefined {
  return /^agent:([a-zA-Z0-9][a-zA-Z0-9_-]*):session-\d+$/.exec(sessionKey)?.[1];
}
