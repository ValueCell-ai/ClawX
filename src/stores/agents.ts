import { create } from 'zustand';
import { hostApi } from '@/lib/host-api';
import { useChatStore } from '@/stores/chat';
import { useComposerDraftStore } from '@/stores/composer-drafts';
import { isDefaultWorkspacePath } from '@/lib/workspace-context';
import { useSettingsStore } from '@/stores/settings';
import type { AgentMutationResult } from '@shared/host-api/contract';
import type { AgentSummary, AgentsSnapshot } from '@/types/agent';

interface AgentsState {
  agents: AgentSummary[];
  defaultAgentId: string | null;
  defaultModelRef: string | null;
  configuredChannelTypes: string[];
  channelOwners: Record<string, string>;
  channelAccountOwners: Record<string, string>;
  loading: boolean;
  error: string | null;
  fetchAgents: () => Promise<void>;
  createAgent: (name: string, options?: { inheritWorkspace?: boolean; instructions?: string; modelRef?: string }) => Promise<boolean>;
  updateAgent: (agentId: string, name: string) => Promise<void>;
  updateAgentModel: (agentId: string, modelRef: string | null) => Promise<boolean>;
  deleteAgent: (agentId: string) => Promise<boolean>;
  clearError: () => void;
}

function applySnapshot(snapshot: AgentsSnapshot | undefined) {
  return snapshot ? {
    agents: snapshot.agents ?? [],
    defaultAgentId: snapshot.selectionRequired ? null : snapshot.defaultAgentId ?? 'main',
    defaultModelRef: snapshot.defaultModelRef ?? null,
    configuredChannelTypes: snapshot.configuredChannelTypes ?? [],
    channelOwners: snapshot.channelOwners ?? {},
    channelAccountOwners: snapshot.channelAccountOwners ?? {},
  } : {};
}

function reconcileChatAgentSnapshot(snapshot: AgentsSnapshot | undefined): void {
  if (!snapshot) return;
  const agents = snapshot.agents ?? [];
  const chat = useChatStore.getState();
  chat.reconcileAgentSessionTombstones(agents.map(agent => agent.id));

  // The initial local draft precedes discovery. An explicit OpenClaw roster
  // need not include "main". Never retarget history or a submitted prompt.
  if (snapshot.selectionRequired || chat.currentAgentId !== 'main' || !agents.length || agents.some(agent => agent.id === 'main')) return;
  const key = chat.currentSessionKey;
  const drafts = useComposerDraftStore.getState();
  const session = chat.sessions.find(row => row.key === key);
  if (!session?.createdLocally || session.agentSelected || drafts.submissions[key]?.length || drafts.failedPrompts[key]?.length) return;
  const agent = agents.find(candidate => candidate.id === snapshot.defaultAgentId);
  if (!agent || agent.id === chat.currentAgentId) return;
  const settings = useSettingsStore.getState();
  if (agent.workspace && isDefaultWorkspacePath(settings.chatWorkspacePath)) {
    settings.setChatWorkspacePath(agent.workspace);
  }
  chat.newSession({ agentId: agent.id, preserveDraft: true });
}

// A list response is publishable only if no newer list started and no Agent mutation
// was confirmed while that request was in flight.
let authoritativeMutationGeneration = 0;
let latestListRequestId = 0;

function commitMutationSnapshot(
  set: (state: Partial<AgentsState>) => void,
  snapshot: AgentMutationResult,
): void {
  authoritativeMutationGeneration += 1;
  if ('refreshRequired' in snapshot) {
    void useAgentsStore.getState().fetchAgents();
    return;
  }
  set({
    ...applySnapshot(snapshot),
    loading: false,
    error: null,
  });
  reconcileChatAgentSnapshot(snapshot);
}

export const useAgentsStore = create<AgentsState>((set) => ({
  agents: [],
  defaultAgentId: 'main',
  defaultModelRef: null,
  configuredChannelTypes: [],
  channelOwners: {},
  channelAccountOwners: {},
  loading: false,
  error: null,

  fetchAgents: async () => {
    const requestId = ++latestListRequestId;
    const mutationGeneration = authoritativeMutationGeneration;
    set({ loading: true, error: null });
    try {
      const snapshot = await hostApi.agents.list();
      if (
        requestId !== latestListRequestId
        || mutationGeneration !== authoritativeMutationGeneration
      ) return;
      // A valid existing selection stays selected. If main is absent only the
      // declared default may take over an unsent draft, never the first row.
      if (!snapshot?.agents?.some(agent => agent.id === 'main' || (agent.id && agent.id === snapshot.defaultAgentId))) {
        throw new Error('OpenClaw did not return a usable assistant roster');
      }
      reconcileChatAgentSnapshot(snapshot);
      set({
        ...applySnapshot(snapshot),
        loading: false,
      });
    } catch (error) {
      if (
        requestId !== latestListRequestId
        || mutationGeneration !== authoritativeMutationGeneration
      ) return;
      set({ loading: false, error: String(error) });
    }
  },

  createAgent: async (name: string, options?: { inheritWorkspace?: boolean; instructions?: string; modelRef?: string }) => {
    set({ error: null });
    try {
      const snapshot = await hostApi.agents.create({
        name,
        inheritWorkspace: options?.inheritWorkspace,
        ...(options?.instructions ? { instructions: options.instructions } : {}),
        ...(options?.modelRef ? { modelRef: options.modelRef } : {}),
      });
      commitMutationSnapshot(set, snapshot);
      return !!snapshot.initializationIncomplete;
    } catch (error) {
      set({ error: String(error) });
      throw error;
    }
  },

  updateAgent: async (agentId: string, name: string) => {
    set({ error: null });
    try {
      const snapshot = await hostApi.agents.update(agentId, { name });
      commitMutationSnapshot(set, snapshot);
    } catch (error) {
      set({ error: String(error) });
      throw error;
    }
  },

  updateAgentModel: async (agentId: string, modelRef: string | null) => {
    set({ error: null });
    try {
      const snapshot = await hostApi.agents.updateModel(agentId, modelRef);
      commitMutationSnapshot(set, snapshot);
      return !!snapshot.publicationIncomplete;
    } catch (error) {
      set({ error: String(error) });
      throw error;
    }
  },

  deleteAgent: async (agentId: string) => {
    set({ error: null });
    try {
      const snapshot = await hostApi.agents.delete(agentId);
      commitMutationSnapshot(set, snapshot);
      useChatStore.getState().removeAgentSessions(agentId);
      return !!snapshot.cleanupPending;
    } catch (error) {
      set({ error: String(error) });
      throw error;
    }
  },

  clearError: () => set({ error: null }),
}));
