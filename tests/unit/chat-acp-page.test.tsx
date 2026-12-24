import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Chat } from '@/pages/Chat';
import { useComposerDraftStore } from '@/stores/composer-drafts';
import { hostApi } from '@/lib/host-api';
import type { AcpTimelineSnapshot } from '@/lib/acp/timeline-types';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

const { acpState, agentsState, artifactPanelState, artifactPanelProps, chatState, gatewayState, settingsState } = vi.hoisted(() => ({
  acpState: {
    timeline: {
      sessionId: 'agent:main:main',
      loadGeneration: 1,
      itemOrder: ['msg-user:0', 'tool:list-files', 'msg-assistant:0'],
      itemsById: {
        'msg-user:0': {
          kind: 'message-segment',
          id: 'msg-user:0',
          role: 'user',
          messageId: 'msg-user',
          segmentIndex: 0,
          parts: [{ kind: 'markdown', text: 'List project files' }],
        },
        'tool:list-files': {
          kind: 'tool-call',
          id: 'tool:list-files',
          toolCallId: 'list-files',
          title: 'List files',
          status: 'completed',
          outputParts: [{ kind: 'markdown', text: 'src/pages/Chat/index.tsx' }],
          locations: [],
        },
        'msg-assistant:0': {
          kind: 'message-segment',
          id: 'msg-assistant:0',
          role: 'assistant',
          messageId: 'msg-assistant',
          segmentIndex: 0,
          parts: [{ kind: 'markdown', text: 'The Chat page is in src/pages/Chat.' }],
        },
      },
      metadata: {},
      openMessageSegments: {},
      segmentCounts: {},
    } as AcpTimelineSnapshot,
    loading: false,
    sending: false,
    pendingImageGenerationTaskIds: [] as string[],
    cancelling: false,
    error: null as string | null,
    activeSessionKey: 'agent:main:main' as string | null,
    workspaceRoot: null as string | null,
    cwd: null as string | null,
    acceptedPromptSessionKeys: [] as string[],
    prepareLocalSession: vi.fn(),
    loadSession: vi.fn(),
    sendPrompt: vi.fn(),
    cancel: vi.fn(),
    respondPermission: vi.fn(),
    clearError: vi.fn(),
  },
  agentsState: {
    defaultAgentId: 'main' as string | null,
    agents: [{ id: 'main', name: 'Main', workspace: '/workspace', mainSessionKey: 'agent:main:main' }],
    loading: false,
    error: null as string | null,
    fetchAgents: vi.fn(),
  },
  artifactPanelState: {
    open: false,
    widthPct: 40,
    openChanges: vi.fn(),
    openPreview: vi.fn(),
    close: vi.fn(),
  },
  artifactPanelProps: [] as Array<{ fileGroups: unknown[]; uniqueFileCount: number; agent: unknown; runStartedAt?: number | null }>,
  chatState: {
    sessions: [],
    currentSessionKey: 'agent:main:main',
    currentAgentId: 'main',
    sessionLabels: {},
    selectAcpSession: vi.fn(),
    acknowledgeAcpSessionCreated: vi.fn(),
  },
  gatewayState: {
    status: { state: 'running', gatewayReady: true, port: 18789 },
  },
  settingsState: {
    chatWorkspacePath: '/workspace',
    setChatWorkspacePath: vi.fn(),
  },
}));

const ensureAcpChatSubscriptions = vi.hoisted(() => vi.fn());
const resolveWorkspaceContext = vi.hoisted(() => vi.fn());
const openDialog = vi.hoisted(() => vi.fn());
const setSessionModel = vi.hoisted(() => vi.fn());
const targetPromptAdmitted = vi.hoisted(() => vi.fn());

vi.mock('@/lib/host-api', () => ({
  hostApi: {
    sessions: { setModel: setSessionModel, getWorkspace: vi.fn() },
    chat: {
      getAcpSessionFamily: vi.fn(async () => ({ success: true, current: null, children: [] })),
    },
    dialog: { open: openDialog },
    files: { resolveWorkspaceContext },
  },
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn() },
}));

vi.mock('@/stores/acp-chat-session', () => ({
  ensureAcpChatSubscriptions,
  useAcpChatSessionStore: Object.assign((selector: (state: typeof acpState) => unknown) => selector(acpState), {
    getState: () => acpState,
  }),
}));

vi.mock('@/stores/agents', () => ({
  useAgentsStore: (selector: (state: typeof agentsState) => unknown) => selector(agentsState),
}));

vi.mock('@/stores/artifact-panel', () => ({
  useArtifactPanel: (selector: (state: typeof artifactPanelState) => unknown) => selector(artifactPanelState),
}));

vi.mock('@/stores/chat', () => ({
  useChatStore: Object.assign((selector: (state: typeof chatState) => unknown) => selector(chatState), {
    getState: () => chatState,
  }),
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: (selector: (state: typeof settingsState) => unknown) => selector(settingsState),
}));

vi.mock('@/stores/gateway', () => ({
  useGatewayStore: (selector: (state: typeof gatewayState) => unknown) => selector(gatewayState),
}));

vi.mock('@/hooks/use-stick-to-bottom-instant', () => ({
  useStickToBottomInstant: () => ({
    contentRef: { current: null },
    scrollRef: { current: null },
    scrollToBottom: vi.fn(),
    isAtBottom: true,
  }),
}));

vi.mock('@/pages/Chat/ChatToolbar', () => ({
  ChatToolbar: () => <div data-testid="mock-chat-toolbar" />,
}));

vi.mock('@/pages/Chat/ChatInput', () => ({
  ChatInput: ({
    disabled,
    sendDisabled,
    onSend,
    onStop,
    sending,
    welcome,
    workspaceLabel,
    workspacePath,
    workspaceReadOnly,
  }: {
    welcome?: boolean;
    disabled?: boolean;
    sendDisabled?: boolean;
    onSend: (text: string, attachments?: Array<Record<string, unknown>>, targetAgentId?: string | null) => Promise<boolean>;
    onStop?: () => void;
    sending?: boolean;
    workspaceLabel?: string;
    workspacePath?: string;
    workspaceReadOnly?: boolean;
    onSelectWorkspace?: (path: string) => void;
  }) => (
    <div data-testid="mock-chat-input" data-send-disabled={!!sendDisabled} data-disabled={disabled ? 'true' : 'false'} data-sending={sending ? 'true' : 'false'}>
      {welcome && <div data-testid="acp-chat-empty-state">What can I do for you?</div>}
      <span data-testid="mock-workspace-label">{workspaceLabel}</span>
      <span data-testid="mock-workspace-path">{workspacePath}</span>
      <span data-testid="mock-workspace-readonly">{workspaceReadOnly ? 'readonly' : 'editable'}</span>
      <button
        type="button"
        data-testid="mock-send"
        onClick={() => onSend('Ship it', [
          {
            status: 'ready',
            id: 'staged-ready',
            stagedPath: '/tmp/ready.png',
            sourceKind: 'path',
            fileName: 'ready.png',
            mimeType: 'image/png',
          },
          {
            status: 'staging',
            id: 'staged-pending',
            stagedPath: '/tmp/staging.txt',
            sourceKind: 'path',
            fileName: 'staging.txt',
            mimeType: 'text/plain',
          },
        ], null)}
      >
        send
      </button>
      <button type="button" data-testid="mock-stop" onClick={onStop}>stop</button>
      <button type="button" data-testid="mock-send-target" onClick={() => {
        void onSend('Ask research', undefined, 'research').then(targetPromptAdmitted);
      }}>send target</button>
    </div>
  ),
}));

vi.mock('@/components/file-preview/ResponsiveArtifactPanel', () => ({
  default: (props: { fileGroups: unknown[]; uniqueFileCount: number; agent: unknown; runStartedAt?: number | null }) => {
    artifactPanelProps.push(props);
    return <div data-testid="mock-artifact-panel" />;
  },
}));

vi.mock('@/components/file-preview/PanelResizeDivider', () => ({
  PanelResizeDivider: () => null,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: string | Record<string, unknown>) => {
      if (typeof options === 'string') return options;
      const labels: Record<string, string> = {
        'acp.tool': 'Tool',
        'acp.completed': 'Completed',
        'acp.loadFailed': 'Load failed',
        'acp.promptFailed': 'Prompt failed',
        'acp.dismiss': 'Dismiss',
        'acp.unsupportedContent': 'Unsupported content',
        'workspace.retry': 'Retry',
        'workspace.unavailable.title': 'Workspace unavailable',
        'workspace.unavailable.description': `This folder is unavailable: ${String(options?.path ?? '')}`,
        'workspace.unavailable.boundDescription': `This chat workspace is unavailable: ${String(options?.path ?? '')}`,
        'workspace.unavailable.chooseAction': 'Choose workspace',
        'toolbar.currentAgent': `Talking to ${String(options?.agent ?? '')}`,
        'welcome.subtitle': 'What can I do for you?',
      };
      return labels[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

function emptyTimeline(): AcpTimelineSnapshot {
  return {
    sessionId: 'agent:main:main',
    loadGeneration: 1,
    itemOrder: [],
    itemsById: {},
    metadata: {},
    openMessageSegments: {},
    segmentCounts: {},
  };
}

function populatedTimeline(): AcpTimelineSnapshot {
  return {
    ...emptyTimeline(),
    itemOrder: ['msg-user:0', 'tool:list-files', 'msg-assistant:0'],
    itemsById: {
      'msg-user:0': {
        kind: 'message-segment',
        id: 'msg-user:0',
        role: 'user',
        messageId: 'msg-user',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'List project files' }],
      },
      'tool:list-files': {
        kind: 'tool-call',
        id: 'tool:list-files',
        toolCallId: 'list-files',
        title: 'List files',
        status: 'completed',
        outputParts: [{ kind: 'markdown', text: 'src/pages/Chat/index.tsx' }],
        locations: [],
      },
      'msg-assistant:0': {
        kind: 'message-segment',
        id: 'msg-assistant:0',
        role: 'assistant',
        messageId: 'msg-assistant',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'The Chat page is in src/pages/Chat.' }],
      },
    },
  };
}

function deferredPromise() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('ACP Chat page', () => {
  beforeEach(() => {
    setSessionModel.mockReset().mockImplementation(async (_key, modelRef) => ({ modelRef }));
    useComposerDraftStore.setState(useComposerDraftStore.getInitialState());
    vi.mocked(hostApi.chat.getAcpSessionFamily).mockClear();
    targetPromptAdmitted.mockReset();
    ensureAcpChatSubscriptions.mockReset();
    acpState.loading = false;
    acpState.sending = false;
    acpState.cancelling = false;
    acpState.error = null;
    acpState.activeSessionKey = 'agent:main:main';
    acpState.workspaceRoot = null;
    acpState.cwd = null;
    acpState.acceptedPromptSessionKeys = [];
    acpState.timeline = populatedTimeline();
    acpState.prepareLocalSession.mockReset();
    acpState.prepareLocalSession.mockImplementation((input: { sessionKey: string; workspaceRoot: string; cwd: string }) => {
      acpState.activeSessionKey = input.sessionKey;
      acpState.workspaceRoot = input.workspaceRoot;
      acpState.cwd = input.cwd;
      acpState.timeline = { ...emptyTimeline(), sessionId: input.sessionKey };
    });
    acpState.loadSession.mockReset();
    acpState.loadSession.mockImplementation(async (input: { sessionKey: string; workspaceRoot: string; cwd: string }) => {
      acpState.activeSessionKey = input.sessionKey;
      acpState.workspaceRoot = input.workspaceRoot;
      acpState.cwd = input.cwd;
      return true;
    });
    acpState.sendPrompt.mockReset();
    acpState.sendPrompt.mockImplementation(async (input: { sessionKey: string }) => {
      if (acpState.activeSessionKey === input.sessionKey) {
        acpState.acceptedPromptSessionKeys.push(input.sessionKey);
      }
      return acpState.activeSessionKey === input.sessionKey;
    });
    acpState.cancel.mockReset();
    acpState.respondPermission.mockReset();
    acpState.clearError.mockReset();
    agentsState.agents = [{ id: 'main', name: 'Main', workspace: '/workspace', mainSessionKey: 'agent:main:main' }];
    agentsState.loading = false;
    agentsState.defaultAgentId = 'main';
    agentsState.error = null;
    agentsState.fetchAgents.mockReset();
    agentsState.fetchAgents.mockReturnValue(new Promise<void>(() => {}));
    artifactPanelState.open = false;
    artifactPanelState.close.mockReset();
    artifactPanelProps.length = 0;
    vi.mocked(hostApi.sessions.getWorkspace).mockReset().mockResolvedValue({ workspacePath: null });
    resolveWorkspaceContext.mockReset();
    resolveWorkspaceContext.mockImplementation(async (input: { workspaceRoot: string; executionCwd: string }) => ({
      ok: true,
      workspaceRoot: input.workspaceRoot,
      executionCwd: input.executionCwd,
    }));
    openDialog.mockReset();
    chatState.sessions = [{ key: 'agent:main:main', workspacePath: '/workspace' }];
    chatState.currentSessionKey = 'agent:main:main';
    chatState.currentAgentId = 'main';
    chatState.selectAcpSession.mockReset();
    chatState.selectAcpSession.mockImplementation((sessionKey: string, workspacePath?: string) => {
      chatState.currentSessionKey = sessionKey;
      chatState.currentAgentId = sessionKey.split(':')[1] || 'main';
      const existingSession = chatState.sessions.find((session) => session.key === sessionKey);
      if (existingSession) {
        chatState.sessions = chatState.sessions.map((session) => (
          session.key === sessionKey
            ? { ...session, workspacePath: workspacePath ?? session.workspacePath }
            : session
        ));
      } else {
        chatState.sessions = [...chatState.sessions, { key: sessionKey, workspacePath, createdLocally: true }];
      }
    });
    chatState.acknowledgeAcpSessionCreated.mockReset();
    settingsState.chatWorkspacePath = '/workspace';
    settingsState.setChatWorkspacePath.mockReset();
    gatewayState.status = { state: 'running', gatewayReady: true, port: 18789 };
  });

  it('renders ACP inline timeline content', async () => {
    const { container } = render(<Chat />);

    expect(screen.getByTestId('acp-chat-timeline')).toBeInTheDocument();
    expect(screen.getByText('List project files')).toBeInTheDocument();
    expect(screen.getByTestId('acp-tool-call-card')).toHaveTextContent('List files');
    expect(screen.getByTestId('acp-tool-call-card')).toHaveTextContent('src/pages/Chat/index.tsx');
    expect(screen.getByText('The Chat page is in src/pages/Chat.')).toBeInTheDocument();
    expect(Array.from(container.querySelectorAll('[data-acp-item-id]')).map((node) => node.getAttribute('data-acp-item-id'))).toEqual([
      'msg-user:0',
      'tool:list-files',
      'msg-assistant:0',
    ]);

    await waitFor(() => {
      expect(ensureAcpChatSubscriptions).toHaveBeenCalled();
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey: 'agent:main:main', workspaceRoot: '/workspace', cwd: '/workspace',
      });
    });
  });

  it('sends ready staged attachments and cancels through the ACP session store', async () => {
    acpState.workspaceRoot = '/workspace';
    acpState.cwd = '/workspace';

    render(<Chat />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    fireEvent.click(screen.getByTestId('mock-send'));
    expect(acpState.sendPrompt).toHaveBeenCalledWith({
      messageId: expect.stringMatching(/^user:/),
      sessionKey: 'agent:main:main',
      cwd: '/workspace',
      message: 'Ship it',
      media: [{
        filePath: '/tmp/ready.png', stagingId: 'staged-ready', sourceKind: 'path', fileName: 'ready.png', mimeType: 'image/png',
      }],
    });

    fireEvent.click(screen.getByTestId('mock-stop'));
    expect(acpState.cancel).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('handles a late dispatch failure after leaving Chat (deleted = %s)', async (deleted) => {
    const key = chatState.currentSessionKey;
    const pending = deferredPromise();
    acpState.workspaceRoot = acpState.cwd = '/workspace';
    acpState.sendPrompt.mockImplementationOnce(() => pending.promise.then(() => false));
    const { unmount } = render(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false'));
    fireEvent.click(screen.getByTestId('mock-send'));
    const id = acpState.sendPrompt.mock.calls[0][0].messageId;
    unmount();
    chatState.currentSessionKey = 'agent:main:other';
    acpState.activeSessionKey = chatState.currentSessionKey;
    acpState.error = 'Unrelated session error';
    if (deleted) useComposerDraftStore.getState().clearDraft(key);
    await act(async () => pending.resolve());
    const { failedPrompts } = useComposerDraftStore.getState();
    expect(failedPrompts[chatState.currentSessionKey]).toBeUndefined();
    if (deleted) expect(failedPrompts[key]).toBeUndefined();
    else expect(failedPrompts[key]).toMatchObject([{ id, text: 'Ship it', error: '' }]);
  });

  it('waits for the canonical main workspace instead of first replaying a stale directory', async () => {
    const deferred = deferredPromise();
    agentsState.agents = [];
    agentsState.loading = false;
    agentsState.fetchAgents.mockReturnValue(deferred.promise);
    settingsState.chatWorkspacePath = '/global-workspace';
    chatState.sessions = [{ key: 'agent:main:main', workspacePath: '/session-workspace' }];

    const { rerender } = render(<Chat />);

    await act(async () => {});
    expect(resolveWorkspaceContext).not.toHaveBeenCalled();
    expect(acpState.loadSession).not.toHaveBeenCalled();

    agentsState.agents = [{ id: 'main', name: 'Main', workspace: '/resolved-workspace', mainSessionKey: 'agent:main:main' }];
    deferred.resolve();
    rerender(<Chat />);

    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey: 'agent:main:main',
        workspaceRoot: '/resolved-workspace',
        cwd: '/resolved-workspace',
      });
    });
    expect(acpState.loadSession).toHaveBeenCalledTimes(1);
  });

  it('keeps a cold draft editable but blocks submission until its assistant is known', async () => {
    agentsState.agents = [];
    chatState.currentSessionKey = 'agent:main:session-cold';
    chatState.sessions = [{ key: chatState.currentSessionKey, createdLocally: true }];
    const { rerender } = render(<Chat />);
    await waitFor(() => expect(resolveWorkspaceContext).toHaveBeenCalled());
    expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-send-disabled', 'true');
    fireEvent.click(screen.getByTestId('mock-send'));
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(acpState.sendPrompt).not.toHaveBeenCalled();

    agentsState.error = 'offline';
    rerender(<Chat />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(agentsState.fetchAgents).toHaveBeenCalledTimes(2);
    agentsState.error = null;
    agentsState.agents = [{ id: 'work', name: 'Work', workspace: '/work', mainSessionKey: 'agent:work:main' }];
    chatState.currentSessionKey = 'agent:work:session-cold';
    chatState.currentAgentId = 'work';
    chatState.sessions = [{ key: chatState.currentSessionKey, createdLocally: true }];
    settingsState.chatWorkspacePath = '/work';
    rerender(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-send-disabled', 'false'));
    expect(acpState.sendPrompt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('mock-send'));
    await waitFor(() => expect(acpState.sendPrompt).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sessionKey: 'agent:work:session-cold', cwd: '/work' }),
    ));
  });

  it('blocks a provisional main recipient without a lookup error until the user selects it', async () => {
    agentsState.defaultAgentId = null;
    agentsState.agents.push({ id: 'writer', name: 'Writer', workspace: '/writer', mainSessionKey: 'agent:writer:main' });
    const key = 'agent:main:session-cold';
    chatState.currentSessionKey = key;
    chatState.sessions = [{ key, createdLocally: true }];
    const view = render(<Chat />);
    await waitFor(() => expect(resolveWorkspaceContext).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-send-disabled', 'true');
    fireEvent.click(screen.getByTestId('mock-send'));
    expect(acpState.sendPrompt).not.toHaveBeenCalled();
    expect(acpState.loadSession).not.toHaveBeenCalled();
    chatState.sessions = [{ key, createdLocally: true, agentSelected: true }];
    view.rerender(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-send-disabled', 'false'));
    expect(acpState.sendPrompt).not.toHaveBeenCalled();
  });

  it('prepares a local draft without loading ACP and applies its staged model on first send', async () => {
    const sessionKey = 'agent:main:session-1';
    acpState.activeSessionKey = null;
    chatState.currentSessionKey = sessionKey;
    chatState.sessions = [{ key: sessionKey, createdLocally: true }];
    useComposerDraftStore.getState().setModelRef(sessionKey, 'custom-id/model');

    render(<Chat />);

    await waitFor(() => {
      expect(acpState.prepareLocalSession).toHaveBeenCalledWith({
        sessionKey, workspaceRoot: '/workspace', cwd: '/workspace',
      });
      expect(resolveWorkspaceContext).toHaveBeenCalled();
    });
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(setSessionModel).not.toHaveBeenCalled();
    expect(chatState.acknowledgeAcpSessionCreated).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('mock-send'));
    await waitFor(() => expect(acpState.sendPrompt).toHaveBeenCalled());
    expect(acpState.loadSession).toHaveBeenCalledExactlyOnceWith({
      sessionKey, workspaceRoot: '/workspace', cwd: '/workspace', createIfMissing: true,
    });
    expect(setSessionModel).toHaveBeenCalledWith(sessionKey, 'custom-id/model', { createIfMissing: true });
    expect(setSessionModel.mock.invocationCallOrder[0]).toBeLessThan(acpState.sendPrompt.mock.invocationCallOrder[0]);
    expect(acpState.sendPrompt).toHaveBeenCalledWith(expect.objectContaining({ sessionKey }));
    expect(chatState.acknowledgeAcpSessionCreated).toHaveBeenCalledWith(sessionKey, '/workspace', 'Ship it');
  });

  it('waits for the selected catalog entry and Gateway readiness before replaying an existing conversation', async () => {
    const sessionKey = 'agent:main:hydrated-workspace';
    acpState.activeSessionKey = null;
    chatState.sessions = [];
    chatState.currentSessionKey = sessionKey;

    const { rerender } = render(<Chat />);

    await waitFor(() => expect(resolveWorkspaceContext).toHaveBeenCalled());
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(chatState.selectAcpSession).not.toHaveBeenCalled();
    expect(hostApi.chat.getAcpSessionFamily).not.toHaveBeenCalled();

    gatewayState.status = { state: 'running', gatewayReady: false, port: 18789 };
    chatState.sessions = [{ key: sessionKey, workspacePath: '/hydrated-workspace' }];
    rerender(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false'));
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(hostApi.chat.getAcpSessionFamily).not.toHaveBeenCalled();

    gatewayState.status = { state: 'running', gatewayReady: true, port: 18789 };
    rerender(<Chat />);
    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledExactlyOnceWith({
        sessionKey, workspaceRoot: '/hydrated-workspace', cwd: '/hydrated-workspace',
      });
    });
    expect(hostApi.chat.getAcpSessionFamily).toHaveBeenCalledExactlyOnceWith({ sessionKey });
  });

  it('defers placeholder creation until send and retries failed first-send ACP creation', async () => {
    const sessionKey = 'agent:main:session-auto-retry';
    chatState.sessions = [{
      key: sessionKey,
      displayName: sessionKey,
      workspacePath: '/workspace',
      createdLocally: true,
    }];
    chatState.currentSessionKey = sessionKey;
    acpState.activeSessionKey = null;
    acpState.workspaceRoot = null;
    acpState.cwd = null;
    acpState.timeline = { ...emptyTimeline(), sessionId: sessionKey };
    acpState.loadSession
      .mockResolvedValueOnce(false)
      .mockImplementation(async (input: { sessionKey: string; workspaceRoot: string; cwd: string }) => {
        acpState.activeSessionKey = input.sessionKey;
        acpState.workspaceRoot = input.workspaceRoot;
        acpState.cwd = input.cwd;
        return true;
      });

    const { rerender } = render(<Chat />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    expect(acpState.loadSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('mock-send'));
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalledTimes(1));
    expect(acpState.loadSession).toHaveBeenLastCalledWith({
      sessionKey,
      workspaceRoot: '/workspace',
      cwd: '/workspace',
      createIfMissing: true,
    });
    expect(chatState.acknowledgeAcpSessionCreated).not.toHaveBeenCalled();
    expect(acpState.sendPrompt).not.toHaveBeenCalled();

    rerender(<Chat />);
    fireEvent.click(screen.getByTestId('mock-send'));

    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledTimes(2);
      expect(acpState.loadSession).toHaveBeenLastCalledWith({
        sessionKey,
        workspaceRoot: '/workspace',
        cwd: '/workspace',
        createIfMissing: true,
      });
      expect(chatState.acknowledgeAcpSessionCreated).toHaveBeenCalledWith(
        sessionKey,
        '/workspace',
        'Ship it',
      );
      expect(acpState.sendPrompt).toHaveBeenCalledWith(expect.objectContaining({ sessionKey }));
    });
  });

  it('uses the bound session workspace even without a default assistant', async () => {
    agentsState.defaultAgentId = null;
    chatState.sessions = [{ key: 'agent:main:session-a', workspacePath: '/Users/alex/workspace/ClawX' }];
    chatState.currentSessionKey = 'agent:main:session-a';
    acpState.activeSessionKey = null;
    acpState.loadSession.mockResolvedValue(true);

    render(<Chat />);

    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey: 'agent:main:session-a',
        workspaceRoot: '/Users/alex/workspace/ClawX',
        cwd: '/Users/alex/workspace/ClawX',
      });
    });
    expect(screen.getByTestId('mock-workspace-path')).toHaveTextContent('/Users/alex/workspace/ClawX');
    expect(screen.getByTestId('mock-workspace-readonly')).toHaveTextContent('readonly');
  });

  it('resolves just the selected session before any ACP load or send', async () => {
    const sessionKey = 'agent:main:session-a';
    const pending = deferredPromise();
    vi.mocked(hostApi.sessions.getWorkspace).mockImplementationOnce(async () => {
      await pending.promise;
      return { workspacePath: '/project' };
    });
    chatState.sessions = [{ key: sessionKey }, { key: 'agent:main:session-b' }];
    chatState.currentSessionKey = sessionKey;
    render(<Chat />);

    expect(hostApi.sessions.getWorkspace).toHaveBeenCalledExactlyOnceWith(sessionKey);
    fireEvent.click(screen.getByTestId('mock-send'));
    expect(resolveWorkspaceContext).not.toHaveBeenCalled();
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(acpState.sendPrompt).not.toHaveBeenCalled();

    await act(async () => pending.resolve());
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalledExactlyOnceWith({
      sessionKey, workspaceRoot: '/project', cwd: '/project',
    }));
    expect(screen.getByTestId('mock-workspace-path')).toHaveTextContent('/project');
    expect(chatState.selectAcpSession).toHaveBeenCalledWith(sessionKey, '/project');
  });

  it('blocks replay after a failed lookup and falls back only after confirmed absence', async () => {
    const sessionKey = 'agent:main:session-retry';
    chatState.currentSessionKey = sessionKey;
    chatState.sessions = [{ key: sessionKey }];
    vi.mocked(hostApi.sessions.getWorkspace).mockRejectedValueOnce(new Error('busy'));
    render(<Chat />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(resolveWorkspaceContext).not.toHaveBeenCalled();
    expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'true');
    fireEvent.click(retry);
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalledExactlyOnceWith({
      sessionKey, workspaceRoot: '~/.openclaw/workspace', cwd: '~/.openclaw/workspace',
    }));
    expect(hostApi.sessions.getWorkspace).toHaveBeenCalledTimes(2);
  });

  it('ignores a late workspace response after navigating to another session', async () => {
    const pending = deferredPromise();
    vi.mocked(hostApi.sessions.getWorkspace).mockImplementationOnce(async () => {
      await pending.promise;
      return { workspacePath: '/old' };
    });
    const first = 'agent:main:session-first';
    const second = 'agent:main:session-second';
    chatState.sessions = [{ key: first }, { key: second, workspacePath: '/second' }];
    chatState.currentSessionKey = first;
    const { rerender } = render(<Chat />);
    chatState.currentSessionKey = second;
    rerender(<Chat />);
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalled());
    await act(async () => pending.resolve());
    expect(acpState.loadSession).toHaveBeenCalledExactlyOnceWith({
      sessionKey: second, workspaceRoot: '/second', cwd: '/second',
    });
  });

  it('does not flash a greeting or spinner during a fast persisted session switch', async () => {
    acpState.workspaceRoot = '/workspace';
    acpState.cwd = '/workspace';
    const { rerender } = render(<Chat />);
    await waitFor(() => expect(resolveWorkspaceContext).toHaveBeenCalled());

    const workspace = deferredPromise();
    resolveWorkspaceContext.mockImplementation(async () => {
      await workspace.promise;
      return { ok: true, workspaceRoot: '/workspace', executionCwd: '/workspace' };
    });
    const sessionKey = 'agent:main:session-b';
    chatState.sessions.push({ key: sessionKey, workspacePath: '/workspace' });
    chatState.currentSessionKey = sessionKey;
    acpState.loadSession.mockImplementation(() => new Promise(() => {}));
    rerender(<Chat />);

    expect(screen.queryByTestId('acp-chat-empty-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('acp-chat-loading')).not.toBeInTheDocument();
    expect(screen.queryByText('List project files')).not.toBeInTheDocument();
    await act(async () => workspace.resolve());
    acpState.activeSessionKey = sessionKey;
    acpState.timeline = { ...emptyTimeline(), sessionId: sessionKey };
    acpState.loading = true;
    rerender(<Chat />);
    expect(screen.queryByTestId('acp-chat-loading')).not.toBeInTheDocument();

    const greetingFrames: boolean[] = [];
    const observer = new MutationObserver(() => {
      greetingFrames.push(!!screen.queryByTestId('acp-chat-empty-state'));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    acpState.timeline = { ...populatedTimeline(), sessionId: sessionKey };
    acpState.loading = false;
    rerender(<Chat />);
    await waitFor(() => expect(screen.getByText('List project files')).toBeInTheDocument());
    observer.disconnect();
    expect(greetingFrames).not.toContain(true);
  });

  it('does not treat an error from the previous session as resolved empty history', async () => {
    chatState.currentSessionKey = 'agent:main:session-b';
    chatState.sessions.push({ key: chatState.currentSessionKey, workspacePath: '/workspace' });
    acpState.error = 'Previous prompt failed';
    resolveWorkspaceContext.mockReturnValue(new Promise(() => {}));
    render(<Chat />);
    expect(screen.queryByTestId('acp-chat-empty-state')).not.toBeInTheDocument();
    expect(await screen.findByTestId('acp-chat-loading')).toBeInTheDocument();
  });

  it('does not resume loading when a completed load error is dismissed', async () => {
    acpState.activeSessionKey = null;
    acpState.timeline = emptyTimeline();
    acpState.error = 'History load failed';
    acpState.loadSession.mockResolvedValue(false);
    const { rerender } = render(<Chat />);
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalledTimes(1));
    acpState.error = null;
    rerender(<Chat />);
    expect(screen.getByTestId('acp-chat-empty-state')).toBeInTheDocument();
    expect(screen.queryByTestId('acp-chat-loading')).not.toBeInTheDocument();
    expect(acpState.loadSession).toHaveBeenCalledTimes(1);
  });

  it('shows feedback for slow history loads and then renders genuinely empty history', async () => {
    acpState.loading = true;
    acpState.timeline = emptyTimeline();
    acpState.workspaceRoot = '/workspace';
    acpState.cwd = '/workspace';
    const { rerender } = render(<Chat />);
    expect(screen.queryByTestId('acp-chat-loading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('acp-chat-empty-state')).not.toBeInTheDocument();
    expect(await screen.findByTestId('acp-chat-loading')).toBeInTheDocument();
    acpState.loading = false;
    rerender(<Chat />);
    expect(screen.queryByTestId('acp-chat-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('acp-chat-empty-state')).toBeInTheDocument();
  });

  it('starts a new load when returning to a session whose earlier load is still pending', async () => {
    const sessionKey = 'agent:main:session-a';
    let resolveInitialLoad!: (loaded: boolean) => void;
    const initialLoad = new Promise<boolean>((resolve) => {
      resolveInitialLoad = resolve;
    });
    const localSessionKey = 'agent:main:session-local';
    chatState.sessions = [{ key: sessionKey, workspacePath: '/workspace' }];
    chatState.currentSessionKey = sessionKey;
    acpState.activeSessionKey = null;
    acpState.loadSession
      .mockReturnValueOnce(initialLoad)
      .mockResolvedValueOnce(true);

    const { rerender } = render(<Chat />);
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalledTimes(1));

    chatState.sessions = [
      { key: sessionKey, workspacePath: '/workspace' },
      { key: localSessionKey, workspacePath: '/workspace', createdLocally: true },
    ];
    chatState.currentSessionKey = localSessionKey;
    acpState.activeSessionKey = localSessionKey;
    acpState.cwd = '/workspace';
    rerender(<Chat />);
    await waitFor(() => expect(resolveWorkspaceContext).toHaveBeenCalledTimes(2));

    chatState.currentSessionKey = sessionKey;
    rerender(<Chat />);

    await waitFor(() => expect(resolveWorkspaceContext).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalledTimes(2));
    expect(acpState.loadSession).toHaveBeenLastCalledWith({
      sessionKey,
      workspaceRoot: '/workspace',
      cwd: '/workspace',
    });
    resolveInitialLoad(false);
  });

  it('does not create a local ACP session before first send', async () => {
    chatState.sessions = [{ key: 'agent:main:session-local', createdLocally: true }];
    chatState.currentSessionKey = 'agent:main:session-local';
    acpState.activeSessionKey = null;
    acpState.loadSession.mockResolvedValue(true);

    render(<Chat />);

    await Promise.resolve();
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('mock-workspace-readonly')).toHaveTextContent('editable');
  });

  it('blocks ACP creation and prompts for another folder when the global workspace is missing', async () => {
    const sessionKey = 'agent:main:session-local';
    chatState.sessions = [{ key: sessionKey, createdLocally: true }];
    chatState.currentSessionKey = sessionKey;
    acpState.activeSessionKey = null;
    acpState.timeline = { ...emptyTimeline(), sessionId: sessionKey };
    resolveWorkspaceContext.mockResolvedValue({ ok: false, error: 'notFound' });
    openDialog.mockResolvedValue({ canceled: false, filePaths: ['D:\\projects\\next-workspace'] });

    render(<Chat />);

    const banner = await screen.findByTestId('workspace-unavailable-banner');
    expect(banner).toHaveTextContent('Workspace unavailable');
    expect(banner).toHaveTextContent('/workspace');
    expect(acpState.prepareLocalSession).toHaveBeenCalledWith({
      sessionKey, workspaceRoot: '/workspace', cwd: '/workspace',
    });
    expect(acpState.loadSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Choose workspace' }));
    await waitFor(() => {
      expect(settingsState.setChatWorkspacePath).toHaveBeenCalledWith('D:\\projects\\next-workspace');
    });
  });

  it('clears stale ACP content when switching to a local pending session', async () => {
    const sessionKey = 'agent:main:session-local';
    chatState.sessions = [{ key: sessionKey, createdLocally: true }];
    chatState.currentSessionKey = sessionKey;
    acpState.activeSessionKey = 'agent:main:previous';
    acpState.cwd = '/old-workspace';

    const { rerender } = render(<Chat />);

    await waitFor(() => {
      expect(acpState.prepareLocalSession).toHaveBeenCalledWith({
        sessionKey, workspaceRoot: '/workspace', cwd: '/workspace',
      });
    });
    rerender(<Chat />);

    expect(screen.queryByText('List project files')).not.toBeInTheDocument();
    expect(screen.getByTestId('acp-chat-empty-state')).toBeInTheDocument();
    expect(acpState.loadSession).not.toHaveBeenCalled();
  });

  it('creates a missing ACP session for locally-created sidebar placeholders on first send', async () => {
    const sessionKey = 'agent:main:session-123';
    chatState.currentSessionKey = sessionKey;
    chatState.sessions = [
      { key: 'agent:main:main', workspacePath: '/workspace' },
      { key: sessionKey, displayName: sessionKey, createdLocally: true },
    ];

    render(<Chat />);

    expect(acpState.loadSession).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    fireEvent.click(screen.getByTestId('mock-send'));

    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey, workspaceRoot: '/workspace', cwd: '/workspace', createIfMissing: true,
      });
    });
    await waitFor(() => {
      expect(chatState.acknowledgeAcpSessionCreated).toHaveBeenCalledWith(
        sessionKey,
        '/workspace',
        'Ship it',
      );
    });
  });

  it('still creates the ACP session on first send after local renderer preparation', async () => {
    const sessionKey = 'agent:main:session-prepared';
    chatState.currentSessionKey = sessionKey;
    chatState.sessions = [{ key: sessionKey, displayName: sessionKey, createdLocally: true }];
    acpState.activeSessionKey = sessionKey;
    acpState.cwd = '/workspace';

    render(<Chat />);
    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    fireEvent.click(screen.getByTestId('mock-send'));

    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey, workspaceRoot: '/workspace', cwd: '/workspace', createIfMissing: true,
      });
    });
    await waitFor(() => {
      expect(chatState.acknowledgeAcpSessionCreated).toHaveBeenCalledWith(
        sessionKey,
        '/workspace',
        'Ship it',
      );
    });
  });

  it('does not auto-load again after first send acknowledges a local session with the same cwd', async () => {
    const sessionKey = 'agent:main:session-local';
    chatState.currentSessionKey = sessionKey;
    chatState.sessions = [{ key: sessionKey, displayName: sessionKey, createdLocally: true }];
    acpState.activeSessionKey = null;
    acpState.cwd = null;
    chatState.acknowledgeAcpSessionCreated.mockImplementation((key: string, workspacePath?: string) => {
      chatState.sessions = chatState.sessions.map((session) => (
        session.key === key
          ? { ...session, createdLocally: false, workspacePath }
          : session
      ));
    });

    const { rerender } = render(<Chat />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    fireEvent.click(screen.getByTestId('mock-send'));

    await waitFor(() => {
      expect(chatState.acknowledgeAcpSessionCreated).toHaveBeenCalledWith(
        sessionKey,
        '/workspace',
        'Ship it',
      );
    });
    expect(acpState.loadSession).toHaveBeenCalledTimes(1);

    rerender(<Chat />);

    await Promise.resolve();
    expect(acpState.loadSession).toHaveBeenCalledTimes(1);
  });

  it('patches a draft model only after ACP load and before its first prompt, preserving it on failure', async () => {
    const key = 'agent:main:session-with-model';
    chatState.currentSessionKey = key;
    chatState.sessions = [{ key, createdLocally: true }];
    acpState.activeSessionKey = null;
    useComposerDraftStore.getState().setModelRef(key, 'custom-id/model');
    setSessionModel.mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce({ modelRef: 'custom-id/model' });
    render(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false'));
    expect(setSessionModel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('mock-send'));
    await waitFor(() => expect(setSessionModel).toHaveBeenCalledWith(key, 'custom-id/model', { createIfMissing: true }));
    expect(acpState.sendPrompt).not.toHaveBeenCalled();
    expect(useComposerDraftStore.getState().modelRefs[key]).toBe('custom-id/model');
    fireEvent.click(screen.getByTestId('mock-send'));
    await waitFor(() => expect(acpState.sendPrompt).toHaveBeenCalled());
    expect(acpState.loadSession.mock.invocationCallOrder.at(-1)!).toBeLessThan(setSessionModel.mock.invocationCallOrder.at(-1)!);
    expect(setSessionModel.mock.invocationCallOrder.at(-1)!).toBeLessThan(acpState.sendPrompt.mock.invocationCallOrder[0]);
    expect(useComposerDraftStore.getState().modelRefs[key]).toBeUndefined();
  });

  it('disables the composer while ACP session load is in progress', () => {
    acpState.loading = true;

    render(<Chat />);

    expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'true');
  });

  it('does not materialize a draft model if the user navigates away during first-send load', async () => {
    const key = 'agent:main:abandoned-draft';
    chatState.currentSessionKey = key;
    chatState.sessions = [{ key, createdLocally: true }, { key: 'agent:main:sibling', workspacePath: '/workspace' }];
    useComposerDraftStore.getState().setModelRef(key, 'custom-id/pending');
    const waiting = deferredPromise();
    acpState.loadSession.mockImplementation(async (input) => {
      acpState.activeSessionKey = input.sessionKey;
      acpState.workspaceRoot = input.workspaceRoot;
      acpState.cwd = input.cwd;
      await waiting.promise;
      return true;
    });
    setSessionModel.mockClear();
    render(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false'));
    fireEvent.click(screen.getByTestId('mock-send'));
    await waitFor(() => expect(acpState.loadSession).toHaveBeenCalledWith(expect.objectContaining({ sessionKey: key })));
    chatState.currentSessionKey = 'agent:main:sibling';
    await act(async () => { waiting.resolve(); });
    expect(setSessionModel).not.toHaveBeenCalled();
    expect(acpState.sendPrompt).not.toHaveBeenCalled();
    expect(chatState.acknowledgeAcpSessionCreated).not.toHaveBeenCalled();
  });

  it('applies a thinking-only draft to an absent session before its first ACP prompt', async () => {
    const sessionKey = 'agent:main:session-send-missing';
    useComposerDraftStore.getState().setThinkingLevel(sessionKey, 'high');
    chatState.sessions = [];
    chatState.currentSessionKey = sessionKey;
    acpState.activeSessionKey = sessionKey;
    acpState.workspaceRoot = '/workspace';
    acpState.cwd = '/workspace';
    acpState.timeline = { ...emptyTimeline(), sessionId: sessionKey };
    render(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false'));
    acpState.loadSession.mockClear();
    chatState.selectAcpSession.mockClear();

    fireEvent.click(screen.getByTestId('mock-send'));

    await waitFor(() => {
      expect(chatState.selectAcpSession).toHaveBeenCalledWith(sessionKey, '/workspace');
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey,
        workspaceRoot: '/workspace',
        cwd: '/workspace',
        createIfMissing: true,
      });
      expect(chatState.acknowledgeAcpSessionCreated).toHaveBeenCalledWith(
        sessionKey,
        '/workspace',
        'Ship it',
      );
    });
    expect(chatState.selectAcpSession.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      acpState.loadSession.mock.invocationCallOrder.at(-1)!,
    );
    expect(setSessionModel).toHaveBeenCalledWith(sessionKey, undefined, { createIfMissing: true, thinkingLevel: 'high' });
    expect(setSessionModel.mock.invocationCallOrder.at(-1)!).toBeLessThan(acpState.sendPrompt.mock.invocationCallOrder.at(-1)!);
    expect(useComposerDraftStore.getState().thinkingLevels[sessionKey]).toBeUndefined();
  });

  it('keeps the composer enabled while Gateway is stopped and resumes automatic ACP loading when ready', async () => {
    gatewayState.status = { state: 'stopped', gatewayReady: false, port: 18789 };

    const { rerender } = render(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false'));
    expect(acpState.loadSession).not.toHaveBeenCalled();

    acpState.loadSession.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.click(screen.getByTestId('mock-send')); });
    expect(acpState.loadSession).toHaveBeenCalledTimes(1);
    expect(acpState.sendPrompt).not.toHaveBeenCalled();

    gatewayState.status = { state: 'running', gatewayReady: true, port: 18789 };
    rerender(<Chat />);
    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledTimes(2);
      expect(acpState.loadSession).toHaveBeenLastCalledWith({
        sessionKey: 'agent:main:main', workspaceRoot: '/workspace', cwd: '/workspace',
      });
    });
  });

  it('loads and admits the target prompt before leaving the source conversation', async () => {
    agentsState.agents = [
      { id: 'main', name: 'Main', workspace: '/workspace', mainSessionKey: 'agent:main:main' },
      { id: 'research', name: 'Research', workspace: '/research-workspace', mainSessionKey: 'agent:research:desk' },
    ];
    chatState.sessions = [
      { key: 'agent:main:main', workspacePath: '/workspace' },
      { key: 'agent:research:desk', workspacePath: '/research-workspace' },
    ];

    render(<Chat />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey: 'agent:main:main', workspaceRoot: '/workspace', cwd: '/workspace',
      });
    });
    acpState.loadSession.mockClear();
    fireEvent.click(screen.getByTestId('mock-send-target'));

    await waitFor(() => {
      expect(acpState.acceptedPromptSessionKeys).toContain('agent:research:desk');
    });
    expect(acpState.loadSession).toHaveBeenCalledWith({
      sessionKey: 'agent:research:desk', workspaceRoot: '/research-workspace', cwd: '/research-workspace',
    });
    expect(chatState.selectAcpSession).toHaveBeenCalledWith('agent:research:desk', '/research-workspace');
    expect(acpState.sendPrompt).toHaveBeenCalledWith({
      messageId: expect.stringMatching(/^user:/),
      sessionKey: 'agent:research:desk',
      cwd: '/research-workspace',
      message: 'Ask research',
      media: undefined,
    });
    const targetLoadIndex = acpState.loadSession.mock.calls.findIndex(
      ([input]) => input.sessionKey === 'agent:research:desk',
    );
    expect(acpState.loadSession.mock.invocationCallOrder[targetLoadIndex]!).toBeLessThan(
      acpState.sendPrompt.mock.invocationCallOrder.at(-1)!,
    );
    expect(acpState.sendPrompt.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      chatState.selectAcpSession.mock.invocationCallOrder.at(-1)!,
    );
  });

  it('keeps the original unsent draft when a routed target resumes a busy prompt', async () => {
    const origin = 'agent:main:local-draft';
    const target = 'agent:research:desk';
    chatState.currentSessionKey = origin;
    chatState.sessions = [{ key: origin, createdLocally: true }, { key: target, workspacePath: '/research-workspace' }];
    agentsState.agents.push({ id: 'research', name: 'Research', workspace: '/research-workspace', mainSessionKey: target });
    useComposerDraftStore.getState().setDraft(origin, 'Ask research');
    useComposerDraftStore.getState().setModelRef(origin, 'custom-id/source-model');
    chatState.selectAcpSession.mockImplementation((key: string) => {
      useComposerDraftStore.getState().clearDraft(origin);
      chatState.currentSessionKey = key;
    });
    acpState.loadSession.mockImplementation(async (input) => {
      acpState.activeSessionKey = input.sessionKey;
      acpState.workspaceRoot = input.workspaceRoot;
      acpState.cwd = input.cwd;
      acpState.sending = input.sessionKey === target;
      return true;
    });
    render(<Chat />);
    await waitFor(() => expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false'));
    fireEvent.click(screen.getByTestId('mock-send-target'));
    await waitFor(() => expect(targetPromptAdmitted).toHaveBeenCalledWith(false));
    expect(acpState.sendPrompt).not.toHaveBeenCalled();
    expect(chatState.selectAcpSession).not.toHaveBeenCalled();
    expect(chatState.currentSessionKey).toBe(origin);
    expect(useComposerDraftStore.getState().drafts[origin]).toBe('Ask research');
    expect(useComposerDraftStore.getState().modelRefs[origin]).toBe('custom-id/source-model');
  });

  it('creates a new target agent session in its workspace before the first prompt', async () => {
    agentsState.agents = [
      { id: 'main', name: 'Main', workspace: '/workspace', mainSessionKey: 'agent:main:main' },
      { id: 'research', name: 'Research', workspace: '/research-workspace', mainSessionKey: 'agent:research:main' },
    ];

    render(<Chat />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    fireEvent.click(screen.getByTestId('mock-send-target'));

    await waitFor(() => {
      expect(acpState.acceptedPromptSessionKeys).toContain('agent:research:main');
    });
    expect(chatState.selectAcpSession).toHaveBeenCalledWith(
      'agent:research:main',
      '/research-workspace',
    );
    expect(acpState.loadSession).toHaveBeenCalledWith({
      sessionKey: 'agent:research:main',
      workspaceRoot: '/research-workspace',
      cwd: '/research-workspace',
      createIfMissing: true,
    });
    expect(chatState.acknowledgeAcpSessionCreated).toHaveBeenCalledWith(
      'agent:research:main',
      '/research-workspace',
      'Ask research',
    );
    expect(acpState.sendPrompt).toHaveBeenCalledWith({
      messageId: expect.stringMatching(/^user:/),
      sessionKey: 'agent:research:main',
      cwd: '/research-workspace',
      message: 'Ask research',
      media: undefined,
    });
  });

  it('reloads an active target ACP session before sending when its cwd is stale', async () => {
    const sessionKey = 'agent:research:desk';
    agentsState.agents = [
      { id: 'main', name: 'Main', workspace: '/workspace', mainSessionKey: 'agent:main:main' },
      { id: 'research', name: 'Research', workspace: '/research-workspace', mainSessionKey: sessionKey },
    ];
    chatState.currentSessionKey = 'agent:main:session-local';
    chatState.sessions = [
      { key: 'agent:main:session-local', displayName: 'Local', createdLocally: true },
      { key: sessionKey, displayName: 'Research', createdLocally: true },
    ];
    acpState.activeSessionKey = sessionKey;
    acpState.cwd = '/stale-research-workspace';

    render(<Chat />);

    expect(acpState.loadSession).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    fireEvent.click(screen.getByTestId('mock-send-target'));

    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey,
        workspaceRoot: '/research-workspace',
        cwd: '/research-workspace',
        createIfMissing: true,
      });
    });
    expect(acpState.sendPrompt).toHaveBeenCalledWith({
      messageId: expect.stringMatching(/^user:/),
      sessionKey,
      cwd: '/research-workspace',
      message: 'Ask research',
      media: undefined,
    });
    expect(acpState.loadSession.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      acpState.sendPrompt.mock.invocationCallOrder.at(-1)!,
    );
  });

  it('does not send a target prompt when loading the target ACP session fails', async () => {
    agentsState.agents = [
      { id: 'main', name: 'Main', workspace: '/workspace', mainSessionKey: 'agent:main:main' },
      { id: 'research', name: 'Research', workspace: '/research-workspace', mainSessionKey: 'agent:research:desk' },
    ];
    chatState.sessions = [
      { key: 'agent:main:main', workspacePath: '/workspace' },
      { key: 'agent:research:desk', workspacePath: '/research-workspace' },
    ];
    acpState.loadSession.mockImplementation(async (input: { sessionKey: string }) => {
      if (input.sessionKey === 'agent:research:desk') return false;
      acpState.activeSessionKey = input.sessionKey;
      return true;
    });

    render(<Chat />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-chat-input')).toHaveAttribute('data-disabled', 'false');
    });
    fireEvent.click(screen.getByTestId('mock-send-target'));

    await waitFor(() => {
      expect(acpState.loadSession).toHaveBeenCalledWith({
        sessionKey: 'agent:research:desk', workspaceRoot: '/research-workspace', cwd: '/research-workspace',
      });
    });
    expect(chatState.selectAcpSession).not.toHaveBeenCalled();
    expect(acpState.sendPrompt).not.toHaveBeenCalled();
  });

  it('renders a nonblank empty state for empty ACP timelines', () => {
    acpState.timeline = emptyTimeline();

    render(<Chat />);

    expect(screen.getByTestId('acp-chat-empty-state')).toHaveTextContent('What can I do for you?');
    expect(screen.queryByTestId('acp-chat-timeline')).not.toBeInTheDocument();
  });

  it('projects only completed file tools after Main resolves the canonical workspace context', async () => {
    artifactPanelState.open = true;
    agentsState.agents = [{
      id: 'main',
      name: 'Main',
      workspace: '~/.openclaw/workspace',
      mainSessionKey: 'agent:main:main',
    }];
    settingsState.chatWorkspacePath = '~/.openclaw/workspace';
    chatState.sessions = [{ key: 'agent:main:main' }];
    acpState.cwd = '~/.openclaw/workspace';
    resolveWorkspaceContext.mockResolvedValueOnce({
      ok: true,
      workspaceRoot: '/Users/test/.openclaw/workspace',
      executionCwd: '/Users/test/.openclaw/workspace',
    });
    acpState.timeline = {
      ...emptyTimeline(),
      itemOrder: ['msg-user:0', 'msg-assistant:0', 'tool:write-file'],
      itemsById: {
        'msg-user:0': {
          kind: 'message-segment',
          id: 'msg-user:0',
          role: 'user',
          messageId: 'msg-user',
          segmentIndex: 0,
          parts: [{
            kind: 'attachment',
            attachmentId: 'attachment:msg-user:0:0',
            reference: { uri: '/workspace/user-upload.md', name: 'user-upload.md', mimeType: 'text/markdown' },
            source: 'acp-resource',
            access: { status: 'pending' },
          }],
        },
        'msg-assistant:0': {
          kind: 'message-segment',
          id: 'msg-assistant:0',
          role: 'assistant',
          messageId: 'msg-assistant',
          segmentIndex: 0,
          parts: [{
            kind: 'attachment',
            attachmentId: 'attachment:msg-assistant:0:0',
            reference: { uri: '/workspace/report.md', name: 'report.md', mimeType: 'text/markdown' },
            source: 'acp-resource',
            access: { status: 'pending' },
          }],
        },
        'tool:write-file': {
          kind: 'tool-call',
          id: 'tool:write-file',
          toolCallId: 'write-file',
          title: 'write: app',
          status: 'completed',
          input: { path: '/Users/test/.openclaw/workspace/src/app.tsx', content: 'export {}' },
          outputParts: [{
            kind: 'attachment',
            attachmentId: 'attachment:tool:write-file:0:0',
            reference: { uri: '/workspace/src/app.tsx', name: 'app.tsx' },
            source: 'acp-resource',
            access: { status: 'pending' },
          }],
          locations: [],
        },
      },
    };

    render(<Chat />);

    await waitFor(() => {
      expect(resolveWorkspaceContext).toHaveBeenCalledWith({
        workspaceRoot: '~/.openclaw/workspace',
        executionCwd: '~/.openclaw/workspace',
      });
      expect(artifactPanelProps.at(-1)?.fileGroups).toEqual([
        expect.objectContaining({ relativePath: 'src/app.tsx' }),
      ]);
      expect(artifactPanelProps.at(-1)?.uniqueFileCount).toBe(1);
      expect(screen.getByText('report.md')).toBeInTheDocument();
    });
  });

  it('discards stale workspace resolver results after a session switch', async () => {
    artifactPanelState.open = true;
    let resolveFirst!: (value: unknown) => void;
    resolveWorkspaceContext
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ ok: true, workspaceRoot: '/workspace-b', executionCwd: '/workspace-b' });

    const { rerender } = render(<Chat />);
    chatState.currentSessionKey = 'agent:main:second';
    chatState.sessions = [{ key: 'agent:main:second', workspacePath: '/workspace-b' }];
    acpState.activeSessionKey = 'agent:main:second';
    acpState.cwd = '/workspace-b';
    acpState.timeline = { ...emptyTimeline(), sessionId: 'agent:main:second' };
    rerender(<Chat />);

    await waitFor(() => expect(resolveWorkspaceContext).toHaveBeenCalledTimes(2));
    resolveFirst({ ok: true, workspaceRoot: '/workspace', executionCwd: '/workspace' });
    await waitFor(() => expect(artifactPanelProps.at(-1)?.fileGroups).toEqual([]));
  });
});
