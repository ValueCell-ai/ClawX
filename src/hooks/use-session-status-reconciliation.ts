import { useEffect } from 'react';
import { useChatStore } from '@/stores/chat';
import { useGatewayStore } from '@/stores/gateway';
import { useSessionAttentionStore } from '@/stores/session-attention';
import { parseCronSessionKey } from '@/stores/chat/cron-session-utils';
import { projectSessionRunState } from '@/stores/chat/session-status';

const RECONCILE_INTERVAL_MS = 10_000;

/** Event-first catalog recovery for runs whose terminal notification was missed or stale. */
export function useSessionStatusReconciliation() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let disposed = false;

    function needsReconciliation() {
      const { status, sessionCatalogAttempted } = useGatewayStore.getState();
      if (status.state !== 'running' || status.gatewayReady === false || !sessionCatalogAttempted) return false;
      const attention = useSessionAttentionStore.getState().bySessionKey;
      return useChatStore.getState().sessions.some(session => {
        if (parseCronSessionKey(session.key)?.runSessionId) return false;
        const runState = projectSessionRunState(session);
        return runState === 'busy' || (runState === 'unknown' && attention[session.key]?.observedBusy === true);
      });
    }

    function schedule() {
      if (disposed) return;
      if (!needsReconciliation()) {
        clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined && !inFlight) {
        timer = setTimeout(() => { void reconcile(); }, RECONCILE_INTERVAL_MS);
      }
    }

    async function reconcile() {
      timer = undefined;
      if (disposed || !needsReconciliation()) return;
      inFlight = true;
      try {
        // Reuse list/event buffering, epoch fencing and attention reconciliation.
        // The store also coalesces this with other catalog requests.
        await useChatStore.getState().loadSessions({ force: true });
      } catch (error) {
        console.warn('Failed to reconcile active session status:', error);
      } finally {
        inFlight = false;
        schedule();
      }
    }

    const unsubscribeChat = useChatStore.subscribe(schedule);
    const unsubscribeAttention = useSessionAttentionStore.subscribe(schedule);
    const unsubscribeGateway = useGatewayStore.subscribe(schedule);
    schedule();
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribeChat();
      unsubscribeAttention();
      unsubscribeGateway();
    };
  }, []);
}
