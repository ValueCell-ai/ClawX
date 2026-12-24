import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Agents } from '../../src/pages/Agents/index';
import { TooltipProvider } from '../../src/components/ui/tooltip';

const channelsAccountsMock = vi.fn();
const subscribeHostEventMock = vi.fn();
const fetchAgentsMock = vi.fn();
const updateAgentMock = vi.fn();
const updateAgentModelMock = vi.fn();
const refreshProviderSnapshotMock = vi.fn();
const loadWorkspaceMock = vi.fn();
const readTextMock = vi.fn();
const saveInstructionsMock = vi.fn();
const newSessionMock = vi.fn();
const createAgentMock = vi.fn();
const setWorkspaceMock = vi.fn();

const { gatewayState, agentsState, providersState } = vi.hoisted(() => ({
  gatewayState: {
    status: { state: 'running', port: 18789 },
  },
  agentsState: {
    agents: [] as Array<Record<string, unknown>>,
    defaultModelRef: null as string | null,
    loading: false,
    error: null as string | null,
  },
  providersState: {
    accounts: [] as Array<Record<string, unknown>>,
    statuses: [] as Array<Record<string, unknown>>,
    vendors: [] as Array<Record<string, unknown>>,
    defaultAccountId: '' as string,
  },
}));

vi.mock('@/stores/gateway', () => ({
  useGatewayStore: (selector: (state: typeof gatewayState) => unknown) => selector(gatewayState),
}));

vi.mock('@/stores/agents', () => ({
  useAgentsStore: (selector?: (state: typeof agentsState & {
    fetchAgents: typeof fetchAgentsMock;
    updateAgent: typeof updateAgentMock;
    updateAgentModel: typeof updateAgentModelMock;
    createAgent: ReturnType<typeof vi.fn>;
    deleteAgent: ReturnType<typeof vi.fn>;
  }) => unknown) => {
    const state = {
      ...agentsState,
      fetchAgents: fetchAgentsMock,
      updateAgent: updateAgentMock,
      updateAgentModel: updateAgentModelMock,
      createAgent: createAgentMock,
      deleteAgent: vi.fn(),
    };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));

vi.mock('@/stores/providers', () => ({
  useProviderStore: (selector: (state: typeof providersState & {
    refreshProviderSnapshot: typeof refreshProviderSnapshotMock;
  }) => unknown) => {
    const state = {
      ...providersState,
      refreshProviderSnapshot: refreshProviderSnapshotMock,
    };
    return selector(state);
  },
}));

vi.mock('@/lib/host-api', () => ({
  hostApi: {
    files: {
      readText: (...args: unknown[]) => readTextMock(...args),
    },
    agents: {
      saveInstructions: (...args: unknown[]) => saveInstructionsMock(...args),
    },
    channels: {
      accounts: (...args: unknown[]) => channelsAccountsMock(...args),
    },
  },
}));

vi.mock('@/lib/agent-workspace', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/agent-workspace')>(),
  loadAgentWorkspace: (...args: unknown[]) => loadWorkspaceMock(...args),
}));
vi.mock('@/stores/chat', () => ({
  useChatStore: Object.assign((selector: (state: { sessions: [] }) => unknown) => selector({ sessions: [] }), {
    getState: () => ({ newSession: newSessionMock }),
  }),
}));
vi.mock('@/stores/settings', () => ({
  useSettingsStore: { getState: () => ({ setChatWorkspacePath: setWorkspaceMock }) },
}));

vi.mock('@/lib/host-events', () => ({
  hostEvents: {
    onGatewayChannelStatus: (handler: unknown) => subscribeHostEventMock('gateway:channel-status', handler),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/components/file-preview/FilePreviewSurface', () => ({
  FilePreviewSurface: ({ file, leadingHeader, trailingHeader, bodyOverride }: { file: { fileName: string } | null; leadingHeader?: React.ReactNode; trailingHeader?: React.ReactNode; bodyOverride?: React.ReactNode }) => <div>{leadingHeader}<span>{file?.fileName}</span>{trailingHeader}{bodyOverride}</div>,
}));

describe('Agents page status refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gatewayState.status = { state: 'running', port: 18789 };
    agentsState.agents = [];
    agentsState.defaultModelRef = null;
    providersState.accounts = [];
    providersState.statuses = [];
    providersState.vendors = [];
    providersState.defaultAccountId = '';
    fetchAgentsMock.mockResolvedValue(undefined);
    updateAgentMock.mockResolvedValue(undefined);
    updateAgentModelMock.mockResolvedValue(undefined);
    createAgentMock.mockResolvedValue(undefined);
    refreshProviderSnapshotMock.mockResolvedValue(undefined);
    loadWorkspaceMock.mockImplementation(async (workspace: string) => ({
      workspace, instructions: 'Use primary sources.\n\nPreserve all existing rules.', readOnly: false, error: null,
      files: [
        { filePath: `${workspace}/SOUL.md`, fileName: 'SOUL.md', ext: '.md', mimeType: 'text/markdown', contentType: 'document' },
      ],
    }));
    readTextMock.mockResolvedValue({ ok: true, content: 'Use primary sources.\n\nPreserve all existing rules.', readOnly: false });
    saveInstructionsMock.mockResolvedValue({ conflict: false });
    channelsAccountsMock.mockResolvedValue({
      success: true,
      channels: [],
    });
  });

  it('refetches channel accounts when gateway channel-status events arrive', async () => {
    let channelStatusHandler: (() => void) | undefined;
    subscribeHostEventMock.mockImplementation((eventName: string, handler: () => void) => {
      if (eventName === 'gateway:channel-status') {
        channelStatusHandler = handler;
      }
      return vi.fn();
    });

    render(<AgentsWithRouter />);

    await waitFor(() => {
      expect(fetchAgentsMock).toHaveBeenCalledTimes(1);
      expect(channelsAccountsMock).toHaveBeenCalledWith();
    });
    expect(subscribeHostEventMock).toHaveBeenCalledWith('gateway:channel-status', expect.any(Function));

    await act(async () => {
      channelStatusHandler?.();
    });

    await waitFor(() => {
      expect(channelsAccountsMock).toHaveBeenCalledTimes(2);
    });
  });

  it('refetches channel accounts when the gateway transitions to running after mount', async () => {
    gatewayState.status = { state: 'starting', port: 18789 };

    const { rerender } = render(<AgentsWithRouter />);

    await waitFor(() => {
      expect(fetchAgentsMock).toHaveBeenCalledTimes(1);
      expect(channelsAccountsMock).toHaveBeenCalledWith();
    });

    gatewayState.status = { state: 'running', port: 18789 };
    await act(async () => {
      rerender(<AgentsWithRouter />);
    });

    await waitFor(() => {
      expect(channelsAccountsMock).toHaveBeenCalledTimes(2);
    });
  });

  it('shows the read-only state while the Gateway is stopped', async () => {
    gatewayState.status = { state: 'stopped', port: 18789 };

    render(<AgentsWithRouter />);

    await waitFor(() => {
      expect(fetchAgentsMock).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByText('gatewayWarning')).toBeInTheDocument();
    expect(screen.getByTestId('agents-add-button')).toBeDisabled();
  });

  const mainAgent = {
    id: 'main', name: 'Main', isDefault: true, modelDisplay: 'model-a',
    modelRef: 'custom-12345678/model-a', overrideModelRef: null,
    inheritedModel: true, workspace: '/workspace', agentDir: '/agent',
    mainSessionKey: 'agent:main:main', channelTypes: [],
  };

  it('stages a configured model until the overview is saved', async () => {
    agentsState.agents = [mainAgent];
    agentsState.defaultModelRef = 'custom-12345678/model-a';
    providersState.accounts = [{ id: 'custom-12345678', label: 'Research Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', metadata: { customModels: ['model-a', 'model-b'] }, updatedAt: '2026-10-31' }];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    const trigger = screen.getByTestId('agent-model-picker-button');
    expect(trigger.id).not.toBe('');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('menuitemradio', { name: 'model-b' }), { key: 'Enter' });
    expect(updateAgentModelMock).not.toHaveBeenCalled();
    expect(trigger).toHaveTextContent('model-b');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('agent-overview-save'));
    await waitFor(() => expect(updateAgentModelMock).toHaveBeenCalledWith('main', 'custom-12345678/model-b'));
  });

  it('shows the selected provider when two providers offer the same model', async () => {
    agentsState.agents = [mainAgent];
    providersState.accounts = [
      { id: 'custom-12345678', label: 'Research Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', updatedAt: '2026-10-31' },
      { id: 'custom-87654321', label: 'Studio', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', updatedAt: '2026-10-30' },
    ];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    const picker = screen.getByTestId('agent-model-picker-button');
    expect(picker).toHaveTextContent('model-a');
    expect(picker).toHaveTextContent('Research Lab');
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    const studio = await screen.findByRole('group', { name: 'Studio' });
    fireEvent.keyDown(within(studio).getByRole('menuitemradio', { name: 'model-a' }), { key: 'Enter' });
    expect(picker).toHaveTextContent('Studio');
    expect(picker).not.toHaveTextContent('Research Lab');
    expect(updateAgentModelMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('agent-overview-save'));
    await waitFor(() => expect(updateAgentModelMock).toHaveBeenCalledWith('main', 'custom-87654321/model-a'));
  });

  it('keeps an unknown inherited model visible and does not write it while browsing or cancelling', async () => {
    agentsState.agents = [{ ...mainAgent, modelRef: 'external/exact-model', modelDisplay: 'exact-model' }];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    expect(screen.getByTestId('agent-model-picker-button')).toHaveTextContent('external/exact-model');
    expect(screen.getByTestId('agent-model-picker-button')).toHaveAttribute('title', 'external/exact-model');
    expect(screen.getByTestId('agent-model-picker-button')).toBeDisabled();
    expect(screen.getByTestId('agent-model-legacy-hint')).toBeInTheDocument();
    expect(screen.queryByLabelText('profile.modelRefLabel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'profile.close' }));
    expect(updateAgentModelMock).not.toHaveBeenCalled();
    expect(createAgentMock).not.toHaveBeenCalled();
  });

  it('keeps an external model until a configured model is explicitly saved', async () => {
    agentsState.agents = [{ ...mainAgent, modelRef: 'external/exact-model', modelDisplay: 'exact-model' }];
    providersState.accounts = [{ id: 'custom-12345678', label: 'Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', updatedAt: '2026-10-31' }];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    const picker = screen.getByTestId('agent-model-picker-button');
    expect(picker).toHaveTextContent('external/exact-model');
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    const configuredModel = await screen.findByRole('menuitemradio', { name: 'model-a' });
    expect(updateAgentModelMock).not.toHaveBeenCalled();
    fireEvent.keyDown(configuredModel, { key: 'Enter' });
    expect(updateAgentModelMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('agent-overview-save'));
    await waitFor(() => expect(updateAgentModelMock).toHaveBeenCalledWith('main', 'custom-12345678/model-a'));
  });

  it('saves the name and model together only from the overview footer', async () => {
    agentsState.agents = [mainAgent];
    providersState.accounts = [{ id: 'custom-12345678', label: 'Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', metadata: { customModels: ['model-a', 'model-b'] }, updatedAt: '2026-10-31' }];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    fireEvent.change(screen.getByLabelText('settingsDialog.nameLabel'), { target: { value: 'New name' } });
    fireEvent.keyDown(screen.getByTestId('agent-model-picker-button'), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('menuitemradio', { name: 'model-b' }), { key: 'Enter' });
    expect(updateAgentMock).not.toHaveBeenCalled();
    expect(updateAgentModelMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('agent-overview-save'));
    await waitFor(() => expect(updateAgentModelMock).toHaveBeenCalledWith('main', 'custom-12345678/model-b'));
    expect(updateAgentMock).toHaveBeenCalledWith('main', 'New name');
  });

  it('keeps the model draft in the dialog if its save fails after saving the name', async () => {
    agentsState.agents = [mainAgent];
    providersState.accounts = [{ id: 'custom-12345678', label: 'Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', metadata: { customModels: ['model-a', 'model-b'] }, updatedAt: '2026-10-31' }];
    updateAgentModelMock.mockRejectedValueOnce(new Error('save failed'));
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    fireEvent.change(screen.getByLabelText('settingsDialog.nameLabel'), { target: { value: 'New name' } });
    fireEvent.keyDown(screen.getByTestId('agent-model-picker-button'), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('menuitemradio', { name: 'model-b' }), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('agent-overview-save'));
    await waitFor(() => expect(updateAgentModelMock).toHaveBeenCalled());
    expect(updateAgentMock).toHaveBeenCalledWith('main', 'New name');
    expect(screen.getByTestId('agent-detail-dialog')).toBeVisible();
    expect(screen.getByTestId('agent-model-picker-button')).toHaveTextContent('model-b');
  });

  it('confirms before discarding an unsaved model choice', async () => {
    agentsState.agents = [mainAgent];
    providersState.accounts = [{ id: 'custom-12345678', label: 'Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', metadata: { customModels: ['model-a', 'model-b'] }, updatedAt: '2026-10-31' }];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    fireEvent.keyDown(screen.getByTestId('agent-model-picker-button'), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('menuitemradio', { name: 'model-b' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'common:actions.cancel' }));
    expect(screen.getByText('settingsDialog.unsavedChangesTitle')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'settingsDialog.closeWithoutSaving' }));
    expect(updateAgentModelMock).not.toHaveBeenCalled();
  });

  it('treats returning to the inherited model as no change', async () => {
    agentsState.agents = [mainAgent];
    providersState.accounts = [{ id: 'custom-12345678', label: 'Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', metadata: { customModels: ['model-a', 'model-b'] }, updatedAt: '2026-10-31' }];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    const picker = screen.getByTestId('agent-model-picker-button');
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('menuitemradio', { name: 'model-b' }), { key: 'Enter' });
    expect(screen.getByTestId('agent-overview-save')).toBeEnabled();
    await waitFor(() => expect(screen.queryByTestId('agent-model-picker-menu')).not.toBeInTheDocument());
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('menuitemradio', { name: 'model-a' }), { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('agent-overview-save')).toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'common:actions.cancel' }));
    expect(updateAgentModelMock).not.toHaveBeenCalled();
  });

  it('keeps a separate SOUL.md draft open after saving overview settings', async () => {
    agentsState.agents = [mainAgent];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    fireEvent.change(screen.getByLabelText('settingsDialog.nameLabel'), { target: { value: 'New name' } });
    fireEvent.click(screen.getByTestId('agent-tab-profile'));
    fireEvent.click(await screen.findByRole('button', { name: 'profile.editStyle' }));
    fireEvent.change(screen.getByTestId('agent-style-editor'), { target: { value: 'Unfinished work style' } });
    fireEvent.click(screen.getByTestId('agent-tab-overview'));
    fireEvent.click(screen.getByTestId('agent-overview-save'));
    await waitFor(() => expect(screen.getByTestId('agent-tab-profile')).toHaveAttribute('data-state', 'active'));
    expect(updateAgentMock).toHaveBeenCalledWith('main', 'New name');
    expect(screen.getByTestId('agent-style-editor')).toHaveValue('Unfinished work style');
    expect(saveInstructionsMock).not.toHaveBeenCalled();
  });

  it('requires a configured model to create an assistant and never writes when cancelled', async () => {
    agentsState.agents = [mainAgent];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agents-add-button'));
    fireEvent.change(screen.getByLabelText('createDialog.nameLabel'), { target: { value: 'Planner' } });
    expect(screen.getByTestId('agent-create-model-picker-button')).toBeDisabled();
    expect(screen.getByTestId('agent-create-model-picker-button')).toHaveTextContent('profile.notConfigured');
    expect(screen.getByRole('button', { name: 'createDialog.submit' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'common:actions.cancel' }));
    expect(createAgentMock).not.toHaveBeenCalled();
    expect(updateAgentModelMock).not.toHaveBeenCalled();
  });

  it('includes the explicit model in assistant creation without a follow-up model write', async () => {
    agentsState.agents = [mainAgent];
    providersState.accounts = [{ id: 'custom-12345678', label: 'Lab', vendorId: 'custom', authMode: 'local', enabled: true, model: 'model-a', updatedAt: '2026-10-31' }];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agents-add-button'));
    fireEvent.change(screen.getByLabelText('createDialog.nameLabel'), { target: { value: 'Planner' } });
    fireEvent.click(screen.getByRole('button', { name: 'createDialog.submit' }));
    await waitFor(() => expect(createAgentMock).toHaveBeenCalledWith('Planner', { inheritWorkspace: false, instructions: '', modelRef: mainAgent.modelRef }));
    expect(updateAgentModelMock).not.toHaveBeenCalled();
  });

  it('edits the full native SOUL.md and keeps the default assistant name editable', async () => {
    agentsState.agents = [mainAgent];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    expect(screen.getByLabelText('settingsDialog.nameLabel')).not.toHaveAttribute('readonly');
    fireEvent.click(screen.getByTestId('agent-tab-profile'));
    fireEvent.click(await screen.findByRole('button', { name: 'profile.editStyle' }));
    const editor = screen.getByTestId('agent-style-editor');
    expect(editor).toHaveValue('Use primary sources.\n\nPreserve all existing rules.');
    fireEvent.change(editor, { target: { value: 'New role.\n\nPreserve all existing rules.' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'common:actions.save' }).find(button => !button.hasAttribute('disabled'))!);
    await waitFor(() => expect(saveInstructionsMock).toHaveBeenCalledWith('main', 'Use primary sources.\n\nPreserve all existing rules.', 'New role.\n\nPreserve all existing rules.'));
  });

  it('preserves a conflicting instruction draft and offers an explicit reload', async () => {
    agentsState.agents = [mainAgent];
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    fireEvent.click(screen.getByTestId('agent-tab-profile'));
    fireEvent.click(await screen.findByRole('button', { name: 'profile.editStyle' }));
    fireEvent.change(screen.getByTestId('agent-style-editor'), { target: { value: 'My draft' } });
    saveInstructionsMock.mockResolvedValue({ conflict: true, content: 'External update' });
    fireEvent.click(screen.getAllByRole('button', { name: 'common:actions.save' }).find(button => !button.hasAttribute('disabled'))!);
    await screen.findByRole('button', { name: 'profile.reloadStyle' });
    expect(saveInstructionsMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('agent-style-editor')).toHaveValue('My draft');
    fireEvent.click(screen.getByRole('button', { name: 'profile.reloadStyle' }));
    expect(screen.getByTestId('agent-style-editor')).toHaveValue('External update');
  });

  it('keeps an instruction draft when selecting another file and returning', async () => {
    agentsState.agents = [mainAgent];
    loadWorkspaceMock.mockResolvedValue({ workspace: '/workspace', instructions: 'Original style', readOnly: false, error: null, files: [
      { fileName: 'SOUL.md', filePath: '/workspace/SOUL.md' },
      { fileName: 'AGENTS.md', filePath: '/workspace/AGENTS.md' },
    ] });
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    fireEvent.mouseDown(screen.getByTestId('agent-tab-profile'), { button: 0 });
    fireEvent.click(await screen.findByRole('button', { name: 'profile.editStyle' }));
    fireEvent.change(screen.getByTestId('agent-style-editor'), { target: { value: 'Unfinished draft' } });
    const tree = screen.getByRole('tree');
    const rules = within(tree).getByText('AGENTS.md').closest('button')!;
    act(() => rules.focus());
    fireEvent.click(rules);
    expect(screen.queryByTestId('agent-style-editor')).not.toBeInTheDocument();
    const soul = within(tree).getByText('SOUL.md').closest('button')!;
    act(() => soul.focus());
    fireEvent.click(soul);
    expect(screen.getByTestId('agent-style-editor')).toHaveValue('Unfinished draft');
    expect(screen.getByTestId('agent-tab-profile')).toHaveAttribute('data-state', 'active');
    expect(saveInstructionsMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'common:actions.close' }));
    expect(screen.getByText('settingsDialog.unsavedChangesTitle')).toBeVisible();
  });

  it('does not offer editing when Main marks the instruction file read-only', async () => {
    agentsState.agents = [mainAgent];
    loadWorkspaceMock.mockResolvedValue({ workspace: '/workspace', instructions: 'Read-only style', readOnly: true, files: [{ fileName: 'SOUL.md', filePath: '/workspace/SOUL.md' }], error: null });
    render(<AgentsWithRouter />);
    fireEvent.click(screen.getByTestId('agent-manage-main'));
    fireEvent.click(screen.getByTestId('agent-tab-profile'));
    await screen.findByText('profile.readOnlyStyle');
    expect(screen.queryByRole('button', { name: 'profile.editStyle' })).not.toBeInTheDocument();
  });

  it('keeps the last agent snapshot visible while a refresh is in flight', async () => {
    agentsState.agents = [
      {
        id: 'main',
        name: 'Main',
        isDefault: true,
        modelDisplay: 'gpt-5',
        modelRef: 'openai/gpt-5',
        overrideModelRef: null,
        inheritedModel: true,
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        mainSessionKey: 'agent:main:main',
        channelTypes: [],
      },
    ];

    const { rerender } = render(<AgentsWithRouter />);

    expect(await screen.findByText('Main')).toBeInTheDocument();

    agentsState.loading = true;
    await act(async () => {
      rerender(<AgentsWithRouter />);
    });

    expect(screen.getByText('Main')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps the blocking spinner during the initial load before any stable snapshot exists', async () => {
    agentsState.loading = true;
    fetchAgentsMock.mockImplementation(() => new Promise(() => {}));
    refreshProviderSnapshotMock.mockImplementation(() => new Promise(() => {}));
    channelsAccountsMock.mockImplementation(() => new Promise(() => {}));

    const { container } = render(<AgentsWithRouter />);

    expect(container.querySelector('svg.animate-spin')).toBeTruthy();
    expect(screen.getByText('title')).toBeInTheDocument();
  });
});

function AgentsWithRouter() { return <MemoryRouter><TooltipProvider><Agents /></TooltipProvider></MemoryRouter>; }
