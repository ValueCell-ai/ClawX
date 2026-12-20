import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Models } from '@/pages/Models/index';

const hostApiFetchMock = vi.fn();

const { gatewayState, settingsState } = vi.hoisted(() => ({
  gatewayState: {
    status: { state: 'running', port: 18789, connectedAt: 1, pid: 1234 },
  },
  settingsState: {
    devModeUnlocked: false,
  },
}));

vi.mock('@/stores/gateway', () => ({
  useGatewayStore: (selector: (state: typeof gatewayState) => unknown) => selector(gatewayState),
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: (selector: (state: typeof settingsState) => unknown) => selector(settingsState),
}));

vi.mock('@/stores/providers', () => ({
  useProviderStore: (selector: (state: { accounts: []; vendors: [] }) => unknown) => selector({ accounts: [], vendors: [] }),
}));

vi.mock('@/stores/agents', () => ({
  useAgentsStore: (selector: (state: { agents: [] }) => unknown) => selector({ agents: [] }),
}));

vi.mock('@/lib/host-api', () => ({
  hostApiFetch: (...args: unknown[]) => hostApiFetchMock(...args),
  hostApi: {
    usage: {
      recentTokenHistory: () => hostApiFetchMock('/api/usage/recent-token-history'),
    },
  },
}));

vi.mock('@/components/settings/ProvidersSettings', () => ({
  ProvidersSettings: () => <div data-testid="providers-settings-panel" />,
}));

vi.mock('@/components/settings/ImageGenerationSettings', () => ({
  ImageGenerationSettings: () => <div data-testid="image-generation-settings-panel" />,
}));

vi.mock('@/components/settings/AsrSettings', () => ({
  AsrSettings: () => <div data-testid="asr-settings-panel" />,
}));

vi.mock('@/components/common/FeedbackState', () => ({
  FeedbackState: ({ title }: { title: string }) => <div>{title}</div>,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | { count?: number }) => {
      if (typeof fallback === 'string') return fallback;
      return key;
    },
  }),
}));

function createUsageEntry(totalTokens: number) {
  return {
    timestamp: '2026-04-01T12:00:00.000Z',
    sessionId: `session-${totalTokens}`,
    agentId: 'main',
    model: 'gpt-5',
    provider: 'openai',
    inputTokens: totalTokens,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens,
  };
}

function renderModels(initialEntry = '/models') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <TooltipProvider>
        <Models />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

describe('Models page auto refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-02T12:00:00.000Z'));
    vi.clearAllMocks();
    settingsState.devModeUnlocked = false;
    gatewayState.status = { state: 'running', port: 18789, connectedAt: 1, pid: 1234 };
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    hostApiFetchMock.mockResolvedValue([createUsageEntry(27)]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('only loads usage on its tab and cancels retries when leaving it', async () => {
    hostApiFetchMock.mockResolvedValueOnce([]);
    renderModels();
    await act(async () => {
      fireEvent.focus(window);
      vi.advanceTimersByTime(30_000);
    });
    expect(hostApiFetchMock).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByTestId('models-tab-usage'), { button: 0 });
    await act(async () => { await Promise.resolve(); });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);

    fireEvent.mouseDown(screen.getByTestId('models-tab-chat'), { button: 0 });
    await act(async () => {
      fireEvent.focus(window);
      vi.advanceTimersByTime(30_000);
    });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('coalesces StrictMode setup, focus and timer events while a read is pending', async () => {
    hostApiFetchMock.mockReturnValueOnce(new Promise(() => {}));
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/models?tab=usage']}>
          <TooltipProvider><Models /></TooltipProvider>
        </MemoryRouter>
      </StrictMode>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.focus(window);
      vi.advanceTimersByTime(15_000);
    });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('pauses hidden reads and ignores a late result after becoming visible again', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof createUsageEntry>[]>();
    hostApiFetchMock.mockReturnValueOnce(pending.promise);
    renderModels('/models?tab=usage');
    await act(async () => { await Promise.resolve(); });
    const setVisibility = (value: string) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
      fireEvent(document, new Event('visibilitychange'));
    };
    setVisibility('hidden');
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await act(async () => { await Promise.resolve(); });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
    await act(async () => { pending.resolve([{ ...createUsageEntry(4), model: 'stale-model' }]); });
    expect(screen.getByTestId('token-usage-entry')).toHaveTextContent('gpt-5');
    expect(screen.queryByText('stale-model')).not.toBeInTheDocument();
  });

  it('refreshes token usage while the usage tab stays open', async () => {
    renderModels('/models?tab=usage');

    await act(async () => {
      await Promise.resolve();
    });
    expect(hostApiFetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
    });

    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
  });


  it('preserves usage pagination when the background refresh completes', async () => {
    const entries = Array.from({ length: 11 }, (_, index) => ({ ...createUsageEntry(index + 1), model: `page-model-${index}`, timestamp: new Date().toISOString() }));
    hostApiFetchMock.mockResolvedValue(entries);
    renderModels('/models?tab=usage');
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard:recentTokenHistory.next' }));
    expect(screen.getAllByTestId('token-usage-entry')[0]).toHaveTextContent('page-model-10');
    await act(async () => { vi.advanceTimersByTime(15_000); await Promise.resolve(); });
    expect(screen.getAllByTestId('token-usage-entry')[0]).toHaveTextContent('page-model-10');
    expect(hostApiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('gates voice and image settings behind developer mode', async () => {
    const { unmount } = renderModels();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('models-management-tabs')).toBeInTheDocument();
    expect(screen.getByTestId('models-tab-chat')).toBeInTheDocument();
    expect(screen.queryByTestId('models-tab-voice')).not.toBeInTheDocument();
    expect(screen.queryByTestId('models-tab-image-generation')).not.toBeInTheDocument();
    expect(screen.getByTestId('providers-settings-panel')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Token Usage History' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('models-tab-realtime-talk')).not.toBeInTheDocument();

    unmount();
    settingsState.devModeUnlocked = true;
    renderModels();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('models-tab-voice')).toBeInTheDocument();
    expect(screen.getByTestId('models-tab-image-generation')).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByTestId('models-tab-voice'), { button: 0 });
    expect(screen.getByTestId('asr-settings-panel')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Token Usage History' })).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByTestId('models-tab-image-generation'), { button: 0 });
    expect(screen.getByTestId('image-generation-settings-panel')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Token Usage History' })).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByTestId('models-tab-usage'), { button: 0 });
    await act(async () => { await Promise.resolve(); });
    expect(within(screen.getByRole('columnheader', { name: 'columns.cost' })).getByRole('button', { name: 'costHelp' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Token Usage History' })).not.toBeInTheDocument();
  });

  it('opens only an allowed Models tab from the tab query parameter', async () => {
    const { unmount } = renderModels('/models?tab=realtime-talk');

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('models-tab-chat')).toHaveAttribute('data-state', 'active');
    expect(screen.queryByTestId('models-tab-realtime-talk')).not.toBeInTheDocument();

    unmount();
    const lockedVoiceRender = renderModels('/models?tab=voice');

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('models-tab-chat')).toHaveAttribute('data-state', 'active');
    expect(screen.queryByTestId('models-tab-voice')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asr-settings-panel')).not.toBeInTheDocument();

    lockedVoiceRender.unmount();
    settingsState.devModeUnlocked = true;
    const voiceRender = renderModels('/models?tab=voice');

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('models-tab-voice')).toHaveAttribute('data-state', 'active');
    expect(screen.getByTestId('asr-settings-panel')).toBeInTheDocument();

    voiceRender.unmount();
    renderModels('/models?tab=unsupported');

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('models-tab-chat')).toHaveAttribute('data-state', 'active');
    expect(screen.getByTestId('providers-settings-panel')).toBeInTheDocument();
  });
});
