import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readSqliteTranscriptRecords } from './openclaw-transcript-sqlite';
import {
  extractSessionIdFromTranscriptFileName,
  parseUsageEntriesFromJsonl,
  parseUsageEntryFromRecord,
  type TokenUsageHistoryEntry,
} from './token-usage-core';

export interface UsageScanOptions {
  stateDir: string;
  configuredAgentIds: string[];
  limit?: number;
}

type SessionFile = { filePath: string; sessionId: string; agentId: string; mtimeMs: number };

function collectLegacyFiles(agentDir: string, agentId: string, files: SessionFile[]) {
  const sessionsDir = join(agentDir, 'sessions');
  for (const name of readdirSync(sessionsDir)) {
    const sessionId = extractSessionIdFromTranscriptFileName(name);
    if (!sessionId) continue;
    const filePath = join(sessionsDir, name);
    try {
      files.push({ filePath, sessionId, agentId, mtimeMs: statSync(filePath).mtimeMs });
    } catch { /* A session may have been deleted during discovery. */ }
  }
}

function readAgentUsage(dbPath: string, agentId: string, entries: TokenUsageHistoryEntry[], limit: number) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    for (const { session_key: key } of db.prepare('SELECT session_key FROM session_nodes').all()) {
      if (typeof key !== 'string') continue;
      try {
        const records = readSqliteTranscriptRecords(db, key);
        const context = { agentId, sessionId: records.find(record => record.sessionId)?.sessionId || key };
        for (let i = records.length - 1; i >= 0; i--) {
          const entry = parseUsageEntryFromRecord(records[i], context);
          if (entry) entries.push(entry);
          if (entries.length >= limit) return;
        }
      } catch { /* Keep other sessions readable if one transcript is corrupt. */ }
    }
  } finally {
    db.close();
  }
}

// Synchronous disk access and transcript decoding run exclusively in the usage worker.
export function scanTokenUsageHistory({ stateDir, configuredAgentIds, limit = Infinity }: UsageScanOptions) {
  const agentsDir = join(stateDir, 'agents');
  const agentIds = new Set(configuredAgentIds);
  try {
    for (const entry of readdirSync(agentsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) agentIds.add(entry.name);
    }
  } catch { /* Configured agents can still be read directly. */ }

  const entries: TokenUsageHistoryEntry[] = [];
  const files: SessionFile[] = [];
  for (const agentId of agentIds) {
    if (entries.length >= limit) break;
    const agentDir = join(agentsDir, agentId);
    const dbPath = join(agentDir, 'agent', 'openclaw-agent.sqlite');
    try {
      if (existsSync(dbPath)) readAgentUsage(dbPath, agentId, entries, limit);
      else collectLegacyFiles(agentDir, agentId, files);
    } catch { /* Never fall back to stale JSONL for a migrated agent. */ }
  }

  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const { filePath, sessionId, agentId } of files) {
    if (entries.length >= limit) break;
    try {
      const content = readFileSync(filePath, 'utf8');
      for (const entry of parseUsageEntriesFromJsonl(content, { sessionId, agentId }, limit - entries.length)) {
        entries.push(entry);
      }
    } catch { /* A missing or unreadable file must not hide other sessions. */ }
  }

  return entries.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}
