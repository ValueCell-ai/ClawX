import { parseCronSessionKey } from './cron-session-key'
import { isOpenClawHeartbeatAckText, isOpenClawHeartbeatPollText } from './openclaw-internal'

const ACP_WORKING_DIRECTORY_PREFIX = /^\[Working directory: [^\r\n]*\](?:\r?\n){0,2}/
const ACP_WORKING_DIRECTORY_TRUNCATED_TITLE = /^\[Working directory: [^\r\n]*\]…$/
const OPENCLAW_SESSION_ID_FALLBACK_TITLE = /^([0-9a-f]{8}) \((\d{4}-\d{2}-\d{2})\)$/i
const GATEWAY_ACP_PLACEHOLDER_DISPLAY_NAME = 'ACP'
const AUTOMATION_PREFIX = 'Automation: '

export type SessionTitleSource = {
  key: string
  sessionId?: string
  label?: string
  derivedTitle?: string
  displayName?: string
}

export function stripAcpWorkingDirectoryPrefix(text: string): string {
  return text.replace(ACP_WORKING_DIRECTORY_PREFIX, '')
}

export function isAcpWorkingDirectoryTruncatedTitle(text: string): boolean {
  return ACP_WORKING_DIRECTORY_TRUNCATED_TITLE.test(text.trim())
}

export function isGatewayAcpPlaceholderDisplayName(text: string): boolean {
  return text.trim() === GATEWAY_ACP_PLACEHOLDER_DISPLAY_NAME
}

export function isOpenClawSessionIdFallbackTitle(
  text: string,
  sessionId: string | null | undefined,
): boolean {
  const normalizedSessionId = typeof sessionId === 'string' ? sessionId.trim().toLowerCase() : ''
  if (!normalizedSessionId) return false
  const match = text.trim().match(OPENCLAW_SESSION_ID_FALLBACK_TITLE)
  return Boolean(match && normalizedSessionId.startsWith(match[1]!.toLowerCase()))
}

// Use the same rejection rules for display, summary requests and cached titles.
export function isSyntheticSessionTitle(
  session: SessionTitleSource | undefined,
  text: string | null | undefined,
): boolean {
  const title = text?.trim()
  if (!session || !title) return false
  if (title === session.key || title === session.sessionId
    || isOpenClawSessionIdFallbackTitle(title, session.sessionId)
    || isOpenClawHeartbeatPollText(title) || isOpenClawHeartbeatAckText(title)) return true

  // OpenClaw uses the job ID as the label suffix for an unnamed scheduled task.
  return title.startsWith(AUTOMATION_PREFIX) && parseCronSessionKey(session.key)?.jobId === title.slice(AUTOMATION_PREFIX.length)
}

export function automaticSessionTitle(text: string | undefined): string {
  if (!text || isAcpWorkingDirectoryTruncatedTitle(text)) return ''
  return stripAcpWorkingDirectoryPrefix(text).trim()
}

/** Resolve a display title without exposing the session key or storing a localized placeholder. */
export function getSessionDisplayTitle(
  session: SessionTitleSource,
  sessionLabels: Record<string, string> = {},
  fallback = '',
): string {
  const candidates = [
    sessionLabels[session.key],
    session.label,
    automaticSessionTitle(session.derivedTitle),
    isGatewayAcpPlaceholderDisplayName(session.displayName ?? '') ? '' : automaticSessionTitle(session.displayName),
  ]
  for (const candidate of candidates) {
    const title = candidate?.trim()
    if (!title || isSyntheticSessionTitle(session, title)) continue
    if (title.startsWith(AUTOMATION_PREFIX) && parseCronSessionKey(session.key)) {
      return title.slice(AUTOMATION_PREFIX.length).trim() || fallback
    }
    return title
  }
  return fallback
}
