import {
  automaticSessionTitle,
  isGatewayAcpPlaceholderDisplayName,
  isSyntheticSessionTitle,
} from '@shared/chat/session-title';
import { DEFAULT_SESSION_KEY, type ChatSession } from './types';

export const LABEL_FETCH_RETRY_DELAYS_MS = [2_000, 5_000, 10_000] as const;

type SessionLabelHydrationOutcome = 'labeled' | 'empty' | 'error' | 'backend-label';

type SessionLabelHydrationRecord = {
  version: string;
  outcome: SessionLabelHydrationOutcome;
};

type SessionLabelHydrationCandidateOptions = {
  includeWorkspacePath?: boolean;
};

function normalizeLabelValue(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// A recreated chat store has no labels yet. Keep request tracking with that store,
// even if Vite reuses this module during a hot update.
export function createSessionLabelHydration() {
  const inFlight = new Map<string, string>();
  const handled = new Map<string, SessionLabelHydrationRecord>();
  const incarnationByKey = new Map<string, number>();

  function getSessionLabelHydrationVersion(
    session: Pick<ChatSession, 'key' | 'sessionId' | 'updatedAt' | 'label' | 'displayName' | 'derivedTitle'>,
    sessionLastActivity: Record<string, number>,
  ): string {
    const incarnation = incarnationByKey.get(session.key) ?? 0;
    const activityVersion = session.updatedAt ?? sessionLastActivity[session.key] ?? 'none';
    const backendLabel = normalizeLabelValue(session.label) ?? normalizeLabelValue(session.derivedTitle) ?? '';
    // A reset can replace the transcript without changing the key, activity or title.
    return `${incarnation}|${session.sessionId ?? ''}|${activityVersion}|${backendLabel}`;
  }

  function isSessionLabelHydrationVersionCurrent(sessionKey: string, version: string): boolean {
    const incarnation = incarnationByKey.get(sessionKey) ?? 0;
    return version.startsWith(`${incarnation}|`);
  }

  function getSessionLabelHydrationCandidate(
    session: Pick<ChatSession, 'key' | 'sessionId' | 'updatedAt' | 'label' | 'displayName' | 'derivedTitle' | 'workspacePath' | 'createdLocally'>,
    sessionLabels: Record<string, string>,
    sessionLastActivity: Record<string, number>,
    options: SessionLabelHydrationCandidateOptions = {},
  ): { sessionKey: string; version: string } | null {
    const version = getSessionLabelHydrationVersion(session, sessionLastActivity);
    const hasWorkspacePath = normalizeLabelValue(session.workspacePath) != null;
    const isDefaultMainSession = session.key === DEFAULT_SESSION_KEY;
    const displayName = normalizeLabelValue(session.displayName);
    const isLocalOrGhostDefaultMainSession = isDefaultMainSession
      && (session.createdLocally || (typeof session.updatedAt !== 'number' && (!displayName || displayName === session.key)));

    const sidebarLabel = normalizeLabelValue(sessionLabels[session.key]);
    const hasSidebarLabel = sidebarLabel != null && !isSyntheticSessionTitle(session, sidebarLabel);
    const hasSyntheticExplicitLabel = isSyntheticSessionTitle(session, session.label);
    const derivedTitle = automaticSessionTitle(session.derivedTitle);
    const hasSyntheticDerivedTitle = Boolean(session.derivedTitle?.trim()) && (
      !derivedTitle || isSyntheticSessionTitle(session, derivedTitle)
    );
    const backendLabel = (!hasSyntheticExplicitLabel && session.label?.trim())
      || (!hasSyntheticDerivedTitle && derivedTitle);
    const needsWorkspacePath = options.includeWorkspacePath === true && !hasWorkspacePath;
    const needsLabel = !hasSidebarLabel && !backendLabel;
    const needsSyntheticTitleRepair = needsLabel && (
      hasSyntheticExplicitLabel || hasSyntheticDerivedTitle
      || !displayName || isGatewayAcpPlaceholderDisplayName(displayName) || isSyntheticSessionTitle(session, displayName)
    );

    if (isLocalOrGhostDefaultMainSession) return null;
    if (
      isDefaultMainSession
      && (hasWorkspacePath || !options.includeWorkspacePath)
      && !needsSyntheticTitleRepair
    ) return null;
    if (!needsWorkspacePath && !needsLabel) return null;

    if (inFlight.get(session.key) === version) return null;
    if (handled.get(session.key)?.version === version) return null;

    return { sessionKey: session.key, version };
  }

  function beginSessionLabelHydration(sessionKey: string, version: string): boolean {
    if (!isSessionLabelHydrationVersionCurrent(sessionKey, version)) return false;
    if (inFlight.get(sessionKey) === version) return false;
    if (handled.get(sessionKey)?.version === version) return false;
    inFlight.set(sessionKey, version);
    return true;
  }

  function finishSessionLabelHydration(
    sessionKey: string,
    version: string,
    outcome: SessionLabelHydrationOutcome,
  ): void {
    if (inFlight.get(sessionKey) !== version) return;
    inFlight.delete(sessionKey);
    handled.set(sessionKey, { version, outcome });
  }

  function abandonSessionLabelHydration(sessionKey: string, version: string): void {
    if (inFlight.get(sessionKey) === version) {
      inFlight.delete(sessionKey);
    }
  }

  function clearSessionLabelHydrationTracking(sessionKey: string): void {
    const incarnation = incarnationByKey.get(sessionKey) ?? 0;
    incarnationByKey.set(sessionKey, incarnation + 1);
    inFlight.delete(sessionKey);
    handled.delete(sessionKey);
  }

  return {
    getSessionLabelHydrationVersion,
    isSessionLabelHydrationVersionCurrent,
    getSessionLabelHydrationCandidate,
    beginSessionLabelHydration,
    finishSessionLabelHydration,
    abandonSessionLabelHydration,
    clearSessionLabelHydrationTracking,
  };
}
