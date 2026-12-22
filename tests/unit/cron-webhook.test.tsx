import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Cron } from '@/pages/Cron';
import { runConfirmation } from '@/pages/Cron/delivery';
import { createCronApi } from '@electron/services/cron-api';
import type { CronJob } from '@shared/types/cron';
import type { TFunction } from 'i18next';

const state = vi.hoisted(() => ({
  jobs: [] as CronJob[], fetchJobs: vi.fn(), updateJob: vi.fn(),
}));
vi.mock('@electron/services/sessions-api', () => ({ loadSessionTranscriptByKey: vi.fn() }));
vi.mock('@/stores/cron', () => ({ useCronStore: () => state }));
vi.mock('@/stores/gateway', () => ({ useGatewayStore: () => ({ state: 'running' }) }));
vi.mock('@/stores/chat', () => ({ useChatStore: { getState: () => ({ currentAgentId: 'main' }) } }));
vi.mock('@/stores/agents', () => ({ useAgentsStore: () => [] }));
vi.mock('@/lib/host-api', () => ({ hostApi: { channels: { accounts: async () => ({ success: true, channels: [] }) } } }));
vi.mock('@/components/composer/ComposerEditor', () => ({ ComposerEditor: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('OpenClaw-managed webhook jobs', () => {
  it('projects no URL, warns on manual runs and leaves native delivery untouched on edit', async () => {
    const url = 'https://example.test/secret';
    const job = {
      id: 'job', enabled: true, name: 'Report', createdAtMs: 1, updatedAtMs: 2,
      schedule: { kind: 'cron', expr: '0 9 * * *' }, payload: { kind: 'agentTurn', message: 'Daily report' },
      delivery: { mode: 'webhook', to: url }, state: { lastRunAtMs: 2, lastError: 'Failed: ' + url },
    };
    const rpc = vi.fn(async (method: string, _params: unknown) => method === 'cron.list' ? { jobs: [job] } : job);
    const api = createCronApi({ gatewayManager: { rpc } as never });
    state.jobs = await api.list();
    expect(state.jobs[0].delivery).toEqual({ mode: 'webhook' });
    expect(JSON.stringify(state.jobs)).not.toContain(url);
    expect(rpc).toHaveBeenCalledTimes(1);
    await expect(api.toggle({ id: job.id, enabled: false })).resolves.toEqual({ success: true });
    expect(rpc).toHaveBeenLastCalledWith('cron.update', { id: job.id, patch: { enabled: false } });
    const t = vi.fn((key: string) => key) as unknown as TFunction<'cron'>;
    for (const enabled of [true, false]) {
      runConfirmation({ ...state.jobs[0], enabled }, t);
      expect(t).toHaveBeenLastCalledWith(enabled ? 'card.runNowConfirmMessage' : 'card.runPaused',
        { target: 'dialog.deliveryModeWebhook' });
    }

    state.updateJob.mockImplementation((id, input) => api.update({ id, input }));
    render(<TooltipProvider><Cron /></TooltipProvider>);
    expect(screen.getByTitle('dialog.deliveryModeWebhook')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'card.editTask' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('dialog.deliveryModeWebhook')).toBeInTheDocument();
    expect(dialog.queryByText('dialog.deliveryModeNone')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'dialog.saveChanges' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('cron.update', { id: 'job', patch: expect.objectContaining({ name: 'Report' }) }));
    expect(rpc.mock.lastCall?.[1]).not.toHaveProperty('patch.delivery');
    await api.update({ id: job.id, input: { name: 'Renamed', delivery: state.jobs[0].delivery } as never });
    expect(rpc).toHaveBeenLastCalledWith('cron.update', { id: job.id, patch: { name: 'Renamed' } });
  });
});
