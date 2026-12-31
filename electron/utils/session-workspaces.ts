import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getGeneratedChatAgentId } from '@shared/workspace';
import { logger } from './logger';
import { resolveOpenClawStateDir } from './paths';

// A confirmed deletion is authoritative even if another writer holds SQLite.
const pendingDeletes = new Set<string>();

function databasePath(): string {
  return join(resolveOpenClawStateDir(), 'state', 'clawx-session-workspaces.sqlite');
}

// A missing database is normal before the first send. Other failures must
// propagate so an unreadable binding cannot authorize a fallback ACP load.
function openExisting(readOnly: boolean): DatabaseSync | undefined {
  const path = databasePath();
  if (!statSync(path, { throwIfNoEntry: false })) return;
  const db = new DatabaseSync(path, { readOnly });
  try {
    // Opening SQLite can leave an empty file before the first CREATE commits.
    // An empty schema has no bindings. Locks and corrupt schemas must still fail closed.
    if (db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) return db;
  } catch (error) {
    db.close();
    throw error;
  }
  db.close();
}

// OpenClaw retains session_nodes.created_at across transcript resets and
// rollovers. A session ID only identifies a window within the conversation.
function readCreationTimes(keys: string[]): Map<string, number> {
  const times = new Map<string, number>();
  const byAgent = new Map<string, string[]>();
  for (const key of keys) {
    const agent = getGeneratedChatAgentId(key);
    if (!agent) continue;
    if (!byAgent.has(agent)) byAgent.set(agent, []);
    byAgent.get(agent)!.push(key);
  }
  for (const [agent, sessionKeys] of byAgent) {
    let db: DatabaseSync | undefined;
    try {
      const file = join(resolveOpenClawStateDir(), 'agents', agent, 'agent', 'openclaw-agent.sqlite');
      db = new DatabaseSync(file, { readOnly: true });
      const lookup = db.prepare('SELECT created_at FROM session_nodes WHERE session_key = ?');
      for (const key of sessionKeys) {
        const value = lookup.get(key)?.created_at;
        if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) times.set(key, value);
      }
    } catch {
      // A missing, older or temporarily unavailable agent database is not
      // evidence that a conversation has been deleted.
    } finally {
      db?.close();
    }
  }
  return times;
}

export function readSessionWorkspaces(sessionKeys: string[]): Map<string, string> {
  const bindings = new Map<string, string>();
  const keys = sessionKeys.filter(getGeneratedChatAgentId);
  if (!keys.length) return bindings;
  const db = openExisting(true);
  if (!db) return bindings;
  try {
    const lookup = db.prepare('SELECT * FROM session_workspaces WHERE session_key = ?');
    const recorded = new Map<string, number>();
    for (const key of keys) {
      if (pendingDeletes.has(key)) {
        forgetSessionWorkspace(key);
        continue;
      }
      const row = lookup.get(key);
      if (!row) continue;
      if (typeof row.cwd !== 'string' || !row.cwd.trim()) throw new Error('Invalid ACP workspace binding');
      bindings.set(key, row.cwd);
      if (typeof row.created_at === 'number') recorded.set(key, row.created_at);
    }
    // A delete notification can be missed while ClawX is offline.
    for (const [key, createdAt] of readCreationTimes([...recorded.keys()])) {
      if (recorded.get(key) !== createdAt) {
        forgetSessionWorkspace(key);
        bindings.delete(key);
      }
    }
    return bindings;
  } finally {
    db.close();
  }
}

/** Save the canonical cwd accepted by ACP, independent of its bounded replay ledger. */
export function bindSessionWorkspace(sessionKey: string, cwd: string): void {
  const agentId = getGeneratedChatAgentId(sessionKey);
  if (!agentId) return;
  if (pendingDeletes.has(sessionKey)) removeSessionWorkspaces({ sessionKey });
  const path = databasePath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  try {
    // A writer must not prevent ACP loads from reading the last committed bindings.
    db.exec('PRAGMA journal_mode = WAL');
    db.exec(`CREATE TABLE IF NOT EXISTS session_workspaces (
      session_key TEXT PRIMARY KEY, agent_id TEXT NOT NULL, cwd TEXT NOT NULL, created_at INTEGER
    )`);
    if (!db.prepare('PRAGMA table_info(session_workspaces)').all().some((column) => column.name === 'created_at')) {
      db.exec('ALTER TABLE session_workspaces ADD COLUMN created_at INTEGER');
    }
    const result = db.prepare(
      'INSERT INTO session_workspaces (session_key, agent_id, cwd) VALUES (?, ?, ?) ON CONFLICT(session_key) DO NOTHING',
    ).run(sessionKey, agentId, cwd);
    if (!result.changes && db.prepare('SELECT cwd FROM session_workspaces WHERE session_key = ?').get(sessionKey)?.cwd !== cwd) {
      throw new Error('ACP session is already bound to a different workspace');
    }
  } finally {
    db.close();
  }
}

// ACP session/new prepares a bridge session. The logical OpenClaw node can
// first appear during prompt dispatch, after the cwd has already been saved.
export function recordSessionCreation(sessionKey: string, cwd: string): void {
  const createdAt = readCreationTimes([sessionKey]).get(sessionKey);
  if (!createdAt) return;
  const db = openExisting(false);
  if (!db) return;
  try {
    db.prepare('UPDATE session_workspaces SET created_at = ? WHERE session_key = ? AND cwd = ? AND created_at IS NULL')
      .run(createdAt, sessionKey, cwd);
  } finally {
    db.close();
  }
}

export function handleWorkspaceSessionChange(params: unknown): void {
  if (!params || typeof params !== 'object') return;
  const { reason, sessionKey } = params as Record<string, unknown>;
  if (reason !== 'delete' || typeof sessionKey !== 'string') return;
  forgetSessionWorkspace(sessionKey);
}

export function forgetSessionWorkspace(sessionKey: string): void {
  try {
    removeSessionWorkspaces({ sessionKey });
  } catch (error) {
    pendingDeletes.add(sessionKey);
    logger.warn('[session:delete] Will retry workspace cleanup on next access', { sessionKey, error });
  }
}

export function removeSessionWorkspaces(target: { sessionKey: string } | { agentId: string }): void {
  if ('sessionKey' in target && !getGeneratedChatAgentId(target.sessionKey)) return;
  const db = openExisting(false);
  try {
    if ('sessionKey' in target) {
      db?.prepare('DELETE FROM session_workspaces WHERE session_key = ?').run(target.sessionKey);
      pendingDeletes.delete(target.sessionKey);
    } else {
      db?.prepare('DELETE FROM session_workspaces WHERE agent_id = ?').run(target.agentId);
    }
  } finally {
    db?.close();
  }
}
