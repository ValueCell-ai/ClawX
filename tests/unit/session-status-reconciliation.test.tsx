import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStatusReconciliation } from '@/hooks/use-session-status-reconciliation';
import { useChatStore } from '@/stores/chat';
import { useGatewayStore } from '@/stores/gateway';
import { useSessionAttentionStore } from '@/stores/session-attention';

vi.mock('@/stores/chat', async () => {
  const { create } = await import('zustand');
  return { useChatStore: create(() => ({ sessions: [], loadSessions: vi.fn() })) };
});
vi.mock('@/stores/gateway', async () => {
  const { create } = await import('zustand');
  return { useGatewayStore: create(() => ({ status: { state: 'stopped' }, sessionCatalogAttempted: false })) };
});
vi.mock('@/stores/session-attention', async () => {
  const { create } = await import('zustand');
  return { useSessionAttentionStore: create(() => ({ bySessionKey: {} })) };
});

const key = 'agent:main:openclaw-weixin:direct:fixture';
const busy = { key, status: 'running', hasActiveRun: true };

describe('active session status reconciliation', () => {
  const loadSessions = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    loadSessions.mockReset().mockResolvedValue(undefined);
    useChatStore.setState({ sessions: [], loadSessions });
    useGatewayStore.setState({ status: { state: 'running', gatewayReady: true, port: 18789 }, sessionCatalogAttempted: true });
    useSessionAttentionStore.setState({ bySessionKey: {} });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('makes one shared request after ten seconds, then stops when the catalog becomes idle', async () => {
    renderHook(useSessionStatusReconciliation);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loadSessions).not.toHaveBeenCalled();

    useChatStore.setState({ sessions: [busy, { ...busy, key: 'agent:other:main' }] });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    // Ordinary notifications must not keep deferring the recovery timer.
    useChatStore.setState({ sessions: [{ ...busy, updatedAt: Date.now() }] });
    await act(() => vi.advanceTimersByTimeAsync(4_999));
    expect(loadSessions).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(loadSessions).toHaveBeenCalledExactlyOnceWith({ force: true });

    useChatStore.setState({ sessions: [{ ...busy, status: 'done', hasActiveRun: false }] });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(loadSessions).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not overlap slow requests and waits another interval after settlement', async () => {
    let finish!: () => void;
    loadSessions.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    useChatStore.setState({ sessions: [busy] });
    renderHook(useSessionStatusReconciliation);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    useChatStore.setState({ sessions: [{ ...busy, updatedAt: Date.now() }] });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(loadSessions).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    await act(() => vi.advanceTimersByTimeAsync(9_999));
    expect(loadSessions).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(loadSessions).toHaveBeenCalledTimes(2);
  });

  it('retries failures without clearing busy state and stops on unmount during a request', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    loadSessions.mockRejectedValueOnce(new Error('offline'));
    useChatStore.setState({ sessions: [busy] });
    const { unmount } = renderHook(useSessionStatusReconciliation);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(useChatStore.getState().sessions).toEqual([busy]);
    let finish!: () => void;
    loadSessions.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(loadSessions).toHaveBeenCalledTimes(2);
    unmount();
    await act(async () => { finish(); });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(loadSessions).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    warn.mockRestore();
  });

  it('waits for ready epoch hydration and cancels polling when readiness is lost', async () => {
    useChatStore.setState({ sessions: [busy] });
    useGatewayStore.setState({ sessionCatalogAttempted: false });
    renderHook(useSessionStatusReconciliation);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loadSessions).not.toHaveBeenCalled();
    useGatewayStore.setState({ sessionCatalogAttempted: true });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    useGatewayStore.setState({ status: { state: 'running', gatewayReady: false, port: 18789 } });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loadSessions).not.toHaveBeenCalled();
    useGatewayStore.setState({ status: { state: 'running', gatewayReady: true, port: 18789 } });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(loadSessions).toHaveBeenCalledTimes(1);
    useGatewayStore.setState({ status: { state: 'stopped', port: 18789 } });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loadSessions).toHaveBeenCalledTimes(1);
  });

  it('recovers unknown observed-busy rows but ignores orphan attention and run-scoped cron rows', async () => {
    useSessionAttentionStore.setState({ bySessionKey: {
      [key]: { observedBusy: true, unread: false },
      orphan: { observedBusy: true, unread: false },
    } });
    useChatStore.setState({ sessions: [{ key: 'agent:main:cron:job:run:run-id', status: 'running' }] });
    renderHook(useSessionStatusReconciliation);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loadSessions).not.toHaveBeenCalled();
    useChatStore.setState({ sessions: [{ key }] });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(loadSessions).toHaveBeenCalledTimes(1);
    useChatStore.setState({ sessions: [{ ...busy, status: 'done' }] });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loadSessions).toHaveBeenCalledTimes(1);
  });
});
