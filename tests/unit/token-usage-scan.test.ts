// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanTokenUsageHistory } from '@electron/utils/token-usage-scan';

describe('token usage session scan', () => {
  let stateDir: string;
  const scan = (limit?: number) => scanTokenUsageHistory({ stateDir, configuredAgentIds: ['main'], limit });

  beforeEach(async () => {
    stateDir = await mkdtemp(join(tmpdir(), 'clawx-token-usage-'));
  });

  afterEach(async () => {
    await rm(stateDir, { recursive: true, force: true });
  });

  it('includes usage from migrated SQLite transcripts and ignores stale JSONL for that agent', async () => {
    const agentDir = join(stateDir, 'agents/main/agent');
    await mkdir(agentDir, { recursive: true });
    const db = new DatabaseSync(join(agentDir, 'openclaw-agent.sqlite'));
    db.exec('CREATE TABLE session_nodes(session_key TEXT PRIMARY KEY, current_session_id TEXT, entry_json TEXT); CREATE TABLE transcript_events(session_id TEXT, seq INTEGER, event_json TEXT, PRIMARY KEY(session_id, seq));');
    db.prepare('INSERT INTO session_nodes VALUES (?, ?, ?)').run('agent:main:sqlite', 'sqlite-session', '{}');
    db.prepare('INSERT INTO transcript_events VALUES (?, ?, ?)').run('sqlite-session', 1, JSON.stringify({ type: 'message', timestamp: '2026-03-12T12:19:00.000Z', message: { role: 'assistant', model: 'sqlite-model', provider: 'sqlite-provider', usage: { input: 10, output: 5, total: 15 } } }));
    db.close();
    const staleDir = join(stateDir, 'agents/main/sessions');
    await mkdir(staleDir, { recursive: true });
    await writeFile(join(staleDir, 'stale.jsonl'), JSON.stringify({ type: 'message', timestamp: '2026-03-12T12:19:00.000Z', message: { role: 'assistant', usage: { input: 999, output: 999, total: 1998 } } }));
    expect(scan()).toEqual([expect.objectContaining({ agentId: 'main', totalTokens: 15, model: 'sqlite-model' })]);
  });

  it('reads compressed archives, respects limits and sees changes on the next scan', async () => {
    const dir = join(stateDir, 'agents/main/agent');
    await mkdir(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, 'openclaw-agent.sqlite'));
    try {
      db.exec(`
        CREATE TABLE session_nodes(session_key TEXT PRIMARY KEY, current_session_id TEXT);
        INSERT INTO session_nodes VALUES ('agent:main:a','a'), ('agent:main:b','b');
        CREATE TABLE transcript_events(session_id TEXT, seq INTEGER, event_json TEXT, event_zstd BLOB);
        CREATE TABLE session_transcript_cold_archives(session_id TEXT, archived_at INTEGER, archive_name TEXT, archive_blob BLOB);
      `);
      const record = (day: number) => zstdCompressSync(JSON.stringify({
        timestamp: `2026-03-0${day}T00:00:00Z`,
        message: { role: 'assistant', usage: { total: day } },
      }));
      db.prepare("INSERT INTO session_transcript_cold_archives VALUES ('a',1,'old.jsonl.zst',?)").run(record(1));
      db.prepare("INSERT INTO transcript_events VALUES ('b',1,NULL,?)").run(record(2));
      expect(scan().map(row => row.totalTokens)).toEqual([2, 1]);
      expect(scan(1)).toHaveLength(1);
      db.exec('DELETE FROM transcript_events');
      expect(scan().map(row => row.totalTokens)).toEqual([1]);
    } finally {
      db.close();
    }
  });

  it('includes transcripts from agent directories that exist on disk but are not configured', async () => {
    const diskOnlySessionsDir = join(stateDir, 'agents', 'custom-custom25', 'sessions');
    await mkdir(diskOnlySessionsDir, { recursive: true });
    await writeFile(
      join(diskOnlySessionsDir, 'f8e66f77-0125-4e2f-b750-9c4de01e8f5a.jsonl'),
      [
        JSON.stringify({
          type: 'message',
          timestamp: '2026-03-12T12:19:00.000Z',
          message: {
            role: 'assistant',
            model: 'gpt-5.2-2025-12-11',
            provider: 'openai',
            usage: {
              input: 17649,
              output: 107,
              total: 17756,
            },
          },
        }),
      ].join('\n'),
      'utf8',
    );

    const entries = scan();

    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agentId: 'custom-custom25',
          sessionId: 'f8e66f77-0125-4e2f-b750-9c4de01e8f5a',
          model: 'gpt-5.2-2025-12-11',
          totalTokens: 17756,
        }),
      ]),
    );
  });
});
