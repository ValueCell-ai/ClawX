import { getNearestEditorFromDOMNode, KEY_BACKSPACE_COMMAND } from 'lexical';
import { fillComposer, composerText, selectComposer } from './composer-test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChatInput } from '@/pages/Chat/ChatInput';
import { useComposerDraftStore } from '@/stores/composer-drafts';
import { rendererExtensionRegistry } from '@/extensions/registry';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AcpCurrentPlan } from '@/lib/acp/current-plan';
import type { AcpSubagentSession } from '@/pages/Chat/AcpSubagentSessions';
const hostApiFetchMock = vi.hoisted(() => vi.fn());
const hostApiDialogOpenMock = vi.hoisted(() => vi.fn());
const modelApi = vi.hoisted(() => ({ getModel: vi.fn(), setModel: vi.fn(), getDraftThinking: vi.fn().mockResolvedValue(null) }));
const toastErrorMock = vi.hoisted(() => vi.fn());
const microphoneMocks = vi.hoisted(() => ({ getConfig: vi.fn(), getMicrophoneAccess: vi.fn(), openMicrophoneSettings: vi.fn() }));
const { agentsState, chatState, gatewayState, settingsState, providersState, artifactPanelMocks } = vi.hoisted(() => ({
  agentsState: {
    agents: [] as Array<Record<string, unknown>>,
    defaultModelRef: null as string | null,
    updateAgentModel: vi.fn(),
  },
  chatState: {
    currentAgentId: 'main',
    currentSessionKey: 'agent:main:session-1',
    sessions: [{ key: 'agent:main:session-1' }] as Array<{ key: string; sessionId?: string; createdLocally?: boolean }>,
  },
  gatewayState: {
    status: { state: 'running', port: 18789 },
  },
  settingsState: {
    devModeUnlocked: true,
  },
  providersState: {
    accounts: [] as Array<Record<string, unknown>>,
    statuses: [] as Array<Record<string, unknown>>,
    defaultAccountId: null as string | null,
    error: null as string | null,
    refreshProviderSnapshot: vi.fn(),
  },
  artifactPanelMocks: {
    openPreview: vi.fn(),
  },
}));

vi.mock('@/stores/agents', () => ({
  useAgentsStore: (selector: (state: typeof agentsState) => unknown) => selector(agentsState),
}));

vi.mock('@/stores/chat', () => ({
  useChatStore: Object.assign((selector: (state: typeof chatState) => unknown) => selector(chatState), {
    getState: () => chatState,
  }),
}));

vi.mock('@/stores/gateway', () => ({
  useGatewayStore: (selector: (state: typeof gatewayState) => unknown) => selector(gatewayState),
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: (selector: (state: typeof settingsState) => unknown) => selector(settingsState),
}));

vi.mock('@/stores/providers', () => ({
  useProviderStore: (selector: (state: typeof providersState) => unknown) => selector(providersState),
}));

vi.mock('@/stores/artifact-panel', () => ({
  useArtifactPanel: (selector: (state: typeof artifactPanelMocks) => unknown) => selector(artifactPanelMocks),
}));

vi.mock('@/lib/host-api', () => ({
  hostApiFetch: hostApiFetchMock,
  hostApi: {
    sessions: modelApi,
    asr: microphoneMocks,
    files: {
      stagePaths: (input: unknown) => hostApiFetchMock('/api/files/stage-paths', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
      stageBuffer: (input: unknown) => hostApiFetchMock('/api/files/stage-buffer', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
      readClipboardPaths: (input: unknown) => hostApiFetchMock('/api/files/read-clipboard-paths', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    },
    skills: {
      quickAccess: (input: unknown) => hostApiFetchMock('/api/skills/quick-access', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    },
    dialog: {
      open: hostApiDialogOpenMock,
    },
  },
}));

vi.mock('sonner', () => ({
  toast: {
    error: toastErrorMock,
  },
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

function translate(key: string, vars?: Record<string, unknown>): string {
  switch (key) {
    case 'composer.attachFiles':
      return 'Attach files';
    case 'composer.pickSkill':
      return 'Choose skill';
    case 'composer.skillButton':
      return 'Skill';
    case 'composer.skillSearchPlaceholder':
      return 'Search skills';
    case 'composer.skillLoading':
      return 'Loading skills...';
    case 'composer.skillEmpty':
      return 'No matching skills found';
    case 'composer.executionAgent':
      return `Execution agent: ${String(vars?.agent ?? '')}`;
    case 'composer.executionAgentTitle':
      return 'Choose Agent';
    case 'composer.targetChip':
      return `@${String(vars?.agent ?? '')}`;
    case 'composer.gatewayDisconnectedPlaceholder':
      return 'Gateway not connected...';
    case 'composer.send':
      return 'Send';
    case 'composer.pickModel':
      return 'Choose model';
    case 'composer.stop':
      return 'Stop';
    case 'composer.thinking':
      return 'Thinking…';
    case 'composer.subagentsWorking':
      return 'Subagents working…';
    case 'imageGeneration.generating':
      return 'Generating image, please wait…';
    case 'composer.gatewayConnected':
      return 'connected';
    case 'composer.gatewayStarting':
      return 'starting';
    case 'composer.gatewayStatus':
      return `gateway ${String(vars?.state ?? '')}`;
    case 'composer.retryFailedAttachments':
      return 'Retry failed attachments';
    case 'composer.workspacePrefix':
      return String(vars?.workspace ?? '');
    case 'composer.defaultWorkspaceOption':
      return 'Default workspace';
    case 'composer.chooseOtherWorkspaceOption':
      return 'Choose another folder...';
    case 'composer.workspacePickerTitle':
      return 'Select workspace folder';
    case 'composer.workspacePickerButton':
      return 'Use workspace';
    case 'composer.workspacePickerFailed':
      return 'Could not open workspace picker';
    case 'composer.skillPreviewTooltip':
      return 'Preview SKILL.md';
    case 'composer.skillPreviewNotFound':
      return 'Skill not found';
    case 'composer.contextUsage':
      return `${String(vars?.percentage ?? '')} context used: ${String(vars?.used ?? '')} / ${String(vars?.total ?? '')} Tokens`;
    case 'acp.subagentSessions.count':
      return `Subagents: ${String(vars?.count ?? '')}`;
    case 'acp.subagentSessions.expand':
      return 'Expand subagent sessions';
    case 'acp.subagentSessions.collapse':
      return 'Collapse subagent sessions';
    case 'acp.subagentSessions.toggle':
      return `${String(vars?.action ?? '')}, ${String(vars?.count ?? '')}`;
    case 'acp.subagentSessions.panel':
      return 'Subagent sessions';
    case 'acp.subagentSessions.open':
      return `Open subagent ${String(vars?.title ?? '')}`;
    case 'acp.subagentSessions.busy':
      return 'Running';
    case 'acp.subagentSessions.settled':
      return 'Settled';
    case 'acp.subagentSessions.aggregateStatus':
      return `Subagents: ${String(vars?.status ?? '')}`;
    case 'acp.subagentSessions.rowStatus':
      return `${String(vars?.title ?? '')}: ${String(vars?.status ?? '')}`;
    default:
      return key;
  }
}

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: vi.fn() },
  useTranslation: () => ({
    t: translate,
    i18n: { resolvedLanguage: 'en-US' },
  }),
}));

function renderChatInput(onSend = vi.fn(), contextUsage?: unknown, onSelectAgent = vi.fn()) {
  return render(
    <TooltipProvider delayDuration={0}>
      <ChatInput onSend={onSend} contextUsage={contextUsage} onSelectAgent={onSelectAgent} />
    </TooltipProvider>,
  );
}

function configureAgentAndModelPickers() {
  const now = '2025-01-01T00:00:00.000Z';
  agentsState.agents = [
    {
      id: 'main',
      name: 'Main',
      isDefault: true,
      modelDisplay: 'gpt-a',
      modelRef: 'custom-aaaaaaaa/gpt-a',
      overrideModelRef: null,
      contextWindow: 400_000,
      inheritedModel: true,
      workspace: '~/.openclaw/workspace',
      agentDir: '~/.openclaw/agents/main/agent',
      mainSessionKey: 'agent:main:main',
      channelTypes: [],
    },
    {
      id: 'research',
      name: 'Research',
      isDefault: false,
      modelDisplay: 'Claude',
      inheritedModel: false,
      workspace: '~/.openclaw/workspace-research',
      agentDir: '~/.openclaw/agents/research/agent',
      mainSessionKey: 'agent:research:desk',
      channelTypes: [],
    },
  ];
  agentsState.defaultModelRef = 'custom-aaaaaaaa/gpt-a';
  providersState.accounts = [
    {
      id: 'aaaaaaaa',
      vendorId: 'custom',
      label: 'Alpha',
      authMode: 'api_key',
      baseUrl: 'http://127.0.0.1:1/v1',
      model: 'custom-aaaaaaaa/gpt-a',
      enabled: true,
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'bbbbbbbb',
      vendorId: 'custom',
      label: 'Beta',
      authMode: 'api_key',
      baseUrl: 'http://127.0.0.1:2/v1',
      model: 'custom-bbbbbbbb/gpt-b',
      enabled: true,
      isDefault: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
  providersState.statuses = [
    { id: 'aaaaaaaa', name: 'Alpha', type: 'custom', hasKey: true, keyMasked: 'sk-***', enabled: true, createdAt: now, updatedAt: now },
    { id: 'bbbbbbbb', name: 'Beta', type: 'custom', hasKey: true, keyMasked: 'sk-***', enabled: true, createdAt: now, updatedAt: now },
  ];
  providersState.defaultAccountId = 'aaaaaaaa';
  vi.mocked(hostApiFetchMock).mockResolvedValue({ success: true, skills: [] });
}

describe('ChatInput execution agent and composer', () => {
  beforeEach(() => {
    agentsState.agents = [];
    agentsState.defaultModelRef = null;
    agentsState.updateAgentModel.mockReset();
    modelApi.getModel.mockReset().mockResolvedValue({ modelRef: null });
    modelApi.setModel.mockReset().mockImplementation(async (_key, modelRef) => ({ modelRef }));
    useComposerDraftStore.setState(useComposerDraftStore.getInitialState());
    chatState.currentAgentId = 'main';
    chatState.currentSessionKey = 'agent:main:session-1';
    chatState.sessions = [{ key: 'agent:main:session-1' }];
    gatewayState.status = { state: 'running', port: 18789 };
    settingsState.devModeUnlocked = true;
    providersState.accounts = [];
    providersState.statuses = [];
    providersState.defaultAccountId = null;
    providersState.error = null;
    providersState.refreshProviderSnapshot.mockReset();
    vi.mocked(hostApiFetchMock).mockReset();
    vi.mocked(hostApiDialogOpenMock).mockReset();
    toastErrorMock.mockReset();
    artifactPanelMocks.openPreview.mockReset();
  });

  it('shows active ACP context usage in an accessible tooltip', async () => {
    renderChatInput(vi.fn(), { used: 25_000, size: 100_000 });

    const indicator = screen.getByRole('progressbar', { name: '25% context used: 25 K / 100 K Tokens' });
    expect(indicator).toHaveAttribute('data-testid', 'chat-composer-context-usage');
    expect(indicator).toHaveAttribute('aria-valuenow', '25');
    expect(indicator).toHaveTextContent(/^$/);

    fireEvent.focus(indicator);

    expect(await screen.findByRole('tooltip')).toHaveTextContent('25% context used: 25 K / 100 K Tokens');
  });

  it('switches the task model without changing the Agent and accepts refreshed native usage', async () => {
    configureAgentAndModelPickers();
    modelApi.setModel.mockImplementation(async (_key, modelRef) => {
      const value = { modelRef, contextWindow: 272_000 };
      modelApi.getModel.mockResolvedValue(value);
      return value;
    });
    const contextUsage = { used: 68_000, size: 400_000 };
    const { rerender } = render(<TooltipProvider delayDuration={0}><ChatInput draftKey={chatState.currentSessionKey} onSend={vi.fn()} contextUsage={contextUsage} /></TooltipProvider>);

    expect(screen.getByRole('progressbar', {
      name: '17% context used: 68 K / 400 K Tokens',
    })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByTestId('chat-model-picker-button'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: 'gpt-b', exact: true }));
    await waitFor(() => {
      expect(modelApi.setModel).toHaveBeenCalledWith('agent:main:session-1', 'custom-bbbbbbbb/gpt-b');
    });
    expect(agentsState.updateAgentModel).not.toHaveBeenCalled();
    expect(await screen.findByRole('progressbar', {
      name: '25% context used: 68 K / 272 K Tokens',
    })).toBeInTheDocument();

    rerender(
      <TooltipProvider delayDuration={0}>
        <ChatInput draftKey={chatState.currentSessionKey} onSend={vi.fn()} contextUsage={{ used: 68_000, size: 260_000 }} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('progressbar', {
      name: '26% context used: 68 K / 260 K Tokens',
    })).toBeInTheDocument();
  });

  it('reads the destination session and ignores late model writes after navigating to a sibling', async () => {
    configureAgentAndModelPickers();
    const first = chatState.currentSessionKey;
    const sibling = 'agent:main:session-2';
    chatState.sessions.push({ key: sibling });
    let complete!: (value: { modelRef: string }) => void;
    modelApi.setModel.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { rerender } = renderChatInput();
    const picker = screen.getByTestId('chat-model-picker-button');
    await waitFor(() => expect(picker).toHaveTextContent('gpt-a'));
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: 'gpt-b', exact: true }));
    expect(modelApi.setModel).toHaveBeenCalledWith(first, 'custom-bbbbbbbb/gpt-b');
    chatState.currentSessionKey = sibling;
    rerender(<TooltipProvider><ChatInput onSend={vi.fn()} /></TooltipProvider>);
    await waitFor(() => expect(picker).toHaveTextContent('gpt-a'));
    await act(async () => { complete({ modelRef: 'custom-bbbbbbbb/gpt-b' }); });
    expect(picker).toHaveTextContent('gpt-a');
    expect(modelApi.getModel).toHaveBeenCalledWith(sibling);
    expect(agentsState.updateAgentModel).not.toHaveBeenCalled();
  });

  it.each([
    { effectiveModelRef: undefined, label: 'gpt-a', modelRef: 'custom-aaaaaaaa/gpt-a' },
    { effectiveModelRef: 'custom-bbbbbbbb/gpt-b', label: 'gpt-b', modelRef: 'custom-bbbbbbbb/gpt-b' },
  ])('shows and pins the concrete inherited model ($label)', async ({ effectiveModelRef, label, modelRef }) => {
    configureAgentAndModelPickers();
    modelApi.getModel.mockResolvedValue({ modelRef: null, effectiveModelRef });
    renderChatInput();
    const picker = screen.getByTestId('chat-model-picker-button');
    await waitFor(() => expect(picker).toHaveTextContent(label));
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    expect(screen.queryByTestId('chat-model-picker-follow-agent')).not.toBeInTheDocument();
    const selected = screen.getByRole('option', { name: label, exact: true });
    expect(selected).toHaveAttribute('aria-selected', 'true');
    expect(modelApi.setModel).not.toHaveBeenCalled();
    fireEvent.click(selected);
    await waitFor(() => expect(modelApi.setModel).toHaveBeenCalledWith(chatState.currentSessionKey, modelRef));
    await waitFor(() => expect(picker).toBeEnabled());
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(agentsState.updateAgentModel).not.toHaveBeenCalled();
  });

  it('uses the choose-model prompt when no effective model is known', async () => {
    configureAgentAndModelPickers();
    delete agentsState.agents[0].modelRef;
    agentsState.defaultModelRef = null;
    renderChatInput();
    const picker = screen.getByTestId('chat-model-picker-button');
    await waitFor(() => expect(modelApi.getModel).toHaveBeenCalled());
    expect(picker).toHaveTextContent('Choose model');
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    expect(screen.queryByTestId('chat-model-picker-follow-agent')).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { selected: true })).not.toBeInTheDocument();
    expect(modelApi.setModel).not.toHaveBeenCalled();
  });

  it('keeps the selected model visible and hides the menu when configured options disappear', async () => {
    configureAgentAndModelPickers();
    modelApi.getModel.mockResolvedValue({ modelRef: 'removed-provider/old-model' });
    const { rerender } = renderChatInput();
    const picker = await screen.findByTestId('chat-model-picker-button');
    await waitFor(() => expect(picker).toHaveTextContent('old-model'));
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-model-picker-menu')).toBeInTheDocument();
    providersState.accounts = [];
    providersState.statuses = [];
    rerender(<TooltipProvider><ChatInput onSend={vi.fn()} /></TooltipProvider>);
    expect(picker).toHaveTextContent('old-model');
    expect(picker).toBeDisabled();
    expect(screen.queryByTestId('chat-model-picker-menu')).not.toBeInTheDocument();
    fireEvent.click(picker);
    expect(screen.queryByTestId('chat-model-picker-menu')).not.toBeInTheDocument();
    expect(modelApi.setModel).not.toHaveBeenCalled();
  });

  it('preserves an existing session override after a rejected selection and allows retry', async () => {
    configureAgentAndModelPickers();
    modelApi.getModel.mockResolvedValue({ modelRef: 'custom-bbbbbbbb/gpt-b' });
    modelApi.setModel.mockRejectedValueOnce(new Error('unavailable'));
    const send = vi.fn();
    renderChatInput(send);
    const picker = screen.getByTestId('chat-model-picker-button');
    await waitFor(() => expect(picker).toHaveTextContent('gpt-b'));
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: 'gpt-a', exact: true }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalled());
    expect(picker).toHaveTextContent('gpt-b');
    fillComposer(screen.getByRole('textbox'), 'Keep this draft');
    fireEvent.click(screen.getByTitle('Send'));
    expect(send).not.toHaveBeenCalled();
    expect(composerText(screen.getByRole('textbox'))).toBe('Keep this draft');
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: 'gpt-b', exact: true })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('option', { name: 'gpt-a', exact: true }));
    await waitFor(() => expect(picker).toHaveTextContent('gpt-a'));
    expect(modelApi.setModel).toHaveBeenLastCalledWith(chatState.currentSessionKey, 'custom-aaaaaaaa/gpt-a');
  });

  it.each(['before', 'after'])('does not carry a model failure %s a same-key session reset into the new conversation', async (timing) => {
    configureAgentAndModelPickers();
    const key = 'agent:main:reset';
    chatState.currentSessionKey = key;
    chatState.sessions = [{ key, sessionId: 'old' }];
    let reject!: (error: Error) => void;
    modelApi.setModel.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const send = vi.fn();
    const { rerender } = renderChatInput(send);
    fireEvent.keyDown(screen.getByTestId('chat-model-picker-button'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: 'gpt-b', exact: true }));
    await waitFor(() => expect(modelApi.setModel).toHaveBeenCalled());
    if (timing === 'before') {
      await act(async () => reject(new Error('old failure')));
      expect(toastErrorMock).toHaveBeenCalled();
    }
    toastErrorMock.mockClear();
    chatState.sessions = [{ key, sessionId: 'new' }];
    rerender(<TooltipProvider delayDuration={0}><ChatInput onSend={send} /></TooltipProvider>);
    if (timing === 'after') await act(async () => reject(new Error('late failure')));
    expect(toastErrorMock).not.toHaveBeenCalled();
    fillComposer(screen.getByRole('textbox'), 'New session');
    fireEvent.click(screen.getByTitle('Send'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it('does not stage a model for an existing conversation that Gateway reports as deleted', async () => {
    configureAgentAndModelPickers();
    modelApi.getModel.mockResolvedValue({ modelRef: null, exists: false });
    modelApi.setModel.mockRejectedValue(new Error('Session no longer exists'));
    chatState.currentSessionKey = 'agent:main:deleted-session';
    chatState.sessions = [{ key: chatState.currentSessionKey }];
    renderChatInput();
    await waitFor(() => expect(modelApi.getModel).toHaveBeenCalledWith(chatState.currentSessionKey));
    fireEvent.keyDown(screen.getByTestId('chat-model-picker-button'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: 'gpt-b', exact: true }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledWith('composer.modelSwitchFailed'));
    expect(modelApi.setModel.mock.calls).toEqual([[chatState.currentSessionKey, 'custom-bbbbbbbb/gpt-b']]);
    expect(useComposerDraftStore.getState().modelRefs).toEqual({});
    expect(screen.getByTestId('chat-model-picker-button')).toHaveTextContent('gpt-a');
  });

  it('picks a model for a local draft without creating or updating a Gateway session', async () => {
    configureAgentAndModelPickers();
    chatState.sessions[0].createdLocally = true;
    renderChatInput();
    const picker = screen.getByTestId('chat-model-picker-button');
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: 'gpt-b', exact: true }));
    await waitFor(() => expect(picker).toHaveTextContent('gpt-b'));
    expect(useComposerDraftStore.getState().modelRefs[chatState.currentSessionKey]).toBe('custom-bbbbbbbb/gpt-b');
    expect(modelApi.getModel).not.toHaveBeenCalled();
    expect(modelApi.setModel).not.toHaveBeenCalled();
  });

  it('keeps the model panel open while replacing a draft model’s thinking levels', async () => {
    configureAgentAndModelPickers();
    chatState.sessions[0].createdLocally = true;
    const newProfile = {
      levels: [{ id: 'low', label: 'low' }, { id: 'high', label: 'high' }, { id: 'max', label: 'max' }],
      defaultLevel: 'max',
    };
    let publishNewProfile!: (profile: typeof newProfile) => void;
    modelApi.getDraftThinking
      .mockResolvedValueOnce({ levels: [{ id: 'off', label: 'off' }, { id: 'low', label: 'low' }], defaultLevel: 'low' })
      .mockImplementationOnce(() => new Promise(resolve => { publishNewProfile = resolve; }));

    renderChatInput();
    const picker = screen.getByTestId('chat-model-picker-button');
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    expect(await screen.findByRole('slider')).toHaveAttribute('max', '1');
    fireEvent.click(screen.getByRole('option', { name: 'gpt-b', exact: true }));

    expect(picker).toHaveTextContent('gpt-b');
    expect(screen.getByTestId('chat-model-picker-menu')).toHaveAttribute('data-state', 'open');
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    await act(async () => { publishNewProfile(newProfile); });
    expect(await screen.findByRole('slider')).toHaveAttribute('max', '2');
    expect(picker).toHaveTextContent('composer.thinkingLevels.max');
    expect(modelApi.setModel).not.toHaveBeenCalled();
  });

  it.each([
    { state: 'local draft', listed: true },
    { state: 'missing Gateway session', listed: false },
  ])('uses the current Agent default and stages a model by session key for a $state', async ({ listed }) => {
    configureAgentAndModelPickers();
    const sessionKey = 'agent:research:session-1';
    chatState.currentAgentId = 'research';
    chatState.currentSessionKey = sessionKey;
    const modelB = 'custom-bbbbbbbb/gpt-b';
    agentsState.agents[1].modelRef = modelB;
    if (listed) chatState.sessions.push({ key: sessionKey, createdLocally: true });
    modelApi.getModel.mockImplementation(async (key) => key === sessionKey
      ? { modelRef: null, exists: false }
      : { modelRef: modelB });
    renderChatInput();
    const picker = screen.getByTestId('chat-model-picker-button');
    await waitFor(() => expect(picker).toHaveTextContent('gpt-b'));
    if (!listed) await waitFor(() => expect(modelApi.getModel).toHaveBeenCalledWith(sessionKey));
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByRole('option', { name: 'gpt-b', exact: true })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.queryByTestId('chat-model-picker-follow-agent')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'gpt-a', exact: true }));
    await waitFor(() => expect(picker).toHaveTextContent('gpt-a'));
    expect(useComposerDraftStore.getState().modelRefs).toEqual({ [sessionKey]: 'custom-aaaaaaaa/gpt-a' });
    expect(modelApi.setModel).not.toHaveBeenCalled();
    if (listed) expect(modelApi.getModel).not.toHaveBeenCalledWith(sessionKey);
  });

  it('checks the original destination and model when retrying a legacy targeted prompt', async () => {
    configureAgentAndModelPickers();
    const target = 'agent:research:desk';
    const pin = 'custom-revoked/old';
    useComposerDraftStore.getState().saveFailedPrompt(chatState.currentSessionKey, {
      id: 'legacy-targeted-prompt',
      text: 'Check this',
      error: 'Send failed',
      targetAgentId: 'research',
      destination: { sessionKey: target, workspace: '~/.openclaw/workspace-research' },
    });
    modelApi.getModel.mockImplementation(async (key) => ({
      modelRef: key === target ? pin : null,
      effectiveModelRef: key === target ? pin : 'custom-aaaaaaaa/gpt-a',
    }));
    const hasGuard = vi.spyOn(rendererExtensionRegistry, 'hasChatBeforeSendHooks').mockReturnValue(true);
    const guard = vi.spyOn(rendererExtensionRegistry, 'runChatBeforeSend').mockResolvedValue({ ok: false, message: 'denied' });
    try {
      const send = vi.fn();
      renderChatInput(send);
      fillComposer(screen.getByRole('textbox'), 'Next draft');
      fireEvent.click(screen.getByTestId('chat-retry-prompt'));
      await waitFor(() => expect(guard).toHaveBeenCalledWith(expect.objectContaining({
        sessionKey: target, targetAgentId: 'research', sessionModelRef: pin, sessionEffectiveModelRef: pin,
      })));
      expect(modelApi.getModel).toHaveBeenCalledWith(target);
      expect(send).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByTestId('chat-failed-prompt')).toHaveTextContent('denied'));
      expect(screen.getAllByTestId('chat-failed-prompt')).toHaveLength(1);
      expect(send).not.toHaveBeenCalled();
      guard.mockResolvedValue({ ok: true });
      fireEvent.click(screen.getByTestId('chat-retry-prompt'));
      await waitFor(() => expect(send).toHaveBeenCalledWith('Check this', undefined, 'research'));
      expect(guard).toHaveBeenLastCalledWith(expect.objectContaining({ sessionKey: target, sessionModelRef: pin }));
      expect(screen.queryByTestId('chat-failed-prompt')).not.toBeInTheDocument();
      expect(composerText(screen.getByRole('textbox'))).toBe('Next draft');
    } finally {
      hasGuard.mockRestore();
      guard.mockRestore();
    }
  });

  it('retains exact text on async admission failure without replacing a newer draft', async () => {
    let rejectSend!: (reason: Error) => void;
    const send = vi.fn(() => new Promise<boolean>((_resolve, reject) => { rejectSend = reject; }));
    renderChatInput(send);
    const input = screen.getByRole('textbox');
    const prompt = '  Review these files.\n\n    Keep the indentation.\n';
    fillComposer(input, prompt);
    fireEvent.click(screen.getByTitle('Send'));
    fillComposer(input, 'Next draft');
    await act(async () => rejectSend(new Error('Connection lost')));

    const failed = screen.getByTestId('chat-failed-prompt');
    expect(failed).toHaveTextContent('Connection lost');
    expect(failed.textContent).toContain(prompt);
    expect(composerText(input)).toBe('Next draft');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('retries only in the workspace where the failed prompt was submitted', async () => {
    const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const composer = (workspacePath: string) => (
      <TooltipProvider><ChatInput onSend={send} workspacePath={workspacePath} /></TooltipProvider>
    );
    const { rerender } = render(composer('/work/first'));
    fillComposer(screen.getByRole('textbox'), 'Read the project');
    fireEvent.click(screen.getByTitle('Send'));
    await screen.findByTestId('chat-failed-prompt');
    rerender(composer('/work/second'));
    fireEvent.click(screen.getByTestId('chat-retry-prompt'));
    expect(screen.getByTestId('chat-failed-prompt')).toHaveTextContent('composer.retryDestinationChanged');
    expect(send).toHaveBeenCalledTimes(1);
    rerender(composer('/work/first'));
    fireEvent.click(screen.getByTestId('chat-retry-prompt'));
    await waitFor(() => expect(screen.queryByTestId('chat-failed-prompt')).not.toBeInTheDocument());
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('hides malformed context usage and clamps valid overages to 100%', () => {
    const { rerender } = renderChatInput(vi.fn(), { used: Number.NaN, size: 100_000 });

    expect(screen.queryByTestId('chat-composer-context-usage')).not.toBeInTheDocument();

    rerender(
      <TooltipProvider delayDuration={0}>
        <ChatInput onSend={vi.fn()} contextUsage={{ used: 150_000, size: 100_000 }} />
      </TooltipProvider>,
    );

    expect(screen.getByTestId('chat-composer-context-usage')).toHaveAttribute('data-percent', '100');
  });

  it('renders a dot pulse and visible thinking label while a message is sending', () => {
    render(
      <TooltipProvider>
        <ChatInput onSend={vi.fn()} sending />
      </TooltipProvider>,
    );

    const indicator = screen.getByRole('status', { name: 'Thinking…' });
    expect(indicator).toHaveAttribute('data-testid', 'chat-composer-working-indicator');
    expect(indicator).toHaveTextContent('Thinking…');
    expect(indicator).toHaveAttribute('aria-label', 'Thinking…');
    expect(indicator).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('chat-composer-dot-pulse')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-composer-zoomies')).not.toBeInTheDocument();
  });

  it('renders only the existing thinking status row for a read-only subagent session', () => {
    render(
      <TooltipProvider>
        <ChatInput onSend={vi.fn()} sending statusOnly />
      </TooltipProvider>,
    );

    expect(screen.getByRole('status', { name: 'Thinking…' })).toHaveAttribute(
      'data-testid',
      'chat-composer-working-indicator',
    );
    expect(screen.getByTestId('chat-composer-dot-pulse')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-composer-box')).not.toBeInTheDocument();
  });

  it('keeps the main thinking label while both the main agent and a subagent are working', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          sending
          subagentSessions={[{
            sessionKey: 'agent:main:subagent:research',
            title: 'Research behavior',
            busy: true,
          }]}
          onSelectSubagent={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByTestId('chat-composer-working-indicator')).toHaveAccessibleName('Thinking…');
  });

  it('places the current ACP plan on the right side of the thinking indicator', () => {
    const currentPlan: AcpCurrentPlan = {
      completedCount: 1,
      totalCount: 2,
      steps: [
        { step: 'Inspect the timeline', status: 'completed' },
        { step: 'Render the composer plan', status: 'in_progress' },
      ],
    };

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          draftKey="agent:main:plan"
          currentPlan={currentPlan}
          sending
        />
      </TooltipProvider>,
    );

    const plan = screen.getByTestId('acp-session-plan-toggle');
    const working = screen.getByTestId('chat-composer-working-indicator');
    const composer = screen.getByTestId('chat-composer-box');
    expect(composer).not.toContainElement(plan);
    expect(working).toContainElement(plan);
    expect(screen.queryByTestId('chat-composer-session-controls')).not.toBeInTheDocument();
  });

  it('shows active subagent work in the thinking indicator and places its control at the right edge', () => {
    const currentPlan: AcpCurrentPlan = {
      completedCount: 1,
      totalCount: 2,
      steps: [
        { step: 'Inspect the timeline', status: 'completed' },
        { step: 'Render the composer controls', status: 'in_progress' },
      ],
    };
    const subagentSessions: AcpSubagentSession[] = [{
      sessionKey: 'agent:main:subagent:research',
      title: 'Research behavior',
      busy: true,
    }];

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          draftKey="agent:main:parent"
          currentPlan={currentPlan}
          subagentSessions={subagentSessions}
          onSelectSubagent={vi.fn()}
        />
      </TooltipProvider>,
    );

    const indicator = screen.getByTestId('chat-composer-working-indicator');
    const subagents = screen.getByTestId('acp-subagent-sessions-toggle');
    const plan = screen.getByTestId('acp-session-plan-toggle');
    expect(indicator).toHaveAccessibleName('Subagents working…');
    expect(indicator).toHaveTextContent('Subagents working…');
    expect(indicator).toHaveClass('justify-between');
    expect(indicator).toContainElement(subagents);
    expect(indicator).toContainElement(plan);
    expect(subagents.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('chat-composer-session-controls')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-composer-box')).not.toContainElement(subagents);

    fireEvent.click(subagents);
    expect(screen.getByTestId('acp-subagent-sessions-panel')).toBeInTheDocument();

    fireEvent.click(plan);
    expect(screen.queryByTestId('acp-subagent-sessions-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('acp-session-plan-panel')).toBeInTheDocument();
  });

  it('does not render actionable subagent controls without a real selection callback', () => {
    const subagentSessions: AcpSubagentSession[] = [{
      sessionKey: 'agent:main:subagent:research',
      title: 'Research behavior',
      busy: false,
    }];

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          draftKey="agent:main:parent"
          subagentSessions={subagentSessions}
        />
      </TooltipProvider>,
    );

    expect(screen.queryByTestId('acp-subagent-sessions-toggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('acp-subagent-session-row')).not.toBeInTheDocument();
  });

  it('accepts draft input without registering a submission while the destination is unresolved', async () => {
    const send = vi.fn();
    const composer = (pending: boolean) => (
      <TooltipProvider><ChatInput sendDisabled={pending} onSend={send} /></TooltipProvider>
    );
    const { rerender } = render(composer(true));
    const input = screen.getByTestId('chat-composer-input');
    fillComposer(input, 'Keep this draft');
    expect(screen.getByTestId('chat-composer-send')).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(send).not.toHaveBeenCalled();
    expect(useComposerDraftStore.getState().submissions[chatState.currentSessionKey]).toBeUndefined();

    rerender(composer(false));
    fireEvent.click(screen.getByTestId('chat-composer-send'));
    await waitFor(() => expect(send).toHaveBeenCalledWith('Keep this draft', undefined));
  });

  it('shows an image-generation indicator without locking the composer for background work', () => {
    render(
      <TooltipProvider>
        <ChatInput onSend={vi.fn()} imageGenerating />
      </TooltipProvider>,
    );

    const indicator = screen.getByRole('status', { name: 'Generating image, please wait…' });
    expect(indicator).toHaveAttribute('data-testid', 'chat-composer-image-generation-indicator');
    expect(screen.queryByTestId('chat-composer-working-indicator')).not.toBeInTheDocument();
    const input = screen.getByTestId('chat-composer-input');
    expect(input).not.toBeDisabled();
    fillComposer(input, 'Queue this after the image');
    expect(screen.getByTestId('chat-composer-send')).toBeDisabled();
    const voice = screen.getByTestId('chat-composer-voice');
    const send = screen.getByTestId('chat-composer-send');
    expect(voice.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows restricted guidance, reports settings failure, and leaves the draft editable after dismissal', async () => {
    microphoneMocks.getConfig.mockResolvedValue({ configured: true });
    microphoneMocks.getMicrophoneAccess.mockResolvedValue({ platform: 'win32', status: 'restricted', canOpenSettings: true });
    microphoneMocks.openMicrophoneSettings.mockRejectedValue(new Error('launch failed'));
    render(<TooltipProvider><ChatInput onSend={vi.fn()} /></TooltipProvider>);
    fireEvent.click(screen.getByTestId('chat-composer-voice'));
    await screen.findByTestId('microphone-permission-dialog');
    expect(screen.getByText('composer.microphonePermission.restricted')).toBeInTheDocument();
    expect(screen.queryByText('composer.microphonePermission.win32')).not.toBeInTheDocument();
    expect(microphoneMocks.openMicrophoneSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('composer.microphonePermission.openSettings'));
    expect(await screen.findByRole('alert')).toHaveTextContent('composer.microphonePermission.openFailed');
    fireEvent.click(screen.getByText('composer.microphonePermission.close'));
    expect(screen.queryByTestId('microphone-permission-dialog')).not.toBeInTheDocument();
    const input = screen.getByTestId('chat-composer-input');
    expect(input).not.toBeDisabled();
    fillComposer(input, 'still editable');
    expect(composerText(input)).toBe('still editable');
  });

  it('keeps the existing thinking indicator while sending even when image generation has started', () => {
    render(
      <TooltipProvider>
        <ChatInput onSend={vi.fn()} sending imageGenerating />
      </TooltipProvider>,
    );

    expect(screen.getByRole('status', { name: 'Thinking…' })).toHaveAttribute(
      'data-testid',
      'chat-composer-working-indicator',
    );
    expect(screen.queryByTestId('chat-composer-image-generation-indicator')).not.toBeInTheDocument();
  });

  it('preserves an unavailable Agent override after the provider snapshot resolves', async () => {
    let resolveSnapshot!: () => void;
    agentsState.updateAgentModel.mockResolvedValue(undefined);
    providersState.refreshProviderSnapshot.mockReturnValue(new Promise<void>((resolve) => {
      resolveSnapshot = resolve;
    }));
    agentsState.agents = [{
      id: 'main',
      name: 'Main',
      modelRef: 'custom-stale/model',
      overrideModelRef: 'custom-stale/model',
      inheritedModel: false,
      workspace: '~/.openclaw/workspace',
      agentDir: '~/.openclaw/agents/main/agent',
      mainSessionKey: 'agent:main:main',
      channelTypes: [],
    }];

    renderChatInput();

    await waitFor(() => {
      expect(providersState.refreshProviderSnapshot).toHaveBeenCalled();
    });
    expect(agentsState.updateAgentModel).not.toHaveBeenCalled();

    await act(async () => { resolveSnapshot(); });
    expect(agentsState.updateAgentModel).not.toHaveBeenCalled();
    expect(modelApi.setModel).not.toHaveBeenCalled();
  });

  it('renders editable workspace selector in the composer footer', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    expect(button).toHaveTextContent('~/workspace/ClawX');
    expect(button).toHaveAttribute('title', '/Users/alex/workspace/ClawX');
    expect(button).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('places workspace selector before the gateway status in the composer footer', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    const workspaceSelector = screen.getByTestId('chat-workspace-selector');
    const gatewayStatus = screen.getByText(/gateway connected/i);

    expect(workspaceSelector.compareDocumentPosition(gatewayStatus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps context usage in model controls and workspace status in the compact footer', () => {
    renderChatInput(vi.fn(), { used: 25_000, size: 100_000 });

    const indicator = screen.getByTestId('chat-composer-context-usage');
    const footer = screen.getByTestId('chat-composer-footer');
    const gatewayStatus = screen.getByTestId('chat-composer-gateway-status');

    expect(screen.getByTestId('chat-composer-model-controls')).toContainElement(indicator);
    expect(footer).not.toContainElement(indicator);
    expect(footer).toContainElement(gatewayStatus);
    expect(screen.getByTestId('chat-composer-box')).toContainElement(indicator);
    expect(indicator.compareDocumentPosition(gatewayStatus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders read-only workspace selector for bound sessions', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="默认工作空间"
          workspacePath="~/.openclaw/workspace"
          workspaceReadOnly
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    expect(button).toHaveTextContent('默认工作空间');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveClass('border-transparent');
    expect(button).not.toHaveClass('border-black/10');

    fireEvent.keyDown(button, { key: 'ArrowDown' });

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
  });

  it('workspace selector opens a native directory picker for editable sessions', async () => {
    const onSelectWorkspace = vi.fn();
    vi.mocked(hostApiDialogOpenMock).mockResolvedValue({
      canceled: false,
      filePaths: ['/Users/alex/next-project'],
    });

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-workspace-menu')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chat-workspace-choose-other'));

    await waitFor(() => {
      expect(hostApiDialogOpenMock).toHaveBeenCalledWith({
        title: 'Select workspace folder',
        buttonLabel: 'Use workspace',
        defaultPath: '/Users/alex/project',
        properties: ['openDirectory', 'createDirectory'],
      });
    });
    expect(onSelectWorkspace).toHaveBeenCalledWith('/Users/alex/next-project');
  });

  it('uses Radix menu and radio semantics for workspace options', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    fireEvent.keyDown(button, { key: 'ArrowDown' });

    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.getByTestId('chat-workspace-menu')).toHaveAttribute('role', 'menu');
    expect(screen.getByTestId('chat-workspace-default')).toHaveAttribute('role', 'menuitemradio');
    expect(screen.getByTestId('chat-workspace-choose-other')).toHaveAttribute('role', 'menuitem');
  });

  it('closes the workspace menu with Escape', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-workspace-menu')).toBeInTheDocument();

    fireEvent.keyDown(button, { key: 'Escape' });

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes the workspace menu when Escape is pressed outside the selector', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-workspace-menu')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps workspace menu ancestors from clipping the dropdown', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });

    const ancestorClasses: string[] = [];
    let element = screen.getByTestId('chat-workspace-menu').parentElement;
    while (element && element !== document.body) {
      ancestorClasses.push(element.className);
      element = element.parentElement;
    }

    expect(ancestorClasses.some((className) => className.split(/\s+/).includes('overflow-hidden'))).toBe(false);
  });

  it('keeps the workspace menu closed after the selector is disabled and re-enabled', () => {
    const onSelectWorkspace = vi.fn();
    const { rerender } = render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-workspace-menu')).toBeInTheDocument();

    rerender(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          disabled
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );
    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();

    rerender(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-workspace-selector')).toHaveAttribute('aria-expanded', 'false');
  });

  it('workspace selector can choose the default workspace from the menu', () => {
    const onSelectWorkspace = vi.fn();

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByTestId('chat-workspace-default'));

    expect(onSelectWorkspace).toHaveBeenCalledWith('~/.openclaw/workspace');
    expect(hostApiDialogOpenMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
  });

  it('closes the workspace menu on outside click', async () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-workspace-menu')).toBeInTheDocument();

    await waitFor(() => {
      fireEvent.pointerDown(document.body);
      expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    });
  });

  it('keeps composer popovers from overlapping the workspace menu', async () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
      {
        id: 'research',
        name: 'Research',
        isDefault: false,
        modelDisplay: 'Claude',
        inheritedModel: false,
        workspace: '~/.openclaw/workspace-research',
        agentDir: '~/.openclaw/agents/research/agent',
        mainSessionKey: 'agent:research:desk',
        channelTypes: [],
      },
    ];
    vi.mocked(hostApiFetchMock).mockResolvedValue({ success: true, skills: [] });

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="~/workspace/ClawX"
          workspacePath="/Users/alex/workspace/ClawX"
          workspaceReadOnly={false}
          onSelectWorkspace={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-workspace-menu')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByTestId('chat-composer-agent'), { key: 'ArrowDown' });
    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-agent-option-research')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });
    expect(screen.queryByTestId('chat-agent-option-research')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-workspace-menu')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chat-composer-skill'));
    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search skills')).toBeInTheDocument();
    expect(await screen.findByText('No matching skills found')).toBeInTheDocument();
  });

  it('shows provider headings once and only model ids in their rows', async () => {
    configureAgentAndModelPickers();

    renderChatInput();

    const pickerButton = screen.getByTestId('chat-model-picker-button');
    await waitFor(() => expect(pickerButton).toHaveTextContent('gpt-a'));
    expect(pickerButton).not.toHaveTextContent('Alpha');
    expect(pickerButton).not.toHaveTextContent('(');

    fireEvent.keyDown(pickerButton, { key: 'ArrowDown' });
    const option = screen.getByRole('option', { name: 'gpt-b', exact: true });
    expect(option).toHaveTextContent('gpt-b');
    expect(option).not.toHaveTextContent('Beta');
    expect(screen.getByRole('group', { name: 'Beta' })).toContainElement(option);
    expect(option).not.toHaveTextContent('(');
    expect(screen.getByRole('group', { name: 'Beta' }).querySelector('.text-muted-foreground')).toHaveTextContent('Beta');
  });

  it('closes an open model picker when opening the agent picker', () => {
    configureAgentAndModelPickers();

    renderChatInput();

    fireEvent.keyDown(screen.getByTestId('chat-model-picker-button'), { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-model-picker-menu')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByTestId('chat-composer-agent'), { key: 'ArrowDown' });

    expect(screen.queryByTestId('chat-model-picker-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-agent-option-research')).toBeInTheDocument();
  });

  it('closes an open model picker when opening the skill picker', async () => {
    configureAgentAndModelPickers();

    renderChatInput();

    fireEvent.keyDown(screen.getByTestId('chat-model-picker-button'), { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-model-picker-menu')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chat-composer-skill'));

    expect(screen.queryByTestId('chat-model-picker-menu')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search skills')).toBeInTheDocument();
    expect(await screen.findByText('No matching skills found')).toBeInTheDocument();
  });

  it('closes the focused skill picker search with Escape', async () => {
    configureAgentAndModelPickers();

    renderChatInput();

    fireEvent.click(screen.getByTestId('chat-composer-skill'));
    const searchInput = screen.getByPlaceholderText('Search skills');
    searchInput.focus();
    expect(searchInput).toHaveFocus();

    fireEvent.keyDown(searchInput, { key: 'Escape' });

    expect(screen.queryByPlaceholderText('Search skills')).not.toBeInTheDocument();
    expect(await screen.findByText('gateway connected')).toBeInTheDocument();
  });

  it('read-only workspace selector does not open the native picker', () => {
    const onSelectWorkspace = vi.fn();

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="Default workspace"
          workspacePath="~/.openclaw/workspace"
          workspaceReadOnly
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(hostApiDialogOpenMock).not.toHaveBeenCalled();
    expect(onSelectWorkspace).not.toHaveBeenCalled();
  });

  it('disabled workspace selector is announced disabled and does not open the native picker', () => {
    const onSelectWorkspace = vi.fn();

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          disabled
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    expect(button).toHaveAttribute('aria-disabled', 'true');

    fireEvent.keyDown(button, { key: 'ArrowDown' });

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(hostApiDialogOpenMock).not.toHaveBeenCalled();
    expect(onSelectWorkspace).not.toHaveBeenCalled();
  });

  it('sending workspace selector is announced disabled and does not open the native picker', () => {
    const onSelectWorkspace = vi.fn();

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          sending
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    expect(button).toHaveAttribute('aria-disabled', 'true');

    fireEvent.keyDown(button, { key: 'ArrowDown' });

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(hostApiDialogOpenMock).not.toHaveBeenCalled();
    expect(onSelectWorkspace).not.toHaveBeenCalled();
  });

  it('workspace selector without a selection callback is announced disabled and does not open the native picker', () => {
    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
        />
      </TooltipProvider>,
    );

    const button = screen.getByTestId('chat-workspace-selector');
    expect(button).toHaveAttribute('aria-disabled', 'true');

    fireEvent.keyDown(button, { key: 'ArrowDown' });

    expect(screen.queryByTestId('chat-workspace-menu')).not.toBeInTheDocument();
    expect(hostApiDialogOpenMock).not.toHaveBeenCalled();
  });

  it('workspace selector reports dialog failures without selecting a workspace', async () => {
    const onSelectWorkspace = vi.fn();
    vi.mocked(hostApiDialogOpenMock).mockRejectedValue(new Error('dialog failed'));

    render(
      <TooltipProvider>
        <ChatInput
          onSend={vi.fn()}
          workspaceLabel="Project workspace"
          workspacePath="/Users/alex/project"
          workspaceReadOnly={false}
          onSelectWorkspace={onSelectWorkspace}
        />
      </TooltipProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('chat-workspace-selector'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByTestId('chat-workspace-choose-other'));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith('Could not open workspace picker');
    });
    expect(onSelectWorkspace).not.toHaveBeenCalled();
  });

  it('names the execution agent even when only one agent is configured', () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];

    renderChatInput();

    expect(screen.getByTestId('chat-composer-agent')).toHaveTextContent('Main');
  });

  it('retains a rejected submission in the retry card', async () => {
    const onSend = vi.fn().mockResolvedValue(false);
    renderChatInput(onSend);
    const input = screen.getByTestId('chat-composer-input');
    fillComposer(input, 'Keep this rejected draft');
    fireEvent.click(screen.getByTitle('Send'));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('Keep this rejected draft', undefined));
    await waitFor(() => expect(input).toHaveAttribute('contenteditable', 'true'));
    expect(screen.getByTestId('chat-failed-prompt')).toHaveTextContent('Keep this rejected draft');
    expect(composerText(input)).toBe('');
  });

  it('uses a single Lexical contenteditable for ordinary text', () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];

    renderChatInput();

    const textbox = screen.getByRole('textbox') as HTMLDivElement;
    fillComposer(textbox, '我没有填写Skill');

    expect(composerText(textbox)).toBe('我没有填写Skill');
    expect(screen.queryByTestId('chat-composer-skill-token')).not.toBeInTheDocument();
    expect(textbox.className).not.toContain('text-transparent');
  });

  it('offers only execution agent choices and selects one before sending', () => {
    const onSend = vi.fn();
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
      {
        id: 'research',
        name: 'Research',
        isDefault: false,
        modelDisplay: 'Claude',
        inheritedModel: false,
        workspace: '~/.openclaw/workspace-research',
        agentDir: '~/.openclaw/agents/research/agent',
        mainSessionKey: 'agent:research:desk',
        channelTypes: [],
      },
    ];

    const onSelectAgent = vi.fn();
    renderChatInput(onSend, undefined, onSelectAgent);

    fireEvent.keyDown(screen.getByTestId('chat-composer-agent'), { key: 'ArrowDown' });
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2);
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chat-agent-option-research'));

    expect(onSelectAgent).toHaveBeenCalledWith('research');
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByText('@Research')).not.toBeInTheDocument();

    fillComposer(screen.getByRole('textbox'), 'Hello direct agent');
    fireEvent.click(screen.getByTitle('Send'));

    expect(onSend).toHaveBeenCalledWith('Hello direct agent', undefined);
  });

  it('lets the user explicitly select main even when the placeholder key already contains main', () => {
    configureAgentAndModelPickers();
    const onSelectAgent = vi.fn();
    const onSend = vi.fn();
    render(<TooltipProvider><ChatInput agentSelectionRequired sendDisabled onSend={onSend} onSelectAgent={onSelectAgent} /></TooltipProvider>);
    const trigger = screen.getByTestId('chat-composer-agent');
    expect(trigger).toHaveAccessibleName('Choose Agent');
    fillComposer(screen.getByRole('textbox'), 'Unsent work');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', keyCode: 13 });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const main = screen.getByTestId('chat-agent-option-main');
    expect(main).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(main);
    expect(onSelectAgent).toHaveBeenCalledWith('main');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('keeps the ACP composer enabled while gateway is running but not yet ready', () => {
    const onSend = vi.fn();
    gatewayState.status = { state: 'running', port: 18789, gatewayReady: false };
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];
    agentsState.defaultModelRef = 'custom-aaaaaaaa/gpt-a';
    const now = '2025-01-01T00:00:00.000Z';
    providersState.accounts = [
      {
        id: 'aaaaaaaa',
        vendorId: 'custom',
        label: 'Alpha',
        authMode: 'api_key',
        baseUrl: 'http://127.0.0.1:1/v1',
        model: 'custom-aaaaaaaa/gpt-a',
        enabled: true,
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'bbbbbbbb',
        vendorId: 'custom',
        label: 'Beta',
        authMode: 'api_key',
        baseUrl: 'http://127.0.0.1:2/v1',
        model: 'custom-bbbbbbbb/gpt-b',
        enabled: true,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      },
    ];
    providersState.statuses = [
      { id: 'aaaaaaaa', name: 'Alpha', type: 'custom', hasKey: true, keyMasked: 'sk-***', enabled: true, createdAt: now, updatedAt: now },
      { id: 'bbbbbbbb', name: 'Beta', type: 'custom', hasKey: true, keyMasked: 'sk-***', enabled: true, createdAt: now, updatedAt: now },
    ];
    providersState.defaultAccountId = 'aaaaaaaa';

    renderChatInput(onSend);

    const input = screen.getByTestId('chat-composer-input');
    expect(input).not.toBeDisabled();
    expect(screen.getByTestId('chat-composer-skill')).not.toBeDisabled();
    expect(screen.getByTestId('chat-model-picker-button')).not.toBeDisabled();

    fillComposer(input, 'Send through ACP');
    fireEvent.click(screen.getByTitle('Send'));

    expect(onSend).toHaveBeenCalledWith('Send through ACP', undefined);
  });

  it('shows starting status while gateway is running but not yet ready', () => {
    gatewayState.status = { state: 'running', port: 18789, gatewayReady: false };
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];

    renderChatInput();

    expect(screen.getByText(/gateway starting/i)).toBeInTheDocument();
  });

  it('renders the skill trigger after the @ agent picker', () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
      {
        id: 'research',
        name: 'Research',
        isDefault: false,
        modelDisplay: 'Claude',
        inheritedModel: false,
        workspace: '~/.openclaw/workspace-research',
        agentDir: '~/.openclaw/agents/research/agent',
        mainSessionKey: 'agent:research:desk',
        channelTypes: [],
      },
    ];

    renderChatInput();

    const agentTrigger = screen.getByTestId('chat-composer-agent');
    const skillTrigger = screen.getByTestId('chat-composer-skill');

    expect(skillTrigger).toHaveTextContent('Skill');
    expect(agentTrigger.compareDocumentPosition(skillTrigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('inserts the selected skill at the current cursor position and prefixes sends', async () => {
    const onSend = vi.fn();
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];
    vi.mocked(hostApiFetchMock).mockResolvedValue({
      success: true,
      skills: [
        {
          name: 'create-skill',
          description: 'Create and refine reusable skills.',
          source: 'workspace',
          sourceLabel: 'Workspace',
          manifestPath: '/tmp/workspace/skill/create-skill/SKILL.md',
          baseDir: '/tmp/workspace/skill/create-skill',
        },
      ],
    });

    renderChatInput(onSend);

    const textbox = screen.getByRole('textbox') as HTMLDivElement;
    fillComposer(textbox, 'Draft a new helper');
    textbox.focus();
    selectComposer(textbox, 'Draft '.length, 'Draft '.length);

    fireEvent.click(screen.getByTitle('Choose skill'));
    expect(await screen.findByText('/create-skill')).toBeInTheDocument();

    fireEvent.click(screen.getByText('/create-skill'));
    expect(screen.getByTestId('chat-composer-skill')).toHaveTextContent('Skill');
    expect(composerText(textbox)).toBe('Draft /create-skill  a new helper');
    expect(screen.getByTestId('chat-composer-skill-token')).toHaveTextContent('/create-skill');
    expect(textbox.className).not.toContain('text-transparent');
    expect(screen.queryByTestId('chat-composer-highlight')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Send'));

    expect(onSend).toHaveBeenCalledWith('Draft /create-skill  a new helper', undefined);
    expect(hostApiFetchMock).toHaveBeenCalledWith(
      '/api/skills/quick-access',
      expect.objectContaining({
        method: 'POST',
        body: expect.any(String),
      }),
    );
  });

  it('removes the full inline skill token with one backspace', async () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];
    vi.mocked(hostApiFetchMock).mockResolvedValue({
      success: true,
      skills: [
        {
          name: 'create-skill',
          description: 'Create and refine reusable skills.',
          source: 'workspace',
          sourceLabel: 'Workspace',
          manifestPath: '/tmp/workspace/skill/create-skill/SKILL.md',
          baseDir: '/tmp/workspace/skill/create-skill',
        },
      ],
    });

    renderChatInput();

    const textbox = screen.getByRole('textbox') as HTMLDivElement;
    fillComposer(textbox, 'Draft a new helper');
    textbox.focus();
    selectComposer(textbox, 'Draft '.length, 'Draft '.length);

    fireEvent.click(screen.getByTitle('Choose skill'));
    fireEvent.click(await screen.findByText('/create-skill'));

    expect(composerText(textbox)).toBe('Draft /create-skill  a new helper');
    selectComposer(textbox, 'Draft /create-skill  '.length, 'Draft /create-skill  '.length, () => {
      getNearestEditorFromDOMNode(textbox).dispatchCommand(KEY_BACKSPACE_COMMAND, new KeyboardEvent('keydown', { key: 'Backspace' }));
    });

    await waitFor(() => expect(composerText(textbox)).toBe('Draft a new helper'));
  });

  it('adds left spacing when inserting a skill after adjacent text', async () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];
    vi.mocked(hostApiFetchMock).mockResolvedValue({
      success: true,
      skills: [
        {
          name: 'docx',
          description: 'Work with Word documents.',
          source: 'legacy',
          sourceLabel: 'Legacy',
          manifestPath: '/tmp/openclaw/skills/docx/SKILL.md',
          baseDir: '/tmp/openclaw/skills/docx',
        },
      ],
    });

    renderChatInput();

    const textbox = screen.getByRole('textbox') as HTMLDivElement;
    fillComposer(textbox, '哈哈哈哈你好');
    textbox.focus();
    selectComposer(textbox, '哈哈哈哈'.length, '哈哈哈哈'.length);

    fireEvent.click(screen.getByTitle('Choose skill'));
    fireEvent.click(await screen.findByText('/docx'));

    expect(composerText(textbox)).toBe('哈哈哈哈 /docx  你好');
  });

  it('allows inserting the same skill multiple times as separate blocks', async () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];
    vi.mocked(hostApiFetchMock).mockResolvedValue({
      success: true,
      skills: [
        {
          name: 'create-rule',
          description: 'Create Cursor rules.',
          source: 'workspace',
          sourceLabel: 'Workspace',
          manifestPath: '/tmp/workspace/skill/create-rule/SKILL.md',
          baseDir: '/tmp/workspace/skill/create-rule',
        },
      ],
    });

    renderChatInput();

    const textbox = screen.getByRole('textbox') as HTMLDivElement;
    fireEvent.click(screen.getByTitle('Choose skill'));
    fireEvent.click(await screen.findByTestId('chat-composer-skill-option-create-rule'));

    await waitFor(() => expect(screen.queryByTestId('chat-skill-picker-menu')).not.toBeInTheDocument());
    selectComposer(textbox, composerText(textbox).length, composerText(textbox).length);
    fireEvent.click(screen.getByTitle('Choose skill'));
    fireEvent.click(await screen.findByTestId('chat-composer-skill-option-create-rule'));

    expect(composerText(textbox)).toBe('/create-rule  /create-rule  ');
    expect(screen.getAllByTestId('chat-composer-skill-token')).toHaveLength(2);
  });

  it('opens the artifact preview panel when the inline skill token is clicked', async () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'MiniMax',
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];
    vi.mocked(hostApiFetchMock).mockResolvedValue({
      success: true,
      skills: [
        {
          name: 'create-skill',
          description: 'Create and refine reusable skills.',
          source: 'workspace',
          sourceLabel: 'Workspace',
          manifestPath: '/tmp/workspace/skill/create-skill/SKILL.md',
          baseDir: '/tmp/workspace/skill/create-skill',
        },
      ],
    });

    renderChatInput();

    const textbox = screen.getByRole('textbox') as HTMLDivElement;
    fillComposer(textbox, 'Draft a new helper');
    textbox.focus();
    selectComposer(textbox, 'Draft '.length, 'Draft '.length);

    fireEvent.click(screen.getByTitle('Choose skill'));
    fireEvent.click(await screen.findByText('/create-skill'));

    fireEvent.click(screen.getByTestId('chat-composer-skill-token'));

    expect(artifactPanelMocks.openPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/tmp/workspace/skill/create-skill/SKILL.md',
        fileName: 'SKILL.md',
      }),
    );
  });

  it('stages dropped folders via disk path instead of buffer upload', async () => {
    vi.mocked(hostApiFetchMock).mockResolvedValueOnce([{
      id: 'folder-id',
      fileName: 'Archive',
      mimeType: 'application/x-directory',
      fileSize: 0,
      stagedPath: '/tmp/project-folder',
      preview: null,
    }]);

    const folderFile = new File([new Uint8Array(192)], 'Archive', { type: 'application/zip' });
    Object.defineProperty(folderFile, 'path', { value: '/tmp/project-folder' });

    const { container } = renderChatInput();
    fireEvent.drop(container.firstElementChild as Element, {
      dataTransfer: {
        items: [{
          kind: 'file',
          getAsFile: () => folderFile,
          webkitGetAsEntry: () => ({ isDirectory: true, isFile: false }),
        }],
        files: [folderFile],
      },
    });

    await waitFor(() => {
      expect(hostApiFetchMock).toHaveBeenCalledWith('/api/files/stage-paths', {
        method: 'POST',
        body: JSON.stringify({ filePaths: ['/tmp/project-folder'] }),
      });
    });
    expect(await screen.findByText('Archive')).toBeInTheDocument();
  });

  it('stages a pasted folder from the OS clipboard path instead of reading it as a blob', async () => {
    vi.mocked(hostApiFetchMock).mockImplementation(async (url: string) => {
      if (url === '/api/files/read-clipboard-paths') {
        return { filePaths: ['C:\\Users\\me\\chippo'] };
      }
      if (url === '/api/files/stage-paths') {
        return [{
          id: 'folder-id',
          fileName: 'chippo',
          mimeType: 'application/x-directory',
          fileSize: 0,
          stagedPath: 'C:\\Users\\me\\chippo',
          preview: null,
          sourceKind: 'path',
        }];
      }
      return { success: true, skills: [] };
    });

    const folder = new File([], 'chippo');
    renderChatInput();
    fireEvent.paste(screen.getByTestId('chat-composer-input'), {
      clipboardData: {
        items: [{
          kind: 'file',
          getAsFile: () => folder,
          webkitGetAsEntry: () => null,
        }],
        files: [folder],
      },
    });

    await waitFor(() => {
      expect(hostApiFetchMock).toHaveBeenCalledWith('/api/files/stage-paths', {
        method: 'POST',
        body: JSON.stringify({ filePaths: ['C:\\Users\\me\\chippo'] }),
      });
    });
    expect(hostApiFetchMock).toHaveBeenCalledWith('/api/files/read-clipboard-paths', {
      method: 'POST',
      body: JSON.stringify({ expectedCount: 1 }),
    });
    expect(hostApiFetchMock).not.toHaveBeenCalledWith('/api/files/stage-buffer', expect.anything());
    expect(await screen.findByText('chippo')).toBeInTheDocument();
    expect(screen.queryByText('Error')).not.toBeInTheDocument();
  });

  it('keeps a pasted screenshot on the buffer path when the clipboard has no file paths', async () => {
    vi.mocked(hostApiFetchMock).mockImplementation(async (url: string) => {
      if (url === '/api/files/read-clipboard-paths') return { filePaths: [] };
      if (url === '/api/files/stage-buffer') {
        return {
          id: 'image-id',
          fileName: 'image.png',
          mimeType: 'image/png',
          fileSize: 3,
          stagedPath: '/tmp/image.png',
          preview: null,
          sourceKind: 'buffer',
        };
      }
      return { success: true, skills: [] };
    });

    const image = new File([Uint8Array.from([1, 2, 3])], 'image.png', { type: 'image/png' });
    renderChatInput();
    fireEvent.paste(screen.getByTestId('chat-composer-input'), {
      clipboardData: {
        items: [{
          kind: 'file',
          getAsFile: () => image,
          webkitGetAsEntry: () => null,
        }],
        files: [image],
      },
    });

    await waitFor(() => {
      expect(hostApiFetchMock).toHaveBeenCalledWith('/api/files/stage-buffer', expect.objectContaining({
        method: 'POST',
      }));
    });
    expect(hostApiFetchMock).not.toHaveBeenCalledWith('/api/files/stage-paths', expect.anything());
  });

  it('handles file-only clipboard items even when the FileList is empty', async () => {
    const image = new File([Uint8Array.from([1])], 'image.png', { type: 'image/png' });
    let firstRead = true;
    vi.mocked(hostApiFetchMock).mockImplementation(async (url: string) => {
      if (url === '/api/files/read-clipboard-paths') return { filePaths: [] };
      if (url === '/api/files/stage-buffer') return {
        id: 'image-id', fileName: 'image.png', mimeType: 'image/png', fileSize: 1,
        stagedPath: '/tmp/image.png', preview: null, sourceKind: 'buffer',
      };
      return { success: true, skills: [] };
    });
    renderChatInput();
    fireEvent.paste(screen.getByTestId('chat-composer-input'), {
      clipboardData: {
        items: [{ kind: 'file', getAsFile: () => { const file = firstRead ? image : null; firstRead = false; return file; }, webkitGetAsEntry: () => null }],
        files: [],
      },
    });
    await waitFor(() => expect(hostApiFetchMock).toHaveBeenCalledWith('/api/files/stage-buffer', expect.anything()));
    expect(screen.getByText('image.png')).toBeInTheDocument();
  });

  it('keeps clipboard recovery scoped to its draft and completes an attachment carried to another draft', async () => {
    let resolveClipboard!: (value: { filePaths: string[] }) => void;
    const clipboardResult = new Promise<{ filePaths: string[] }>((resolve) => { resolveClipboard = resolve; });
    vi.mocked(hostApiFetchMock).mockImplementation(async (url: string) => {
      if (url === '/api/files/read-clipboard-paths') return clipboardResult;
      if (url === '/api/files/stage-buffer') return {
        id: 'image-id', fileName: 'image.png', mimeType: 'image/png', fileSize: 1,
        stagedPath: '/tmp/image.png', preview: null, sourceKind: 'buffer',
      };
      return { success: true, skills: [] };
    });
    const first = chatState.currentSessionKey;
    const second = 'agent:main:session-2';
    chatState.sessions.push({ key: second });
    const onSend = vi.fn();
    const inputFor = (key: string) => <TooltipProvider delayDuration={0}><ChatInput draftKey={key} onSend={onSend} /></TooltipProvider>;
    const { rerender } = render(inputFor(first));
    fillComposer(screen.getByTestId('chat-composer-input'), 'first draft');
    const image = new File([Uint8Array.from([1])], 'image.png', { type: 'image/png' });
    fireEvent.paste(screen.getByTestId('chat-composer-input'), {
      clipboardData: { items: [{ kind: 'file', getAsFile: () => image, webkitGetAsEntry: () => null }], files: [image] },
    });
    expect(screen.getByTestId('chat-composer-send')).toBeDisabled();

    chatState.currentSessionKey = second;
    rerender(inputFor(second));
    fillComposer(screen.getByTestId('chat-composer-input'), 'second draft');
    await waitFor(() => expect(screen.getByTestId('chat-composer-send')).toBeEnabled());
    act(() => {
      const store = useComposerDraftStore.getState();
      store.setAttachments(second, store.attachments[first]);
      store.clearDraft(first);
    });
    expect(screen.getByTestId('chat-composer-send')).toBeDisabled();
    await act(async () => resolveClipboard({ filePaths: [] }));
    await waitFor(() => expect(useComposerDraftStore.getState().attachments[second]?.[0]?.status).toBe('ready'));
    expect(useComposerDraftStore.getState().attachments[first]).toBeUndefined();
    expect(screen.getByTestId('chat-composer-send')).toBeEnabled();
  });

  it('does not replace a multi-file paste with a single clipboard path', async () => {
    vi.mocked(hostApiFetchMock).mockImplementation(async (url: string) => {
      if (url === '/api/files/read-clipboard-paths') {
        return { filePaths: ['C:\\Users\\me\\a.txt'] };
      }
      if (url === '/api/files/stage-buffer') {
        return {
          id: 'file-id',
          fileName: 'a.txt',
          mimeType: 'text/plain',
          fileSize: 1,
          stagedPath: '/tmp/a.txt',
          preview: null,
          sourceKind: 'buffer',
        };
      }
      return { success: true, skills: [] };
    });

    const files = [
      new File([Uint8Array.from([1])], 'a.txt', { type: 'text/plain' }),
      new File([Uint8Array.from([2])], 'b.txt', { type: 'text/plain' }),
    ];
    renderChatInput();
    fireEvent.paste(screen.getByTestId('chat-composer-input'), {
      clipboardData: {
        items: files.map((file) => ({
          kind: 'file',
          getAsFile: () => file,
          webkitGetAsEntry: () => null,
        })),
        files,
      },
    });

    await waitFor(() => {
      expect(hostApiFetchMock).toHaveBeenCalledWith('/api/files/stage-buffer', expect.objectContaining({
        method: 'POST',
      }));
    });
    expect(hostApiFetchMock).not.toHaveBeenCalledWith('/api/files/stage-paths', expect.anything());
  });

  it('does not stage a longer clipboard list than the pasted files', async () => {
    vi.mocked(hostApiFetchMock).mockImplementation(async (url: string) => {
      if (url === '/api/files/read-clipboard-paths') {
        return { filePaths: ['C:\\Users\\me\\a.txt', 'C:\\Users\\me\\extra.txt'] };
      }
      if (url === '/api/files/stage-buffer') {
        return {
          id: 'file-id',
          fileName: 'a.txt',
          mimeType: 'text/plain',
          fileSize: 1,
          stagedPath: '/tmp/a.txt',
          preview: null,
          sourceKind: 'buffer',
        };
      }
      return { success: true, skills: [] };
    });

    const file = new File([Uint8Array.from([1])], 'a.txt', { type: 'text/plain' });
    renderChatInput();
    fireEvent.paste(screen.getByTestId('chat-composer-input'), {
      clipboardData: {
        items: [{
          kind: 'file',
          getAsFile: () => file,
          webkitGetAsEntry: () => null,
        }],
        files: [file],
      },
    });

    await waitFor(() => {
      expect(hostApiFetchMock).toHaveBeenCalledWith('/api/files/stage-buffer', expect.objectContaining({
        method: 'POST',
      }));
    });
    expect(hostApiFetchMock).not.toHaveBeenCalledWith('/api/files/stage-paths', expect.anything());
  });

  it('does not send a pasted folder until its clipboard path is recovered', async () => {
    let resolveClipboard: (value: { filePaths: string[] }) => void = () => {};
    const clipboardResult = new Promise<{ filePaths: string[] }>((resolve) => {
      resolveClipboard = resolve;
    });
    vi.mocked(hostApiFetchMock).mockImplementation(async (url: string) => {
      if (url === '/api/files/read-clipboard-paths') return clipboardResult;
      if (url === '/api/files/stage-paths') {
        return [{
          id: 'folder-id',
          fileName: 'chippo',
          mimeType: 'application/x-directory',
          fileSize: 0,
          stagedPath: 'C:\\Users\\me\\chippo',
          preview: null,
          sourceKind: 'path',
        }];
      }
      return { success: true, skills: [] };
    });

    const onSend = vi.fn(() => true);
    renderChatInput(onSend);
    const textbox = screen.getByTestId('chat-composer-input');
    fillComposer(textbox, 'hello');
    const folder = new File([], 'chippo');
    fireEvent.paste(textbox, {
      clipboardData: {
        items: [{
          kind: 'file',
          getAsFile: () => folder,
          webkitGetAsEntry: () => null,
        }],
        files: [folder],
      },
    });

    expect(screen.getByText('chippo')).toBeInTheDocument();
    expect(screen.getByTestId('chat-composer-send')).toBeDisabled();
    fireEvent.keyDown(textbox, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    expect(hostApiFetchMock).not.toHaveBeenCalledWith('/api/files/stage-paths', expect.anything());

    resolveClipboard({ filePaths: ['C:\\Users\\me\\chippo'] });
    await waitFor(() => {
      expect(screen.getByTestId('chat-composer-send')).toBeEnabled();
    });
    expect(screen.getAllByText('chippo')).toHaveLength(1);
    expect(screen.queryByText('Error')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chat-composer-send'));
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        'hello',
        [expect.objectContaining({
          fileName: 'chippo',
          status: 'ready',
          stagedPath: 'C:\\Users\\me\\chippo',
        })],
      );
    });
  });
});
