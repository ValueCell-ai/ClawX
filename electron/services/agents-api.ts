import type { GatewayManager } from '../gateway/manager';
import type { CompleteHostServiceRegistry } from '../main/ipc/host-contract';
import {
  saveAgentInstructions,
  createAgent,
  deleteAgentConfig,
  listAgentsSnapshot,
  updateAgentModel,
  updateAgentName,
} from '../utils/agent-config';
import { isRecord } from './payload-utils';
import { syncAgentModelOverrideToRuntime, syncAllProviderAuthToRuntime } from './providers/provider-runtime-sync';

type AgentsApiContext = {
  gatewayManager: GatewayManager;
};

function requireString(payload: unknown, key: string): string {
  if (!isRecord(payload) || typeof payload[key] !== 'string' || !payload[key].trim()) {
    throw new Error(`${key} is required`);
  }
  return payload[key].trim();
}

export function createAgentsApi(ctx: AgentsApiContext): CompleteHostServiceRegistry['agents'] {
  return {
    list: async () => ({ success: true, ...(await listAgentsSnapshot()) }),
    create: async (payload) => {
      const name = requireString(payload, 'name');
      const inheritWorkspace = isRecord(payload) ? payload.inheritWorkspace === true : undefined;
      const instructions = isRecord(payload) ? payload.instructions : undefined;
      const modelRef = isRecord(payload) ? payload.modelRef : undefined;
      if (instructions !== undefined && (typeof instructions !== 'string' || instructions.length > 4000)) {
        throw new Error('instructions must be text of at most 4000 characters');
      }
      if (modelRef !== undefined && (typeof modelRef !== 'string' || !modelRef.trim())) {
        throw new Error('modelRef must be a non-empty provider/model reference');
      }
      const snapshot = await createAgent(name, { inheritWorkspace, instructions, ...(modelRef !== undefined ? { modelRef } : {}) });
      // Provider publication is separate from the committed native creation.
      try {
        await syncAllProviderAuthToRuntime();
      } catch (error) {
        console.warn('[agents] Provider publication after creation failed', error);
        return { success: true, ...snapshot, initializationIncomplete: true };
      }
      return { success: true, ...snapshot };
    },
    saveInstructions: async (payload) => {
      const agentId = requireString(payload, 'id');
      if (typeof payload.previous !== 'string' || typeof payload.content !== 'string') {
        throw new Error('Expected assistant instructions and previous content');
      }
      return saveAgentInstructions(agentId, payload.previous, payload.content);
    },
    update: async (payload) => {
      const agentId = requireString(payload, 'id');
      const name = requireString(payload, 'name');
      const snapshot = await updateAgentName(agentId, name);
      return { success: true, ...snapshot };
    },
    updateModel: async (payload) => {
      const agentId = requireString(payload, 'id');
      if (!isRecord(payload) || (payload.modelRef !== null && typeof payload.modelRef !== 'string')) {
        throw new Error('modelRef must be a provider/model reference or null');
      }
      const modelRef = payload.modelRef;
      const status = ctx.gatewayManager.getStatus();
      // Config hot reload can supersede OpenClaw's background model publication
      // and leave admission permanently failed. Guard before any config/auth
      // writes, including during reconnect.
      if (status.state !== 'running' || status.gatewayReady === false) {
        throw new Error(status.error || 'Gateway is still preparing agents. Please wait before switching models.');
      }
      const snapshot = await updateAgentModel(agentId, modelRef);
      try {
        await syncAllProviderAuthToRuntime();
        await syncAgentModelOverrideToRuntime(agentId);
      } catch (error) {
        // A publication failure cannot undo the already saved native override.
        console.warn('[agents] Model saved but provider publication failed', error);
        return { success: true, ...snapshot, publicationIncomplete: true };
      }
      return { success: true, ...snapshot };
    },
    delete: async (payload) => {
      const agentId = requireString(payload, 'id');
      return { success: true, ...await deleteAgentConfig(agentId) };
    },
  };
}
