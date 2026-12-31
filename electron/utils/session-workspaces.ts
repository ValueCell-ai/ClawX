import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getGeneratedChatAgentId } from '@shared/workspace';
import { resolveOpenClawStateDir } from './paths';

function databasePath(): string {
  return join(resolveOpenClawStateDir(), 'state', 'clawx-session-workspaces.sqlite');
}

// A missing database is normal before the first send. Other failures must
// propagate so an unreadable binding cannot authorize a fallback ACP load.
function openExisting(readOnly: boolean): DatabaseSync | undefined {
  const path = databasePath();
  if (!statSync(path, { throwIfNoEntry: false })) return;
  return new DatabaseSync(path, { readOnly });
}

export function readSessionWorkspaces(sessionKeys: string[]): Map<string, string> {
  const bindings = new Map<string, string>();
  const keys = sessionKeys.filter(getGeneratedChatAgentId);
  if (!keys.length) return bindings;
  const db = openExisting(true);
  if (!db) return bindings;
  try {
    const lookup = db.prepare('SELECT cwd FROM session_workspaces WHERE session_key = ?');
    for (const key of keys) {
      const row = lookup.get(key);
      if (!row) continue;
      if (typeof row.cwd !== 'string' || !row.cwd.trim()) throw new Error('Invalid ACP workspace binding');
      bindings.set(key, row.cwd);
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
  const path = databasePath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS session_workspaces (
      session_key TEXT PRIMARY KEY, agent_id TEXT NOT NULL, cwd TEXT NOT NULL
    )`);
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

export function removeSessionWorkspaces(target: { sessionKey: string } | { agentId: string }): void {
  if ('sessionKey' in target && !getGeneratedChatAgentId(target.sessionKey)) return;
  const db = openExisting(false);
  if (!db) return;
  try {
    if ('sessionKey' in target) {
      db.prepare('DELETE FROM session_workspaces WHERE session_key = ?').run(target.sessionKey);
    } else {
      db.prepare('DELETE FROM session_workspaces WHERE agent_id = ?').run(target.agentId);
    }
  } finally {
    db.close();
  }
}
