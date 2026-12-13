import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Skills } from '@/pages/Skills';
import { TooltipProvider } from '@/components/ui/tooltip';

const fetchSkillsMock = vi.fn();
const enableSkillMock = vi.fn();
const disableSkillMock = vi.fn();
const setSkillsEnabledMock = vi.fn();
const searchSkillsMock = vi.fn();
const installSkillMock = vi.fn();
const uninstallSkillMock = vi.fn();
const clawhubCapabilityMock = vi.fn();
const clawhubOpenSkillPathMock = vi.fn();
const openclawGetSkillsDirMock = vi.fn();
const shellOpenExternalMock = vi.fn();

const { gatewayState, skillsState } = vi.hoisted(() => ({
  gatewayState: {
    status: { state: 'running', port: 18789, gatewayReady: true } as {
      state: string;
      port: number;
      gatewayReady?: boolean;
    },
  },
  skillsState: {
    skills: [] as Array<Record<string, unknown>>,
  },
}));

vi.mock('@/stores/skills', () => ({
  useSkillsStore: () => ({
    skills: skillsState.skills,
    loading: false,
    error: null,
    fetchSkills: fetchSkillsMock,
    enableSkill: enableSkillMock,
    disableSkill: disableSkillMock,
    setSkillsEnabled: setSkillsEnabledMock,
    searchResults: [],
    searchSkills: searchSkillsMock,
    installSkill: installSkillMock,
    uninstallSkill: uninstallSkillMock,
    searching: false,
    searchError: null,
    installing: {},
  }),
}));

vi.mock('@/stores/gateway', () => ({
  useGatewayStore: (selector: (state: typeof gatewayState) => unknown) => selector(gatewayState),
}));

vi.mock('@/lib/host-api', () => ({
  hostApi: {
    openclaw: {
      getSkillsDir: () => openclawGetSkillsDirMock(),
    },
    shell: {
      openExternal: (...args: unknown[]) => shellOpenExternalMock(...args),
    },
    skills: {
      clawhubCapability: () => clawhubCapabilityMock(),
      clawhubOpenSkillPath: (...args: unknown[]) => clawhubOpenSkillPathMock(...args),
    },
  },
}));

vi.mock('@/extensions/registry', () => ({
  rendererExtensionRegistry: {
    getSkillDetailMetaComponents: () => [],
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

describe('Skills page gateway readiness', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    gatewayState.status = { state: 'running', port: 18789, gatewayReady: true };
    skillsState.skills = [];
    openclawGetSkillsDirMock.mockResolvedValue('/tmp/.openclaw/skills');
    shellOpenExternalMock.mockResolvedValue(undefined);
    clawhubCapabilityMock.mockResolvedValue({ success: true, capability: { canSearch: false, canInstall: false } });
    clawhubOpenSkillPathMock.mockResolvedValue({ success: true });
    fetchSkillsMock.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps loading skills while gatewayReady is false and hides the banner once local skills fetch succeeds', async () => {
    gatewayState.status = { state: 'running', port: 18789, gatewayReady: false };
    render(<Skills />);

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(fetchSkillsMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('skills-gateway-banner')).not.toBeInTheDocument();
  });

  it('keeps startup readiness feedback out of the Skills page banner', async () => {
    fetchSkillsMock.mockResolvedValue(false);
    gatewayState.status = { state: 'running', port: 18789, gatewayReady: false };
    render(<Skills />);

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(fetchSkillsMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('skills-gateway-banner')).not.toBeInTheDocument();
  });

  it('still fetches local skills when the gateway is stopped', async () => {
    gatewayState.status = { state: 'stopped', port: 18789 };
    render(<Skills />);

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(fetchSkillsMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('actions.installSkill')).not.toBeInTheDocument();
    expect(screen.queryByText('tabs.marketplace')).not.toBeInTheDocument();
    expect(searchSkillsMock).not.toHaveBeenCalled();
  });

  it('filters the list via enabled and disabled buttons', async () => {
    gatewayState.status = { state: 'stopped', port: 18789 };
    skillsState.skills = [
      { id: 'pdf', name: 'PDF', description: 'enabled skill', enabled: true, source: 'openclaw-managed' },
      { id: 'xlsx', name: 'XLSX', description: 'disabled skill', enabled: false, source: 'openclaw-managed' },
    ];

    render(<Skills />);

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(screen.getByText('PDF')).toBeInTheDocument();
    expect(screen.getByText('XLSX')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('skills-filter-enabled'));
    expect(screen.getByText('PDF')).toBeInTheDocument();
    expect(screen.queryByText('XLSX')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('skills-filter-disabled'));
    expect(screen.queryByText('PDF')).not.toBeInTheDocument();
    expect(screen.getByText('XLSX')).toBeInTheDocument();
  });

  it('only uninstalls eligible managed skills by their local slug after confirmation', async () => {
    gatewayState.status = { state: 'stopped', port: 18789 };
    const managed = { source: 'openclaw-managed', enabled: false, description: 'Local skill' };
    skillsState.skills = [
      { ...managed, id: 'notes', name: 'Notes', slug: 'notes-helper', baseDir: 'C:\\skills\\notes-helper' },
      { ...managed, id: 'core', name: 'Core', slug: 'core', isCore: true },
      { ...managed, id: 'project', name: 'Project', slug: 'project', source: 'openclaw-workspace' },
      { ...managed, id: 'bundled', name: 'Bundled', slug: 'bundled', source: 'openclaw-bundled' },
      { ...managed, id: 'missing', name: 'Missing slug' },
      { ...managed, id: 'different', name: 'Different folder', slug: 'notes-helper', baseDir: '/skills/other' },
      { ...managed, id: 'invalid', name: 'Invalid slug', slug: '../other' },
    ];
    await act(async () => {
      render(<TooltipProvider><Skills /></TooltipProvider>);
    });
    const uninstall = screen.getByRole('button', { name: 'actions.uninstall' });
    fireEvent.click(uninstall);
    expect(screen.getByRole('dialog')).toHaveTextContent('uninstallConfirm');
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel-button'));
    expect(uninstallSkillMock).not.toHaveBeenCalled();
    fireEvent.click(uninstall);
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm-button'));
    });
    expect(uninstallSkillMock).toHaveBeenCalledExactlyOnceWith('notes-helper');
    expect(searchSkillsMock).not.toHaveBeenCalled();
  });

  it('keeps version metadata in details without slug badges or hash-only preinstalled versions', async () => {
    gatewayState.status = { state: 'stopped', port: 18789 };
    skillsState.skills = [
      {
        id: 'self-improvement-agent',
        slug: 'self-improvement-agent',
        name: 'self-improvement',
        description: 'versionless local skill',
        enabled: true,
        source: 'openclaw-managed',
        baseDir: '/tmp/self-improvement',
      },
      {
        id: 'pdf',
        slug: 'pdf',
        name: 'pdf',
        description: 'placeholder version skill',
        enabled: true,
        version: '1.0.0',
        source: 'openclaw-managed',
        baseDir: '/tmp/pdf',
      },
      {
        id: 'docx',
        slug: 'docx',
        name: 'docx',
        description: 'hash version skill',
        enabled: true,
        source: 'openclaw-managed',
        baseDir: '/tmp/docx',
      },
      {
        id: 'custom-skill',
        slug: 'custom-skill',
        name: 'custom-skill',
        description: 'real version skill',
        enabled: true,
        version: '0.1.3',
        source: 'openclaw-managed',
        baseDir: '/tmp/custom-skill',
      },
    ];

    render(<TooltipProvider><Skills /></TooltipProvider>);

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(screen.queryByText('self-improvement-agent')).not.toBeInTheDocument();
    expect(screen.queryByText('v1.0.0')).not.toBeInTheDocument();
    expect(screen.queryByText('v0.1.3')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('custom-skill'));
    expect(screen.getByRole('dialog')).toHaveTextContent('v0.1.3');
    fireEvent.click(screen.getByRole('button', { name: 'detail.close' }));
    fireEvent.click(screen.getByText('pdf'));
    expect(screen.getByRole('dialog')).toHaveTextContent('v1.0.0');
    fireEvent.click(screen.getByRole('button', { name: 'detail.close' }));

    fireEvent.click(screen.getByText('docx'));
    expect(screen.queryByText(/^v[a-f0-9]{40}$/i)).not.toBeInTheDocument();
  });

  it('does not show uninstall for plugin-provided skills', async () => {
    gatewayState.status = { state: 'stopped', port: 18789 };
    skillsState.skills = [
      { id: 'browser-automation', slug: 'browser-automation', name: 'Browser Automation', description: 'plugin skill', enabled: true, source: 'openclaw-plugin', baseDir: '/tmp/plugin-skill' },
    ];

    render(<Skills />);

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(screen.queryByRole('button', { name: 'actions.uninstall' })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByText('Browser Automation'));
    });
    expect(screen.queryByText('detail.uninstall')).not.toBeInTheDocument();
    expect(screen.queryByText('detail.disable')).not.toBeInTheDocument();
  });
});
