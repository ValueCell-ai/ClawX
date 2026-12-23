import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Cron } from '@/pages/Cron';
import { runConfirmation } from '@/pages/Cron/delivery';
import { readDurableOpenClawConfig } from '@electron/gateway/config-delivery';
import { createCronApi } from '@electron/services/cron-api';
import type { CronJob } from '@shared/types/cron';
import type { TFunction } from 'i18next';

const state = vi.hoisted(() => ({
  jobs: [] as CronJob[], fetchJobs: vi.fn(), updateJob: vi.fn(),
}));
vi.mock('@electron/gateway/config-delivery', () => ({ readDurableOpenClawConfig: vi.fn(async () => ({})) }));
vi.mock('@electron/services/sessions-api', () => ({ loadSessionTranscriptByKey: vi.fn() }));
vi.mock('@/stores/cron', () => ({ useCronStore: () => state }));
vi.mock('@/stores/gateway', () => ({ useGatewayStore: () => ({ state: 'running' }) }));
vi.mock('@/stores/chat', () => ({ useChatStore: { getState: () => ({ currentAgentId: 'main' }) } }));
vi.mock('@/stores/agents', () => ({ useAgentsStore: () => [] }));
vi.mock('@/lib/host-api', () => ({ hostApi: { channels: { accounts: async () => ({ success: true, channels: [] }) } } }));
vi.mock('@/components/composer/ComposerEditor', () => ({ ComposerEditor: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('OpenClaw-managed webhook jobs', () => {
  const url = 'https://example.test/secret';
  const destination = { mode: 'webhook', to: url };
  it.each([
    destination,
    { mode: 'announce', channel: 'last', completionDestination: destination },
    { mode: 'announce', completionDestination: destination },
    { mode: 'announce', channel: 'telegram', to: 'recipient', completionDestination: destination },
    { mode: 'none', failureDestination: destination },
    { mode: 'announce' },
  ])('keeps native delivery private and read-only for %o', async delivery => {
    const job = {
      id: 'job', enabled: true, name: 'Report', createdAtMs: 1, updatedAtMs: 2,
      schedule: { kind: 'cron', expr: '0 9 * * *' }, payload: { kind: 'agentTurn', message: 'Daily report' },
      delivery, state: { lastRunAtMs: 2, lastError: 'Failed: ' + url },
    };
    const rpc = vi.fn(async (method: string, _params: unknown) => method === 'cron.list' ? { jobs: [job] } : job);
    const api = createCronApi({ gatewayManager: { rpc } as never });
    state.jobs = await api.list();
    expect(state.jobs[0].delivery).toEqual({ mode: 'managed' });
    expect(JSON.stringify(state.jobs)).not.toContain(url);
    expect(rpc).toHaveBeenCalledTimes(1);
    await expect(api.toggle({ id: job.id, enabled: false })).resolves.toEqual({ success: true });
    expect(rpc).toHaveBeenLastCalledWith('cron.update', { id: job.id, patch: { enabled: false } });
    const t = vi.fn((key: string) => key) as unknown as TFunction<'cron'>;
    for (const enabled of [true, false]) {
      const message = runConfirmation({ ...state.jobs[0], enabled }, t);
      if (delivery.mode === 'announce' && 'to' in delivery && delivery.to === 'recipient') {
        expect(message).toBe(enabled ? 'card.runWithExtraRoute' : 'card.runPausedWithExtraRoute');
        expect(t).toHaveBeenLastCalledWith(message, { target: expect.stringContaining('recipient') });
      } else {
        expect(message).toBe(enabled ? 'card.runExternal' : 'card.runPausedExternal');
      }
    }

    state.updateJob.mockImplementation((id, input) => api.update({ id, input }));
    render(<TooltipProvider><Cron /></TooltipProvider>);
    expect(screen.queryByText(/webhook/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'card.editTask' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('dialog.deliveryManaged')).toBeInTheDocument();
    expect(dialog.queryByText('dialog.deliveryModeNone')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'dialog.saveChanges' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('cron.update', { id: 'job', patch: expect.objectContaining({ name: 'Report' }) }));
    expect(rpc.mock.lastCall?.[1]).not.toHaveProperty('patch.delivery');
    expect(rpc.mock.lastCall?.[1]).not.toHaveProperty('patch.agentId');
    await api.update({ id: job.id, input: { name: 'Renamed', delivery: state.jobs[0].delivery } as never });
    expect(rpc).toHaveBeenLastCalledWith('cron.update', { id: job.id, patch: { name: 'Renamed' } });
  });

  it('warns for job and global failure alerts without disabling ordinary routing or rewriting accounts', async () => {
    const base = { name: 'Report', enabled: true, createdAtMs: 1, updatedAtMs: 2, schedule: { kind: 'every', everyMs: 60000 },
      payload: { kind: 'agentTurn' }, state: { lastRunAtMs: 1, lastError: url }, delivery: { mode: 'none' } };
    const jobs = [
      { ...base, id: 'alert', failureAlert: destination },
      { ...base, id: 'ordinary', state: {} },
      { ...base, id: 'disabled', failureAlert: false, state: {} },
      { ...base, id: 'announce', delivery: { mode: 'announce', channel: 'telegram', to: 'user' }, state: {} },
    ];
    const rpc = vi.fn(async () => ({ jobs }));
    const api = createCronApi({ gatewayManager: { rpc } as never });
    const t = ((key: string) => key) as TFunction<'cron'>;
    const first = await api.list();
    expect(first.map(job => runConfirmation(job, t))).toEqual(['card.runExternal', 'card.runLocal', 'card.runLocal', 'card.runNowConfirmMessage']);
    expect(JSON.stringify(first)).not.toContain(url);
    vi.mocked(readDurableOpenClawConfig).mockResolvedValueOnce({ cron: { failureAlert: destination } });
    const second = await api.list();
    expect(second.map(job => runConfirmation(job, t))).toEqual(['card.runExternal', 'card.runExternal', 'card.runLocal', 'card.runWithExtraRoute']);
    expect(second[3].delivery).toMatchObject({ mode: 'announce', channel: 'telegram', to: 'user' });
    vi.mocked(readDurableOpenClawConfig).mockResolvedValueOnce({ cron: { failureAlert: { enabled: true } } });
    const implicit = await api.list();
    expect(runConfirmation(implicit[1], t)).toBe('card.runExternal');
    expect(runConfirmation(implicit[2], t)).toBe('card.runLocal');
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});
