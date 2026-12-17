import { CHANNEL_NAMES } from '@shared/types/channel';
import type { AgentSummary } from '@shared/types/agent';
import { normalizeWorkspacePath } from '@/lib/workspace-context';
import {
  containsOpenClawHeartbeatPollSentinel,
  isOpenClawHeartbeatAckText,
  OPENCLAW_HEARTBEAT_POLL_SENTINEL,
} from '@shared/chat/openclaw-internal';
import { isCronSessionKey } from './cron-session-utils';
import type { ChatSession } from './types';

const CHANNEL_SESSION_SEGMENTS = new Set<string>(Object.keys(CHANNEL_NAMES));
const NON_USER_SESSION_LABELS = new Set(['clawx', 'main']);
const SUBAGENT_CONTEXT_PREFIX = '[Subagent Context]';

export function getPromptSessionKey(sourceKey: string, target: AgentSummary | null): string {
  return target ? target.mainSessionKey || `agent:${target.id}:main` : sourceKey;
}

export function getPromptWorkspacePath(cwd: string, target: AgentSummary | null, destination?: ChatSession): string {
  return target ? normalizeWorkspacePath(destination?.workspacePath) ?? (target.workspace || cwd) : cwd;
}

function stripHeartbeatSentinel(value: string | undefined): string {
  return (value ?? '').replaceAll(OPENCLAW_HEARTBEAT_POLL_SENTINEL, '').trim();
}

function hasUserAuthoredSessionText(value: string | undefined, sessionKey: string): boolean {
  const text = stripHeartbeatSentinel(value);
  if (!text) return false;
  if (isOpenClawHeartbeatAckText(text)) return false;
  if (text === sessionKey) return false;
  return !NON_USER_SESSION_LABELS.has(text.toLowerCase());
}

/**
 * OpenClaw channel sessions use `agent:<id>:<channel>:...` (e.g. feishu DM keys).
 */
export function isChannelSessionKey(sessionKey: string): boolean {
  if (!sessionKey.startsWith('agent:')) return false;
  const parts = sessionKey.split(':');
  if (parts.length < 3) return false;
  return CHANNEL_SESSION_SEGMENTS.has(parts[2] ?? '');
}

export function isNativeSubagentSessionKey(sessionKey: string): boolean {
  const parts = sessionKey.split(':');
  return parts.length === 4
    && parts[0] === 'agent'
    && Boolean(parts[1])
    && parts[2] === 'subagent'
    && Boolean(parts[3]);
}

export function formatSubagentSessionTitle(sessionKey: string, title: string): string {
  if (!isNativeSubagentSessionKey(sessionKey) || !title.startsWith(SUBAGENT_CONTEXT_PREFIX)) {
    return title;
  }
  return title.slice(SUBAGENT_CONTEXT_PREFIX.length).trimStart();
}

export function isClawXDesktopSessionKey(sessionKey: string): boolean {
  return !isCronSessionKey(sessionKey) && !isChannelSessionKey(sessionKey);
}

/**
 * Gateway may register channel sessions before any real user message (e.g. bot
 * added to a group, webhook ping). Hide those placeholder entries from ClawX
 * sidebar — they have no preview text, no derived title, and no display name.
 */
export function isPlaceholderChannelSession(session: ChatSession): boolean {
  if (!isChannelSessionKey(session.key)) return false;
  if (session.lastMessagePreview?.trim()) return false;
  if (session.derivedTitle?.trim()) return false;
  if (session.displayName?.trim() && session.displayName !== session.key) return false;
  return true;
}

export function isOpenClawHeartbeatOnlySession(session: ChatSession, cachedLabel?: string): boolean {
  if (!isClawXDesktopSessionKey(session.key)) return false;

  const hasHeartbeat = [session.label, session.displayName, session.derivedTitle, session.lastMessagePreview, cachedLabel]
    .some(containsOpenClawHeartbeatPollSentinel);
  if (!hasHeartbeat) return false;

  if (hasUserAuthoredSessionText(session.label, session.key)) return false;
  if (hasUserAuthoredSessionText(session.displayName, session.key)) return false;
  if (hasUserAuthoredSessionText(session.derivedTitle, session.key)) return false;
  if (hasUserAuthoredSessionText(session.lastMessagePreview, session.key)) return false;

  return true;
}

export function findHiddenOpenClawHeartbeatSession(sessionKey: string, sessions: ChatSession[]): ChatSession | null {
  const session = sessions.find((candidate) => candidate.key === sessionKey);
  return session && isOpenClawHeartbeatOnlySession(session) ? session : null;
}

export function shouldRetainSessionInCatalog(session: ChatSession): boolean {
  if (!session.key) return false;
  if (session.createdLocally) return false;
  if (isOpenClawHeartbeatOnlySession(session)) return false;
  if (isChannelSessionKey(session.key)) {
    return !isPlaceholderChannelSession(session);
  }
  return true;
}

export function shouldIncludeSessionInSidebarList(session: ChatSession, hasFailedPrompt = false): boolean {
  // Native children remain in the catalog for status, attention, and deletion joins.
  return shouldIncludeSessionInWorkspaceDeletion(session, hasFailedPrompt) && !isNativeSubagentSessionKey(session.key);
}

export function shouldIncludeSessionInWorkspaceDeletion(session: ChatSession, hasFailedPrompt = false): boolean {
  return hasFailedPrompt || shouldRetainSessionInCatalog(session);
}
