import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtimeStatus = {
  state: 'running',
  port: 18789,
  connectedAt: 0,
};

const { gatewayRpcMock, hostApiFetchMock } = vi.hoisted(() => ({
  gatewayRpcMock: vi.fn(),
  hostApiFetchMock: vi.fn(),
}));
const acpState = vi.hoisted(() => ({ activeSessionKey: null as string | null, sending: false }));
vi.mock('@/stores/acp-chat-session', () => ({
  useAcpChatSessionStore: { getState: () => acpState },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

vi.mock('@/stores/gateway', () => ({
  useGatewayStore: {
    getState: () => ({
      status: runtimeStatus,
      rpc: gatewayRpcMock,
    }),
  },
}));

vi.mock('@/lib/host-api', () => ({
  hostApiFetch: (...args: unknown[]) => hostApiFetchMock(...args),
  hostApi: {
    sessions: {
      summaries: (input: unknown) => hostApiFetchMock('/api/sessions/summaries', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
      delete: vi.fn(async () => ({ success: true })),
      rename: vi.fn(async () => ({ success: true })),
    },
  },
}));

describe('chat store session label summary hydration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-12T00:00:00Z'));
    runtimeStatus.state = 'running';
    runtimeStatus.port = 18789;
    runtimeStatus.connectedAt = Date.now();
    window.localStorage.clear();
    gatewayRpcMock.mockReset();
    hostApiFetchMock.mockReset();
    acpState.activeSessionKey = null;
    acpState.sending = false;
    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/chat/sessions' || path === '/api/chat/history') {
        throw new Error('No route for mocked chat host API');
      }
      return { success: true, summaries: [] };
    });
  });

  it('keeps a live ACP conversation selected when the restart catalog temporarily omits it', async () => {
    const key = 'agent:main:session-restarting';
    const other = 'agent:coder1:main';
    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: key,
      currentAgentId: 'main',
      sessions: [{ key, displayName: 'Restarting', workspacePath: '/workspace' }],
      sessionLabels: {},
      sessionLastActivity: {},
    });
    acpState.activeSessionKey = key;
    acpState.sending = true;
    gatewayRpcMock.mockResolvedValue({ sessions: [{ key: other, displayName: 'Other', workspacePath: '/coder' }] });

    await useChatStore.getState().loadSessions({ force: true });
    expect(useChatStore.getState().currentSessionKey).toBe(key);
    expect(useChatStore.getState().sessions.map((session) => session.key)).toContain(key);

    acpState.sending = false;
    await useChatStore.getState().loadSessions({ force: true });
    expect(useChatStore.getState().currentSessionKey).toBe(other);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['list', 'event'] as const)('restores the workspace immediately when an omitted row returns by %s', async (source) => {
    const main = { key: 'agent:main:main', workspacePath: '/main' };
    const row = { key: 'agent:main:session-1790000000001', sessionId: 'original', label: 'Project', updatedAt: 1000 };
    const { useChatStore } = await import('@/stores/chat');
    const chat = useChatStore.getState();
    const workspace = () => useChatStore.getState().sessions.find((entry) => entry.key === row.key)?.workspacePath;
    hostApiFetchMock.mockResolvedValue({
      success: true,
      summaries: [{ sessionKey: row.key, workspacePath: '/project' }],
    });
    gatewayRpcMock
      .mockResolvedValueOnce({ ts: 1, sessions: [main, row] })
      .mockResolvedValueOnce({ ts: 2, sessions: [main] })
      .mockResolvedValueOnce({ ts: 3, sessions: [main, row] })
      .mockResolvedValueOnce({ ts: 5, sessions: [main, { ...row, workspacePath: '/main' }] });
    await chat.loadSessions({ force: true });
    expect(workspace()).toBe('/project');
    await chat.loadSessions({ force: true });
    expect(useChatStore.getState().sessions).toEqual([main]);
    if (source === 'list') await chat.loadSessions({ force: true });
    else chat.handleSessionsChanged({ ts: 3, session: row });
    expect(workspace()).toBe('/project');
    chat.handleSessionsChanged({ ts: 4, session: { key: row.key, workspacePath: null } });
    expect(workspace()).toBe('/project');
    if (source === 'list') await chat.loadSessions({ force: true });
    else chat.handleSessionsChanged({ ts: 5, session: { ...row, workspacePath: '/main' } });
    expect(workspace()).toBe('/project');
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('rechecks the same version when a pending summary arrived while its row was omitted', async () => {
    const main = { key: 'agent:main:main', workspacePath: '/main' };
    const row = { key: 'agent:main:session-1790000000001', label: 'Project', updatedAt: 1000 };
    const first = deferred<Record<string, unknown>>();
    hostApiFetchMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce({
      success: true, summaries: [{ sessionKey: row.key, workspacePath: '/project' }],
    });
    gatewayRpcMock.mockResolvedValueOnce({ ts: 1, sessions: [main, row] })
      .mockResolvedValueOnce({ ts: 2, sessions: [main] });
    const { useChatStore } = await import('@/stores/chat');
    const chat = useChatStore.getState();
    await chat.loadSessions({ force: true });
    await chat.loadSessions({ force: true });
    first.resolve({ success: true, summaries: [{ sessionKey: row.key, workspacePath: '/stale' }] });
    await vi.advanceTimersByTimeAsync(0);
    chat.handleSessionsChanged({ ts: 3, session: row });
    await vi.waitFor(() => expect(useChatStore.getState().sessions).toContainEqual(
      expect.objectContaining({ key: row.key, workspacePath: '/project' }),
    ));
    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('hydrates a previously unseen event row and discards its binding on replacement or deletion', async () => {
    const main = { key: 'agent:main:main', workspacePath: '/main' };
    const row = { key: 'agent:main:session-1790000000001', sessionId: 'first', label: 'Project', updatedAt: 1000 };
    const { useChatStore } = await import('@/stores/chat');
    const chat = useChatStore.getState();
    const workspace = () => useChatStore.getState().sessions.find((entry) => entry.key === row.key)?.workspacePath;
    for (const workspacePath of ['/project', '/replacement', '/recreated']) {
      hostApiFetchMock.mockResolvedValueOnce({ success: true, summaries: [{ sessionKey: row.key, workspacePath }] });
    }
    gatewayRpcMock.mockResolvedValue({ ts: 4, sessions: [main] });
    useChatStore.setState({ sessions: [main] });
    chat.handleSessionsChanged({ ts: 1, session: row });
    await vi.waitFor(() => expect(workspace()).toBe('/project'));
    const replacement = { ...row, sessionId: 'second' };
    chat.handleSessionsChanged({ ts: 2, session: replacement });
    expect(workspace()).toBeUndefined();
    await vi.waitFor(() => expect(workspace()).toBe('/replacement'));
    await chat.loadSessions({ force: true });
    chat.handleSessionsChanged({ ts: 5, sessionKey: row.key, reason: 'delete' });
    chat.handleSessionsChanged({ ts: 6, session: replacement });
    expect(workspace()).toBeUndefined();
    await vi.waitFor(() => expect(workspace()).toBe('/recreated'));
    expect(hostApiFetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not rescan historical conversations or move activity backwards on routine updates', async () => {
    const row = { key: 'agent:main:session-1790000000001', sessionId: 'older', label: 'Legacy', updatedAt: 1_790_000_000_001 };
    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({ currentSessionKey: row.key });
    gatewayRpcMock.mockResolvedValue({ ts: 1, sessions: [row] });
    hostApiFetchMock.mockResolvedValue({
      success: true,
      summaries: [{ sessionKey: row.key, lastTimestamp: row.updatedAt, workspacePath: null }],
    });
    const chat = useChatStore.getState();
    await chat.loadSessions({ force: true });
    for (let i = 1; i <= 3; i++) {
      chat.handleSessionsChanged({ ts: 1 + i, session: { ...row, updatedAt: row.updatedAt + i } });
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().sessionLastActivity[row.key]).toBe(row.updatedAt + 3);
  });

  it.each([true, false])('keeps a single event lookup without applying an older timestamp (updated while pending=%s)', async (updated) => {
    const row = { key: 'agent:main:session-1790000000001', sessionId: 'original', updatedAt: 1_790_000_000_001 };
    const pending = deferred<Record<string, unknown>>();
    hostApiFetchMock.mockReturnValueOnce(pending.promise);
    const { useChatStore } = await import('@/stores/chat');
    const chat = useChatStore.getState();
    chat.handleSessionsChanged({ ts: 1, session: row });
    if (updated) chat.handleSessionsChanged({ ts: 2, session: { ...row, updatedAt: row.updatedAt + 1 } });
    pending.resolve({
      success: true,
      summaries: [{ sessionKey: row.key, lastTimestamp: row.updatedAt - 1, workspacePath: '/project' }],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().sessions).toContainEqual(expect.objectContaining({ key: row.key, workspacePath: '/project' }));
    expect(useChatStore.getState().sessionLastActivity[row.key]).toBe(updated ? row.updatedAt + 1 : row.updatedAt);
  });

  it('discards a delayed workspace result when a new transcript replaces the same event key', async () => {
    const row = { key: 'agent:main:session-1790000000001', sessionId: 'original', updatedAt: 1_790_000_000_001 };
    const pending = deferred<Record<string, unknown>>();
    hostApiFetchMock.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({
      success: true, summaries: [{ sessionKey: row.key, workspacePath: null }],
    });
    const { useChatStore } = await import('@/stores/chat');
    const chat = useChatStore.getState();
    chat.handleSessionsChanged({ ts: 1, session: row });
    chat.handleSessionsChanged({ ts: 2, session: { ...row, sessionId: 'replacement' } });
    pending.resolve({ success: true, summaries: [{ sessionKey: row.key, workspacePath: '/stale' }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
    const replacement = useChatStore.getState().sessions.find((entry) => entry.key === row.key);
    expect(replacement?.sessionId).toBe('replacement');
    expect(replacement?.workspacePath).toBeUndefined();
  });

  it.each([true, false])('retries only the failed workspace in a partial batch on refresh (selected=%s)', async (selected) => {
    const main = { key: 'agent:main:main', workspacePath: '/main' };
    const row = { key: 'agent:main:session-1790000000001', label: 'Project', updatedAt: 1000 };
    const other = { key: 'agent:coder:main', label: 'Other', updatedAt: 900 };
    const { useChatStore } = await import('@/stores/chat');
    const chat = useChatStore.getState();
    useChatStore.setState({ currentSessionKey: selected ? row.key : main.key });
    gatewayRpcMock.mockResolvedValue({ ts: 1, sessions: [main, row, other] });
    hostApiFetchMock.mockResolvedValueOnce({
      success: true,
      summaries: [
        { sessionKey: row.key, workspacePath: null, workspaceLookupFailed: true },
        { sessionKey: other.key, workspacePath: '/coder' },
      ],
    }).mockResolvedValueOnce({
      success: true, summaries: [{ sessionKey: row.key, workspacePath: '/project' }],
    });
    await chat.loadSessions({ force: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().sessions).toContainEqual(expect.objectContaining({ key: other.key, workspacePath: '/coder' }));
    await chat.loadSessions({ force: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(hostApiFetchMock).toHaveBeenLastCalledWith('/api/sessions/summaries', {
      method: 'POST', body: JSON.stringify({ sessionKeys: [row.key] }),
    });
    expect(useChatStore.getState().sessions).toContainEqual(expect.objectContaining({ key: row.key, workspacePath: '/project' }));
    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('retries failed workspace lookups on refresh while caching genuine misses (selected=%s)', async (selected) => {
    const main = { key: 'agent:main:main', workspacePath: '/main' };
    const row = { key: 'agent:main:session-1790000000001', label: 'Project', updatedAt: 1000 };
    const legacy = { key: 'agent:main:session-legacy', label: 'Legacy', updatedAt: 900 };
    const { useChatStore } = await import('@/stores/chat');
    const chat = useChatStore.getState();
    useChatStore.setState({ currentSessionKey: selected ? row.key : main.key });
    gatewayRpcMock.mockResolvedValue({ ts: 1, sessions: [main, row, legacy] });
    hostApiFetchMock.mockRejectedValueOnce(new Error('Temporarily unavailable')).mockResolvedValueOnce({
      success: true,
      summaries: [
        { sessionKey: row.key, workspacePath: '/project' },
        { sessionKey: legacy.key, workspacePath: null },
      ],
    });
    await chat.loadSessions({ force: true });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
    await chat.loadSessions({ force: true });
    expect(useChatStore.getState().sessions).toContainEqual(expect.objectContaining({ key: row.key, workspacePath: '/project' }));
    await chat.loadSessions({ force: true });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('restores a newly created session and its first-prompt title after catalog reconciliation removes the placeholder', async () => {
    const sessionKey = 'agent:main:session-raced';
    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: sessionKey,
      currentAgentId: 'main',
      sessions: [],
      sessionLabels: {},
    });

    useChatStore.getState().acknowledgeAcpSessionCreated(
      sessionKey,
      '/workspace',
      'Investigate the sidebar title race',
    );

    expect(useChatStore.getState().sessions).toContainEqual({
      key: sessionKey,
      displayName: sessionKey,
      workspacePath: '/workspace',
    });
    expect(useChatStore.getState().sessionLabels[sessionKey]).toBe(
      'Investigate the sidebar title race',
    );
  });

  it('keeps only the default main session special during label hydration', async () => {
    const { getSessionLabelHydrationCandidate } = await import('@/stores/chat/session-label-hydration');

    expect(getSessionLabelHydrationCandidate(
      { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
      {},
      {},
    )).toBeNull();

    expect(getSessionLabelHydrationCandidate(
      { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
      {},
      {},
      { includeWorkspacePath: true },
    )).toEqual({ sessionKey: 'agent:main:main', version: '0|1001|' });

    expect(getSessionLabelHydrationCandidate(
      { key: 'agent:main:main', displayName: 'agent:main:main', createdLocally: true },
      {},
      {},
    )).toBeNull();

    expect(getSessionLabelHydrationCandidate(
      { key: 'agent:main:main', displayName: 'agent:main:main' },
      {},
      {},
    )).toBeNull();

    expect(getSessionLabelHydrationCandidate(
      {
        key: 'agent:main:main',
        displayName: 'ClawX',
        derivedTitle: '[Working directory: ~/.openclaw/workspace]…',
        workspacePath: '~/.openclaw/workspace',
        updatedAt: 1001,
      },
      {},
      {},
      { includeWorkspacePath: true },
    )).toEqual({
      sessionKey: 'agent:main:main',
      version: '0|1001|[Working directory: ~/.openclaw/workspace]…',
    });

    expect(getSessionLabelHydrationCandidate(
      {
        key: 'agent:research:main',
        displayName: 'ACP',
        workspacePath: '/research-workspace',
        updatedAt: 1001,
      },
      {},
      {},
      { includeWorkspacePath: true },
    )).toEqual({ sessionKey: 'agent:research:main', version: '0|1001|' });
  });

  it('replaces OpenClaw UUID-date fallback labels with the first user prompt', async () => {
    const sessionKey = 'agent:main:session-fallback';
    const sessionId = '72e4b28b-8477-4e29-b57e-e14448fd42d0';
    const fallbackTitle = '72e4b28b (2026-07-22)';
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: sessionKey,
              sessionId,
              label: fallbackTitle,
              displayName: fallbackTitle,
              derivedTitle: fallbackTitle,
              updatedAt: 1_784_700_425_523,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1_784_700_425_524 },
          ],
        };
      }
      throw new Error(`Unexpected gateway RPC: ${method}`);
    });
    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/sessions/summaries') {
        return {
          success: true,
          summaries: [{
            sessionKey,
            firstUserText: '用浏览器打开B站',
            lastTimestamp: 1_784_700_425_523,
            workspacePath: '~/.openclaw/workspace',
          }],
        };
      }
      return { success: true, summaries: [] };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: { [sessionKey]: fallbackTitle },
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    await vi.waitFor(() => {
      expect(useChatStore.getState().sessionLabels[sessionKey]).toBe('用浏览器打开B站');
    });
    expect(useChatStore.getState().sessions.find((session) => session.key === sessionKey)?.sessionId)
      .toBe(sessionId);
  });

  it('strips ACP working-directory metadata from derived session titles', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: 'agent:main:session-a',
              displayName: 'Session A',
              derivedTitle: '[Working directory: ~/.openclaw/workspace]\n\nDerived prompt',
              updatedAt: 1000,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe('Derived prompt');
  });

  it('hydrates a cwd-only truncated derived title from the session summary', async () => {
    const sessionKey = 'agent:main:session-cwd-truncated';
    const workspacePath = '/Users/zhuoxu/workspace/clawx-playground';
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: sessionKey,
              displayName: 'ACP',
              derivedTitle: '[Working directory: ~/workspace/clawx-playground]…',
              updatedAt: 1_783_791_638_956,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1_783_791_638_957 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });
    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/sessions/summaries') {
        return {
          success: true,
          summaries: [{
            sessionKey,
            firstUserText: '当前目录有什么文件？解释。',
            lastTimestamp: 1_783_791_629_947,
            workspacePath,
          }],
        };
      }
      return { success: true, summaries: [] };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: sessionKey,
      currentAgentId: 'main',
      sessions: [{ key: sessionKey, workspacePath }],
      messages: [],
      sessionLabels: { [sessionKey]: '…' },
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    await vi.waitFor(() => {
      expect(useChatStore.getState().sessionLabels[sessionKey]).toBe('当前目录有什么文件？解释。');
    });
    expect(hostApiFetchMock).toHaveBeenCalledWith('/api/sessions/summaries', {
      method: 'POST',
      body: JSON.stringify({ sessionKeys: [sessionKey, 'agent:main:main'] }),
    });
  });

  it('hydrates a cwd-only truncated title for the canonical main session with a known workspace', async () => {
    const sessionKey = 'agent:main:main';
    const workspacePath = '~/.openclaw/workspace';
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [{
            key: sessionKey,
            displayName: 'ClawX',
            derivedTitle: '[Working directory: ~/.openclaw/workspace]…',
            workspacePath,
            updatedAt: 1_787_722_940_140,
          }],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });
    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/sessions/summaries') {
        return {
          success: true,
          summaries: [{
            sessionKey,
            firstUserText: '[Working directory: ~/.openclaw/workspace]\n\n给我写一个脚本',
            lastTimestamp: 1_787_722_940_140,
            workspacePath,
          }],
        };
      }
      return { success: true, summaries: [] };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: sessionKey,
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    await vi.waitFor(() => {
      expect(useChatStore.getState().sessionLabels[sessionKey]).toBe('给我写一个脚本');
    });
    expect(hostApiFetchMock).toHaveBeenCalledWith('/api/sessions/summaries', {
      method: 'POST',
      body: JSON.stringify({ sessionKeys: [sessionKey] }),
    });
  });

  it('truncates the prompt after removing an overlong cwd envelope from a derived session title', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: 'agent:main:session-a',
              displayName: 'Session A',
              derivedTitle: '[Working directory: /this/path/is/deliberately/made/longer/than/fifty/characters/for/the/test]\n\n012345678901234567890123456789012345678901234567890123456789',
              updatedAt: 1000,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe(
      '01234567890123456789012345678901234567890123456789…',
    );
  });

  it('preserves a consecutive user-authored cwd-looking line in a derived session title', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: 'agent:main:session-a',
              displayName: 'Session A',
              derivedTitle: '[Working directory: /first]\n\n[Working directory: /user-authored]\n\nFinal title',
              updatedAt: 1000,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe(
      '[Working directory: /user-authored]\n\nFinal title',
    );
  });

  it('preserves a non-leading user-authored cwd-looking line after derived-title cleanup', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: 'agent:main:session-a',
              displayName: 'Session A',
              derivedTitle: '[Working directory: /transport]\n\nKeep\n[Working directory: /user-authored]',
              updatedAt: 1000,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe(
      'Keep\n[Working directory: /user-authored]',
    );
  });

  it('removes a transport envelope exposed by metadata cleanup from derived session titles', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: 'agent:main:session-a',
              displayName: 'Session A',
              derivedTitle: '[Working directory: /first]\n\nSender: test-user\n[Working directory: /second]\n\nFinal title',
              updatedAt: 1000,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe('Final title');
  });

  it('strips ACP working-directory metadata from host session summaries', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: 1000 },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });
    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/sessions/summaries') {
        return {
          success: true,
          summaries: [{
            sessionKey: 'agent:main:session-a',
            firstUserText: '[Working directory: ~/.openclaw/workspace]\n\nSummary prompt',
            lastTimestamp: 1_700_000_000_000,
          }],
        };
      }
      return { success: true, summaries: [] };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    await vi.waitFor(() => {
      expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe('Summary prompt');
    });
  });

  it('preserves explicit session labels even when derived titles have ACP metadata', async () => {
    const explicitLabel = '[Working directory: /user-chosen]\n  Keep this manual title exactly as entered, including metadata-like text and whitespace.  ';
    const expectedDisplayLabel = '[Working directory: /user-chosen]\n  Keep this manu…';
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: 'agent:main:session-a',
              displayName: 'Session A',
              label: explicitLabel,
              derivedTitle: '[Working directory: ~/.openclaw/workspace]\n\nDerived prompt',
              updatedAt: 1000,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    const session = useChatStore.getState().sessions.find((item) => item.key === 'agent:main:session-a');
    expect(session?.label).toBe(explicitLabel);
    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe(expectedDisplayLabel);
    expect(useChatStore.getState().sessionLabels['agent:main:session-a']?.startsWith('[Working directory: /user-chosen]')).toBe(true);
  });

  it('keeps a formatted explicit backend label during repeated catalog and summary refreshes', async () => {
    const sessionKey = 'agent:main:session-a';
    const explicitLabel = '[Working directory: /user-chosen]\nManual title  ';
    const expectedDisplayLabel = '[Working directory: /user-chosen]\nManual title';
    let summaryRequests = 0;

    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            { key: sessionKey, displayName: 'Session A', label: explicitLabel, updatedAt: 1000 },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }
      throw new Error(`Unexpected gateway RPC: ${method}`);
    });
    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path !== '/api/sessions/summaries') return { success: true, summaries: [] };

      summaryRequests += 1;
      return summaryRequests === 1
        ? { success: true, summaries: [] }
        : {
            success: true,
            summaries: [{
              sessionKey,
              firstUserText: '[Working directory: ~/.openclaw/workspace]\n\nSummary automatic title',
              lastTimestamp: 2_000,
            }],
          };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: sessionKey,
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels[sessionKey]).toBe(expectedDisplayLabel);

    // Ensure automatic title writes must honor the raw backend label, not a cache hit.
    const sessionLabels = { ...useChatStore.getState().sessionLabels };
    delete sessionLabels[sessionKey];
    useChatStore.setState({ sessionLabels });
    expect(useChatStore.getState().sessionLabels[sessionKey]).toBeUndefined();

    await vi.waitFor(() => {
      expect(summaryRequests).toBe(1);
    });

    await useChatStore.getState().loadSessions({ force: true });

    expect(hostApiFetchMock.mock.calls.filter(
      ([path]) => path === '/api/sessions/summaries',
    )).toHaveLength(1);

    const state = useChatStore.getState();
    expect(state.sessionLabels[sessionKey]).toBe(expectedDisplayLabel);
    expect(state.sessions.find((session) => session.key === sessionKey)?.label).toBe(explicitLabel);
  });

  it('replaces a cached automatic title with a formatted explicit backend label', async () => {
    const sessionKey = 'agent:main:session-a';
    const explicitLabel = '[Working directory: /user-chosen]\n  This explicit backend title must replace the cached automatic title in full.  ';
    const expectedDisplayLabel = '[Working directory: /user-chosen]\n  This explicit …';
    let sessions: Array<Record<string, unknown>> = [
      {
        key: sessionKey,
        displayName: 'Session A',
        derivedTitle: '[Working directory: ~/.openclaw/workspace]\n\nDerived prompt',
        updatedAt: 1000,
      },
      { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
    ];
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return { sessions };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels[sessionKey]).toBe('Derived prompt');

    sessions = [
      {
        key: sessionKey,
        displayName: 'Session A',
        label: explicitLabel,
        updatedAt: 1002,
      },
      { key: 'agent:main:main', displayName: 'Main', updatedAt: 1003 },
    ];
    vi.advanceTimersByTime(1_500);

    await useChatStore.getState().loadSessions();

    const state = useChatStore.getState();
    const session = state.sessions.find((item) => item.key === sessionKey);
    expect(state.sessionLabels[sessionKey]).toBe(expectedDisplayLabel);
    expect(state.sessionLabels[sessionKey]?.startsWith('[Working directory: /user-chosen]')).toBe(true);
    expect(session?.label).toBe(explicitLabel);
  });

  it('falls back to a normalized derived title when an explicit label is whitespace only', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            {
              key: 'agent:main:session-a',
              displayName: 'Session A',
              label: ' \n\t ',
              derivedTitle: '[Working directory: ~/.openclaw/workspace]\n\nDerived prompt',
              updatedAt: 1000,
            },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();

    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe('Derived prompt');
  });

  it('hydrates existing sidebar session titles as soon as sessions load', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            { key: 'agent:main:session-a', displayName: 'ClawX', updatedAt: 1000 },
            { key: 'agent:main:session-b', displayName: 'ClawX', updatedAt: 1001 },
            { key: 'agent:research:main', displayName: 'ACP', workspacePath: '/research-workspace', updatedAt: 1002 },
            { key: 'agent:main:main', displayName: 'ClawX', updatedAt: 1003 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/chat/history') {
        throw new Error('No route for mocked chat host API');
      }
      if (path === '/api/chat/sessions') {
        return {
          success: true,
          result: {
            sessions: [
              { key: 'agent:main:session-a', displayName: 'ClawX', updatedAt: 1000 },
              { key: 'agent:main:session-b', displayName: 'ClawX', updatedAt: 1001 },
              { key: 'agent:research:main', displayName: 'ACP', workspacePath: '/research-workspace', updatedAt: 1002 },
              { key: 'agent:main:main', displayName: 'ClawX', updatedAt: 1003 },
            ],
          },
        };
      }
      return {
        success: true,
        summaries: [
          { sessionKey: 'agent:main:session-a', firstUserText: 'Alpha title', lastTimestamp: 1_700_000_000_100 },
          { sessionKey: 'agent:main:session-b', firstUserText: 'Beta title', lastTimestamp: 1_700_000_000_200 },
          { sessionKey: 'agent:research:main', firstUserText: 'Research title', lastTimestamp: 1_700_000_000_300 },
        ],
      };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions();
    await Promise.resolve();
    await Promise.resolve();

    expect(hostApiFetchMock).toHaveBeenCalledWith('/api/sessions/summaries', {
      method: 'POST',
      body: JSON.stringify({
        sessionKeys: ['agent:main:session-a', 'agent:main:session-b', 'agent:research:main', 'agent:main:main'],
      }),
    });
    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe('Alpha title');
    expect(useChatStore.getState().sessionLabels['agent:main:session-b']).toBe('Beta title');
    expect(useChatStore.getState().sessionLabels['agent:research:main']).toBe('Research title');
  });

  it('hydrates missing session labels and activity from host summaries', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: 1000 },
            { key: 'agent:main:session-b', displayName: 'Session B', updatedAt: 1001, label: 'Backend label' },
            { key: 'agent:main:session-c', displayName: 'Session C', updatedAt: 1002 },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1003 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/sessions/transcript')) {
        return { success: true, messages: [] };
      }
      if (path === '/api/sessions/summaries') {
        return {
          success: true,
          summaries: [
            {
              sessionKey: 'agent:main:session-c',
              firstUserText: 'needs label',
              lastTimestamp: 1_700_000_000_123,
            },
          ],
        };
      }
      return { success: true, summaries: [] };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: { 'agent:main:session-a': 'Already labeled' },
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    vi.advanceTimersByTime(1_500);
    await useChatStore.getState().loadSessions();
    await Promise.resolve();
    await Promise.resolve();

    expect(hostApiFetchMock).toHaveBeenCalledWith('/api/sessions/summaries', {
      method: 'POST',
      body: JSON.stringify({ sessionKeys: ['agent:main:session-a', 'agent:main:session-b', 'agent:main:session-c', 'agent:main:main'] }),
    });
    expect(useChatStore.getState().sessionLabels['agent:main:session-c']).toBe('needs label');
    expect(useChatStore.getState().sessionLastActivity['agent:main:session-c']).toBe(1_700_000_000_123);
  });

  it('does not re-request label hydration for unchanged sessions across repeated loadSessions calls', async () => {
    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: 1000 },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/chat/history') {
        throw new Error('No route for mocked chat host API');
      }
      if (path === '/api/chat/sessions') {
        return {
          success: true,
          result: {
            sessions: [
              { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: 1000 },
              { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
            ],
          },
        };
      }
      return {
        success: true,
        summaries: [
          { sessionKey: 'agent:main:session-a', firstUserText: null, lastTimestamp: null },
        ],
      };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    vi.advanceTimersByTime(1_500);
    await useChatStore.getState().loadSessions();
    await Promise.resolve();
    await Promise.resolve();

    vi.advanceTimersByTime(1_500);
    await useChatStore.getState().loadSessions();
    await Promise.resolve();
    await Promise.resolve();

    const summaryCalls = hostApiFetchMock.mock.calls.filter(([path]) => path === '/api/sessions/summaries');
    expect(summaryCalls).toHaveLength(1);
  });

  it('re-requests a session summary when updatedAt changes after an empty result', async () => {
    let sessionVersion = 1000;

    gatewayRpcMock.mockImplementation(async (method: string) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: sessionVersion },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method}`);
    });

    let summaryCall = 0;
    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/chat/history') {
        throw new Error('No route for mocked chat host API');
      }
      if (path === '/api/chat/sessions') {
        return {
          success: true,
          result: {
            sessions: [
              { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: sessionVersion },
              { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
            ],
          },
        };
      }
      summaryCall += 1;
      return summaryCall === 1
        ? {
            success: true,
            summaries: [
              { sessionKey: 'agent:main:session-a', firstUserText: null, lastTimestamp: null },
            ],
          }
        : {
            success: true,
            summaries: [
              { sessionKey: 'agent:main:session-a', firstUserText: 'new label', lastTimestamp: 1_700_000_000_999 },
            ],
          };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [],
      messages: [],
      sessionLabels: {},
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    vi.advanceTimersByTime(1_500);
    await useChatStore.getState().loadSessions();
    await Promise.resolve();
    await Promise.resolve();

    sessionVersion = 2000;
    vi.advanceTimersByTime(1_500);
    await useChatStore.getState().loadSessions();
    await Promise.resolve();
    await Promise.resolve();

    const summaryCalls = hostApiFetchMock.mock.calls.filter(([path]) => path === '/api/sessions/summaries');
    expect(summaryCalls[0]).toEqual([
      '/api/sessions/summaries',
      {
        method: 'POST',
        body: JSON.stringify({ sessionKeys: ['agent:main:session-a', 'agent:main:main'] }),
      },
    ]);
    expect(summaryCalls[1]).toEqual([
      '/api/sessions/summaries',
      {
        method: 'POST',
        body: JSON.stringify({ sessionKeys: ['agent:main:session-a'] }),
      },
    ]);
    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe('new label');
  });

  it('preserves user-renamed labels when visible session summaries refresh', async () => {
    gatewayRpcMock.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'sessions.list') {
        return {
          sessions: [
            { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: 1000 },
            { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
          ],
        };
      }

      throw new Error(`Unexpected gateway RPC: ${method} ${JSON.stringify(params)}`);
    });

    hostApiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/sessions/summaries') {
        return {
          success: true,
          summaries: [
            {
              sessionKey: 'agent:main:session-a',
              firstUserText: 'original first message',
              lastTimestamp: 1_700_000_000_000,
            },
          ],
        };
      }
      return { success: true, summaries: [] };
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: 'agent:main:main',
      currentAgentId: 'main',
      sessions: [
        { key: 'agent:main:session-a', displayName: 'Session A', updatedAt: 1000 },
        { key: 'agent:main:main', displayName: 'Main', updatedAt: 1001 },
      ],
      messages: [],
      sessionLabels: { 'agent:main:session-a': 'Custom name' },
      sessionLastActivity: {},
      sending: false,
      activeRunId: null,
      streamingText: '',
      streamingMessage: null,
      streamingTools: [],
      pendingFinal: false,
      lastUserMessageAt: null,
      pendingToolImages: [],
      error: null,
      loading: false,
      thinkingLevel: null,
      runError: null,
    });

    await useChatStore.getState().loadSessions({ force: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(useChatStore.getState().sessionLabels['agent:main:session-a']).toBe('Custom name');
  });

  it('drops a stale background summary after buffered delete-recreate and applies the new incarnation', async () => {
    const sessionKey = 'agent:main:recreated-background';
    const unrelatedKey = 'agent:main:unrelated-background';
    const secondList = deferred<Record<string, unknown>>();
    const oldSummary = deferred<Record<string, unknown>>();
    const newSummary = deferred<Record<string, unknown>>();
    let listCalls = 0;
    let summaryCalls = 0;

    gatewayRpcMock.mockImplementation((method: string) => {
      if (method !== 'sessions.list') return Promise.resolve({ messages: [] });
      listCalls += 1;
      if (listCalls === 1) {
        return Promise.resolve({
          ts: 10,
          sessions: [
            { key: sessionKey, updatedAt: 1_700_000_000_000 },
            { key: unrelatedKey, label: 'Unrelated', workspacePath: '/unrelated' },
          ],
        });
      }
      return secondList.promise;
    });
    hostApiFetchMock.mockImplementation((path: string) => {
      if (path !== '/api/sessions/summaries') return Promise.resolve({ success: true });
      summaryCalls += 1;
      return summaryCalls === 1 ? oldSummary.promise : newSummary.promise;
    });

    const { useChatStore } = await import('@/stores/chat');
    useChatStore.setState({
      currentSessionKey: sessionKey,
      currentAgentId: 'main',
      sessions: [
        { key: sessionKey, updatedAt: 1_700_000_000_000 },
        { key: unrelatedKey, label: 'Unrelated', workspacePath: '/unrelated' },
      ],
      sessionLabels: { [unrelatedKey]: 'Unrelated' },
      sessionLastActivity: { [unrelatedKey]: 1_700_000_009_000 },
    });

    const firstLoading = useChatStore.getState().loadSessions({ force: true, gatewayGeneration: 1 });
    await vi.waitFor(() => expect(summaryCalls).toBe(1));
    const reloading = useChatStore.getState().loadSessions({ force: true, gatewayGeneration: 2 });
    oldSummary.resolve({
      success: true,
      summaries: [{
        sessionKey,
        firstUserText: 'stale title',
        lastTimestamp: 1_700_000_001_000,
        workspacePath: '/stale',
      }],
    });
    await vi.waitFor(() => expect(listCalls).toBe(2));
    useChatStore.getState().handleSessionsChanged({ sessionKey, reason: 'delete', ts: 21 });
    useChatStore.getState().handleSessionsChanged({
      key: sessionKey,
      ts: 22,
      session: { key: sessionKey, updatedAt: 1_700_000_000_000 },
    });
    secondList.resolve({
      ts: 20,
      sessions: [
        { key: sessionKey, updatedAt: 1_700_000_000_000 },
        { key: unrelatedKey, label: 'Unrelated', workspacePath: '/unrelated' },
      ],
    });
    await vi.waitFor(() => expect(summaryCalls).toBe(2));
    expect(useChatStore.getState().sessionLabels[sessionKey]).toBeUndefined();
    expect(useChatStore.getState().sessions.find((session) => session.key === sessionKey)?.workspacePath).toBeUndefined();

    newSummary.resolve({
      success: true,
      summaries: [{
        sessionKey,
        firstUserText: 'fresh title',
        lastTimestamp: 1_700_000_002_000,
        workspacePath: '/fresh',
      }],
    });
    await Promise.all([firstLoading, reloading]);
    await vi.waitFor(() => {
      expect(useChatStore.getState().sessionLabels[sessionKey]).toBe('fresh title');
    });
    expect(useChatStore.getState().sessionLastActivity[sessionKey]).toBe(1_700_000_002_000);
    expect(useChatStore.getState().sessions.find((session) => session.key === sessionKey)?.workspacePath).toBe('/fresh');
    expect(useChatStore.getState().sessionLabels[unrelatedKey]).toBe('Unrelated');
    expect(useChatStore.getState().sessionLastActivity[unrelatedKey]).toBe(1_700_000_009_000);
  });

});
