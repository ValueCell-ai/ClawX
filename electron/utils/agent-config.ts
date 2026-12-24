import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type AgentGateway, mutateOpenClawConfig, readOpenClawConfigSnapshot, withAgentGateway } from '../gateway/config-delivery';
import { listConfiguredChannelsFromConfig, readOpenClawConfig } from './channel-config';
import { getResourcesDir, resolveOpenClawStateDir } from './paths';
import { mergeClawXSection, stripFirstRunSection } from './openclaw-workspace';
import type { OpenClawConfig } from './channel-config';
import * as logger from './logger';
import { toUiChannelType } from './channel-alias';
import { resolveModelContextWindow } from './openclaw-compaction';
import { resolveOpenClawAgentWorkspaceDir, resolveLegacyOpenClawAgentWorkspaceDir, resolveOpenClawLegacyDataOwnerAgentId } from './openclaw-agent-roster';
import { materializeLegacyAgentRoles } from './openclaw-legacy-agent-roles';

const MAIN_AGENT_ID = 'main';
const MAIN_AGENT_NAME = 'Main Agent';
const DEFAULT_ACCOUNT_ID = 'default';
interface AgentModelConfig {
  primary?: string;
  [key: string]: unknown;
}

interface AgentDefaultsConfig {
  workspace?: string;
  model?: string | AgentModelConfig;
  [key: string]: unknown;
}

interface AgentListEntry extends Record<string, unknown> {
  id: string;
  name?: string;
  default?: boolean;
  workspace?: string;
  agentDir?: string;
  model?: string | AgentModelConfig;
}

/**
 * OpenClaw 2026.10 stores the roster as keyed `agents.entries` and rejects the
 * legacy `agents.list` array and per-entry `default` markers. Multi-agent
 * rosters name their ambient owner through `agents.defaults.systemAgent`.
 */
interface AgentsConfig extends Record<string, unknown> {
  defaults?: AgentDefaultsConfig;
  entries?: Record<string, Record<string, unknown>>;
  list?: AgentListEntry[];
  ownership?: string;
}

interface BindingMatch extends Record<string, unknown> {
  channel?: string;
  accountId?: string;
}

interface BindingConfig extends Record<string, unknown> {
  agentId?: string;
  match?: BindingMatch;
}

interface ChannelBindingConfig extends BindingConfig {
  agentId: string;
  match: BindingMatch & { channel: string };
}

interface ChannelSectionConfig extends Record<string, unknown> {
  accounts?: Record<string, Record<string, unknown>>;
  defaultAccount?: string;
  enabled?: boolean;
}

interface AgentConfigDocument extends Record<string, unknown> {
  agents?: AgentsConfig;
  bindings?: BindingConfig[];
  channels?: Record<string, ChannelSectionConfig>;
  session?: {
    mainKey?: string;
    [key: string]: unknown;
  };
  talk?: Record<string, unknown>;
}

export interface AgentSummary {
  id: string;
  name: string;
  isDefault: boolean;
  modelDisplay: string;
  modelRef: string | null;
  overrideModelRef: string | null;
  contextWindow?: number;
  inheritedModel: boolean;
  workspace: string;
  agentDir: string;
  mainSessionKey: string;
  channelTypes: string[];
}

export interface AgentsSnapshot {
  agents: AgentSummary[];
  defaultAgentId: string;
  selectionRequired: boolean;
  defaultModelRef: string | null;
  configuredChannelTypes: string[];
  channelOwners: Record<string, string>;
  channelAccountOwners: Record<string, string>;
}

function resolveModelRef(model: unknown): string | null {
  if (typeof model === 'string' && model.trim()) {
    return model.trim();
  }

  if (model && typeof model === 'object') {
    const primary = (model as AgentModelConfig).primary;
    if (typeof primary === 'string' && primary.trim()) {
      return primary.trim();
    }
  }

  return null;
}

function formatModelLabel(model: unknown): string | null {
  const modelRef = resolveModelRef(model);
  if (modelRef) {
    const trimmed = modelRef;
    const parts = trimmed.split('/');
    return parts[parts.length - 1] || trimmed;
  }

  return null;
}

function resolveWorkspace(agents: AgentsConfig | undefined, agentId: string): string {
  return Array.isArray(agents?.list) && !isPlainObject(agents?.entries)
    ? resolveLegacyOpenClawAgentWorkspaceDir(agents, agentId)
    : resolveOpenClawAgentWorkspaceDir(agents, agentId);
}

function getDefaultAgentDirPath(agentId: string): string {
  return `~/.openclaw/agents/${agentId}/agent`;
}

function createImplicitMainEntry(config: AgentConfigDocument): AgentListEntry {
  return {
    id: MAIN_AGENT_ID,
    name: MAIN_AGENT_NAME,
    default: true,
    workspace: resolveWorkspace(config.agents, MAIN_AGENT_ID),
    agentDir: getDefaultAgentDirPath(MAIN_AGENT_ID),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readOwnerAgentId(value: unknown): string | undefined {
  if (!isPlainObject(value) || typeof value.agentId !== 'string') return undefined;
  return value.agentId.trim() || undefined;
}

function readRosterEntries(agentsConfig: AgentsConfig): AgentListEntry[] {
  if (isPlainObject(agentsConfig.entries)) {
    return Object.entries(agentsConfig.entries)
      .filter(([id, entry]) => id.trim().length > 0 && isPlainObject(entry))
      .map(([id, entry]) => ({ ...entry, id }));
  }
  if (Array.isArray(agentsConfig.list)) {
    return agentsConfig.list
      .filter((entry): entry is AgentListEntry => (
        Boolean(entry) && typeof entry === 'object' && typeof entry.id === 'string' && entry.id.trim().length > 0
      ))
      .map((entry) => ({ ...entry }));
  }
  return [];
}

function findRosterEntryId(entries: AgentListEntry[], agentId: string | undefined): string | undefined {
  if (!agentId) return undefined;
  const normalized = normalizeAgentIdForBinding(agentId);
  return entries.find((entry) => normalizeAgentIdForBinding(entry.id) === normalized)?.id;
}

function normalizeAgentsConfig(config: AgentConfigDocument): {
  agentsConfig: AgentsConfig;
  entries: AgentListEntry[];
  defaultAgentId: string;
  selectionRequired: boolean;
} {
  const agentsConfig = (config.agents && typeof config.agents === 'object'
    ? { ...(config.agents as AgentsConfig) }
    : {}) as AgentsConfig;
  const rawEntries = readRosterEntries(agentsConfig);

  if (rawEntries.length === 0) {
    const main = createImplicitMainEntry(config);
    return {
      agentsConfig,
      entries: [main],
      defaultAgentId: MAIN_AGENT_ID,
      selectionRequired: false,
    };
  }

  // Match agents.list on the same config revision, including offline snapshots.
  // Preserve the compatibility ID used for legacy data and migration separately.
  const systemAgent = findRosterEntryId(rawEntries, readOwnerAgentId(agentsConfig.defaults?.systemAgent));
  const marked = rawEntries.filter(entry => entry.default === true);
  const hasOwner = agentsConfig.ownership === 'explicit' ? !!systemAgent : marked.length === 1;
  return {
    agentsConfig,
    entries: rawEntries,
    defaultAgentId: systemAgent ?? marked[0]?.id ?? rawEntries[0].id,
    selectionRequired: rawEntries.length > 1 && !hasOwner,
  };
}

function withoutDanglingOwner(
  value: unknown,
  entries: AgentListEntry[],
): Record<string, unknown> | undefined {
  if (!isPlainObject(value)) return undefined;
  const owner = readOwnerAgentId(value);
  if (!owner || findRosterEntryId(entries, owner)) return value;
  const { agentId: _agentId, ...rest } = value;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

/**
 * Startup compatibility migration only. Write the roster in OpenClaw 2026.10's keyed shape. Rosters with more than
 * one agent are stamped for explicit ownership with `defaultAgentId` as the
 * system agent, mirroring `openclaw agents add`; owner references to agents
 * that no longer exist are cleared.
 */
function writeAgentRoster(
  config: AgentConfigDocument,
  agentsConfig: AgentsConfig,
  entries: AgentListEntry[],
  defaultAgentId: string,
): void {
  const {
    list: _legacyList,
    ownership: _ownership,
    entries: _entries,
    defaults: existingDefaults,
    ...rest
  } = agentsConfig;
  const defaults: AgentDefaultsConfig = { ...(existingDefaults ?? {}) };
  for (const key of ['systemAgent', 'heartbeat'] as const) {
    if (defaults[key] === undefined) continue;
    const next = withoutDanglingOwner(defaults[key], entries);
    if (next === undefined) delete defaults[key];
    else defaults[key] = next;
  }
  if (entries.length > 1 && !readOwnerAgentId(defaults.systemAgent)) {
    defaults.systemAgent = {
      ...(isPlainObject(defaults.systemAgent) ? defaults.systemAgent : {}),
      agentId: findRosterEntryId(entries, defaultAgentId) ?? entries[0].id,
    };
  }
  if (config.talk !== undefined) {
    const talk = withoutDanglingOwner(config.talk, entries);
    if (talk === undefined) delete config.talk;
    else config.talk = talk;
  }

  config.agents = {
    ...rest,
    ...(existingDefaults !== undefined || Object.keys(defaults).length > 0 ? { defaults } : {}),
    ...(entries.length > 1 ? { ownership: 'explicit' } : {}),
    entries: Object.fromEntries(entries.map((entry) => {
      const { id, default: _marker, ...entryConfig } = entry;
      return [id, entryConfig];
    })),
  };

  // Changing roster ownership changes implicit workspace resolution. Pin only
  // existing agents whose effective path would move, while the source roster
  // still contains the legacy default marker / original ownership semantics.
  const sourceIds = new Set(readRosterEntries(agentsConfig).map((entry) => entry.id));
  for (const entry of entries) {
    if (!sourceIds.has(entry.id)) continue;
    if (entry.workspace !== undefined && (typeof entry.workspace !== 'string' || entry.workspace.trim())) continue;
    const before = resolveWorkspace(agentsConfig, entry.id);
    const after = resolveOpenClawAgentWorkspaceDir(config.agents, entry.id);
    if (before !== after) config.agents.entries![entry.id].workspace = before;
  }

  const legacyDefault = !isPlainObject(agentsConfig.entries) && agentsConfig.ownership !== 'explicit'
    ? agentsConfig.list?.find((entry) => entry.default === true)
    : undefined;
  if (legacyDefault && findRosterEntryId(entries, legacyDefault.id) && (agentsConfig.list?.length ?? 0) > 1) {
    materializeLegacyAgentRoles(config, legacyDefault.id);
  }

  // A sole named agent can also be the inherited credential owner. Preserve
  // that source when adding a second agent switches the roster to explicit.
  const sourceAuthOwner = readOwnerAgentId(agentsConfig.defaults?.authInheritance)
    ?? resolveOpenClawLegacyDataOwnerAgentId(agentsConfig) ?? MAIN_AGENT_ID;
  const targetAuthOwner = readOwnerAgentId(config.agents.defaults?.authInheritance)
    ?? resolveOpenClawLegacyDataOwnerAgentId(config.agents) ?? MAIN_AGENT_ID;
  const sourceAuthOwnerWasRemoved = findRosterEntryId(readRosterEntries(agentsConfig), sourceAuthOwner)
    && !findRosterEntryId(entries, sourceAuthOwner);
  if (sourceAuthOwner !== targetAuthOwner && !sourceAuthOwnerWasRemoved) {
    config.agents.defaults ??= {};
    config.agents.defaults.authInheritance = {
      ...(isPlainObject(config.agents.defaults.authInheritance) ? config.agents.defaults.authInheritance : {}),
      agentId: sourceAuthOwner,
    };
  }
}

/**
 * Migrate the legacy OpenClaw 2026.7 agent roster before Gateway launch.
 *
 * OpenClaw 2026.10 rejects `agents.list`, while older ClawX/OpenClaw
 * installations may still have it on disk. Reuse the same roster normalizer
 * as the agent CRUD paths so names, workspaces, agent directories, model
 * overrides, and the default owner are preserved. Invalid legacy entries are
 * left untouched for OpenClaw Doctor rather than being silently discarded.
 */
export function migrateLegacyAgentRosterInConfig(config: Record<string, unknown>): boolean {
  const agentConfig = config as AgentConfigDocument;
  const agents = agentConfig.agents;
  if (!isPlainObject(agents) || !Array.isArray(agents.list)) return false;
  if (Object.hasOwn(agents, 'entries')) return false;
  if (agents.ownership === 'explicit') return false;

  const legacyList = agents.list;
  const validEntries = legacyList.filter((entry): entry is AgentListEntry => (
    isPlainObject(entry)
      && typeof entry.id === 'string'
      && entry.id.trim().length > 0
  ));

  // Do not turn a malformed, empty, or ambiguous roster into a synthetic one.
  // Doctor can report and repair those cases with the full OpenClaw context.
  if (validEntries.length === 0 || validEntries.length !== legacyList.length) return false;
  if (validEntries.some((entry) => !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(entry.id))) return false;
  if (validEntries.some((entry) => entry.default !== undefined && typeof entry.default !== 'boolean')) return false;
  if (new Set(validEntries.map((entry) => normalizeAgentIdForBinding(entry.id))).size !== validEntries.length) return false;
  if (validEntries.filter((entry) => entry.default).length > 1) return false;

  const { agentsConfig, entries, defaultAgentId } = normalizeAgentsConfig(agentConfig);
  writeAgentRoster(agentConfig, agentsConfig, entries, defaultAgentId);
  return true;
}

function isChannelBinding(binding: unknown): binding is ChannelBindingConfig {
  if (!binding || typeof binding !== 'object') return false;
  const candidate = binding as BindingConfig;
  if (typeof candidate.agentId !== 'string' || !candidate.agentId) return false;
  if (!candidate.match || typeof candidate.match !== 'object' || Array.isArray(candidate.match)) return false;
  if (typeof candidate.match.channel !== 'string' || !candidate.match.channel) return false;
  const keys = Object.keys(candidate.match);
  // Accept bindings with just {channel} or {channel, accountId}
  if (keys.length === 1 && keys[0] === 'channel') return true;
  if (keys.length === 2 && keys.includes('channel') && keys.includes('accountId')) return true;
  return false;
}

/** Normalize agent ID for consistent comparison (bindings vs entries). */
function normalizeAgentIdForBinding(id: string): string {
  return (id ?? '').trim().toLowerCase() || '';
}

function normalizeMainKey(value: unknown): string {
  if (typeof value !== 'string') return 'main';
  const trimmed = value.trim().toLowerCase();
  return trimmed || 'main';
}

function buildAgentMainSessionKey(config: AgentConfigDocument, agentId: string): string {
  return `agent:${normalizeAgentIdForBinding(agentId) || MAIN_AGENT_ID}:${normalizeMainKey(config.session?.mainKey)}`;
}

/**
 * Returns a map of channelType -> agentId from bindings.
 * Account-scoped bindings are preferred; channel-wide bindings serve as fallback.
 * Multiple agents can own the same channel type (different accounts).
 */
function getChannelBindingMap(bindings: unknown): {
  channelToAgent: Map<string, string>;
  accountToAgent: Map<string, string>;
} {
  const channelToAgent = new Map<string, string>();
  const accountToAgent = new Map<string, string>();
  if (!Array.isArray(bindings)) return { channelToAgent, accountToAgent };

  for (const binding of bindings) {
    if (!isChannelBinding(binding)) continue;
    const agentId = normalizeAgentIdForBinding(binding.agentId!);
    const channel = binding.match?.channel;
    if (!agentId || !channel) continue;

    const accountId = binding.match?.accountId;
    if (accountId) {
      accountToAgent.set(`${channel}:${accountId}`, agentId);
    } else {
      channelToAgent.set(channel, agentId);
    }
  }

  return { channelToAgent, accountToAgent };
}

function upsertBindingsForChannel(
  bindings: unknown,
  channelType: string,
  agentId: string | null,
  accountId?: string,
): BindingConfig[] | undefined {
  const normalizedAccountId = accountId?.trim() || '';
  const nextBindings = Array.isArray(bindings)
    ? [...bindings as BindingConfig[]].filter((binding) => {
      if (!isChannelBinding(binding)) return true;
      if (binding.match?.channel !== channelType) return true;

      const bindingAccountId = typeof binding.match?.accountId === 'string'
        ? binding.match.accountId.trim()
        : '';

      // Account-scoped updates must only replace the exact account owner.
      // Otherwise rebinding one Feishu/Lark account can silently drop a
      // sibling account binding on the same agent, which looks like routing
      // or model config "drift" in multi-account setups.
      if (normalizedAccountId) {
        return bindingAccountId !== normalizedAccountId;
      }

      // No accountId: remove channel-wide binding (legacy)
      return Boolean(bindingAccountId);
    })
    : [];

  if (agentId) {
    const match: BindingMatch = { channel: channelType };
    if (normalizedAccountId) {
      match.accountId = normalizedAccountId;
    }
    nextBindings.push({ agentId, match });
  }

  return nextBindings.length > 0 ? nextBindings : undefined;
}

function listConfiguredAccountIdsForChannel(config: AgentConfigDocument, channelType: string): string[] {
  const channelSection = config.channels?.[channelType];
  if (!channelSection || channelSection.enabled === false) {
    return [];
  }

  const accounts = channelSection.accounts;
  if (!accounts || typeof accounts !== 'object' || Object.keys(accounts).length === 0) {
    return [DEFAULT_ACCOUNT_ID];
  }

  return Object.keys(accounts)
    .filter(Boolean)
    .sort((a, b) => {
      if (a === DEFAULT_ACCOUNT_ID) return -1;
      if (b === DEFAULT_ACCOUNT_ID) return 1;
      return a.localeCompare(b);
    });
}

async function buildSnapshotFromConfig(config: AgentConfigDocument, preloadedChannels?: string[]): Promise<AgentsSnapshot> {
  const { entries, defaultAgentId, selectionRequired } = normalizeAgentsConfig(config);
  const configuredChannels = preloadedChannels
    ?? await listConfiguredChannelsFromConfig(config as OpenClawConfig);
  const { channelToAgent, accountToAgent } = getChannelBindingMap(config.bindings);
  const defaultAgentIdNorm = normalizeAgentIdForBinding(defaultAgentId);
  const channelOwners: Record<string, string> = {};
  const channelAccountOwners: Record<string, string> = {};

  // Build per-agent channel lists from account-scoped bindings
  const agentChannelSets = new Map<string, Set<string>>();

  for (const channelType of configuredChannels) {
    const accountIds = listConfiguredAccountIdsForChannel(config, channelType);
    let primaryOwner: string | undefined;
    for (const accountId of accountIds) {
      const owner =
        accountToAgent.get(`${channelType}:${accountId}`)
        || (
          accountId === DEFAULT_ACCOUNT_ID
            ? channelToAgent.get(channelType)
            : undefined
        );

      if (!owner) {
        continue;
      }

      channelAccountOwners[`${channelType}:${accountId}`] = owner;
      primaryOwner ??= owner;
      const existing = agentChannelSets.get(owner) ?? new Set();
      existing.add(channelType);
      agentChannelSets.set(owner, existing);
    }

    if (!primaryOwner) {
      primaryOwner = channelToAgent.get(channelType) || defaultAgentIdNorm;
      const existing = agentChannelSets.get(primaryOwner) ?? new Set();
      existing.add(channelType);
      agentChannelSets.set(primaryOwner, existing);
    }

    channelOwners[channelType] = primaryOwner;
  }

  const defaultModelConfig = (config.agents as AgentsConfig | undefined)?.defaults?.model;
  const defaultModelLabel = formatModelLabel(defaultModelConfig);
  const defaultModelRef = resolveModelRef(defaultModelConfig);
  const agents: AgentSummary[] = entries.map((entry) => {
    const explicitModelRef = resolveModelRef(entry.model);
    const effectiveModelRef = explicitModelRef || defaultModelRef || null;
    const modelLabel = formatModelLabel(entry.model) || defaultModelLabel || 'Not configured';
    const inheritedModel = !explicitModelRef && Boolean(defaultModelLabel);
    const entryIdNorm = normalizeAgentIdForBinding(entry.id);
    const ownedChannels = agentChannelSets.get(entryIdNorm) ?? new Set<string>();
    return {
      id: entry.id,
      name: entry.name || (entry.id === MAIN_AGENT_ID ? MAIN_AGENT_NAME : entry.id),
      isDefault: !selectionRequired && entry.id === defaultAgentId,
      modelDisplay: modelLabel,
      modelRef: effectiveModelRef,
      overrideModelRef: explicitModelRef,
      contextWindow: resolveModelContextWindow(config, effectiveModelRef),
      inheritedModel,
      workspace: resolveWorkspace(config.agents, entry.id),
      agentDir: entry.agentDir || getDefaultAgentDirPath(entry.id),
      mainSessionKey: buildAgentMainSessionKey(config, entry.id),
      channelTypes: configuredChannels
        .filter((ct) => ownedChannels.has(ct))
        .map((channelType) => toUiChannelType(channelType)),
    };
  });

  return {
    agents,
    defaultAgentId,
    selectionRequired,
    defaultModelRef,
    configuredChannelTypes: configuredChannels.map((channelType) => toUiChannelType(channelType)),
    channelOwners,
    channelAccountOwners,
  };
}

export async function listAgentsSnapshot(): Promise<AgentsSnapshot> {
  return buildSnapshotFromConfig((await readOpenClawConfigSnapshot()).config as AgentConfigDocument);
}

export async function listAgentsSnapshotFromConfig(config: OpenClawConfig, configuredChannels?: string[]): Promise<AgentsSnapshot> {
  return buildSnapshotFromConfig(config as AgentConfigDocument, configuredChannels);
}

export async function listConfiguredAgentIds(): Promise<string[]> {
  const config = await readOpenClawConfig() as AgentConfigDocument;
  const { entries } = normalizeAgentsConfig(config);
  const ids = [...new Set(entries.map((entry) => entry.id.trim()).filter(Boolean))];
  return ids.length > 0 ? ids : [MAIN_AGENT_ID];
}

/**
 * Resolve agentId from channel and accountId using bindings.
 * Returns the agentId if found, or null if no binding exists.
 */
export async function resolveAgentIdFromChannel(channel: string, accountId?: string): Promise<string | null> {
  const config = await readOpenClawConfig() as AgentConfigDocument;
  const { channelToAgent, accountToAgent } = getChannelBindingMap(config.bindings);

  // First try account-specific binding
  if (accountId) {
    const agentId = accountToAgent.get(`${channel}:${accountId}`);
    if (agentId) return agentId;
  }

  // Fallback to channel-only binding
  const agentId = channelToAgent.get(channel);
  return agentId ?? null;
}

function isValidModelRef(modelRef: string): boolean {
  const firstSlash = modelRef.indexOf('/');
  return firstSlash > 0 && firstSlash < modelRef.length - 1;
}

function agentModelWithPrimary(
  primary: string,
  existing: AgentListEntry['model'],
  defaults: AgentDefaultsConfig['model'],
): AgentModelConfig {
  // Preserve explicit agent policies, including a strict model with no fallback.
  // Only copy global fallbacks when switching from an inherited primary.
  const model: AgentModelConfig = existing && typeof existing === 'object'
    ? { ...existing, primary }
    : { primary };
  if (!resolveModelRef(existing) && !Array.isArray(model.fallbacks) && defaults && typeof defaults === 'object' && Array.isArray(defaults.fallbacks)) {
    const inherited = defaults.fallbacks.filter((ref): ref is string => typeof ref === 'string' && ref.trim().length > 0);
    if (inherited.length > 0) model.fallbacks = inherited;
  }
  return model;
}

type AgentFile = 'AGENTS.md' | 'SOUL.md' | 'USER.md';
type AgentDocument = {
  workspace: string;
  file: { missing?: boolean; hash?: string; content?: string };
};

async function readDocument(gateway: AgentGateway, agentId: string, name: AgentFile) {
  const result = await gateway.rpc<AgentDocument>('agents.files.get', { agentId, name });
  if (!result?.file || (!result.file.missing && typeof result.file.content !== 'string')) {
    throw new Error('Incomplete assistant file response');
  }
  return result;
}

async function writeDocument(
  gateway: AgentGateway, agentId: string, name: AgentFile, content: string, document: AgentDocument,
) {
  if (!document.file.missing && !document.file.hash) throw new Error('Missing assistant file revision');
  const result = await gateway.rpc<{ ok: boolean }>('agents.files.set', {
    agentId, name, content,
    ...(document.file.missing ? { expectedMissing: true } : { expectedHash: document.file.hash }),
  });
  if (!result?.ok) throw new Error('Assistant file change was not confirmed');
}

export function saveAgentInstructions(agentId: string, previous: string, content: string) {
  return withAgentGateway(async gateway => {
    const current = await readDocument(gateway, agentId, 'SOUL.md');
    if (current.file.missing || current.file.content !== previous) {
      return { conflict: true, content: current.file.content ?? '' };
    }
    await writeDocument(gateway, agentId, 'SOUL.md', content, current);
    return { conflict: false };
  });
}

function requireAgent(config: AgentConfigDocument, id: string) {
  const roster = normalizeAgentsConfig(config);
  const entry = roster.entries.find(agent => agent.id === id);
  if (!entry) throw new Error('Agent not found: ' + id);
  return { ...roster, entry };
}

async function updateNativeAgent(gateway: AgentGateway, agentId: string, changes: { name: string } | { model: string | null }) {
  const result = await gateway.rpc<{ ok: boolean; agentId: string }>('agents.update', { agentId, ...changes });
  if (!result?.ok || result.agentId !== agentId) throw new Error('Agent update was not confirmed');
}

// OpenClaw's agents.update accepts a scalar model and replaces the whole override.
// A versioned merge patch preserves structured overrides, including fallbacks: [].
async function patchExistingModel(
  gateway: AgentGateway, snapshot: Awaited<ReturnType<AgentGateway['snapshot']>>,
  agentId: string, model: AgentModelConfig,
) {
  const { agents } = snapshot.config as AgentConfigDocument;
  if (!snapshot.hash || !agents?.entries || !Object.hasOwn(agents.entries, agentId)) {
    throw new Error('Cannot safely update the assistant model without a versioned entry');
  }
  const result = await gateway.rpc<{ ok: boolean }>('config.patch', {
    baseHash: snapshot.hash,
    raw: JSON.stringify({ agents: { entries: { [agentId]: { model } } } }),
  });
  if (!result?.ok) throw new Error('Model update was not confirmed');
}

// A committed mutation must not become a retryable failure because the follow-up read failed.
async function afterCommit(gateway: AgentGateway): Promise<AgentsSnapshot | { refreshRequired: true }> {
  try {
    const { config } = await gateway.snapshot();
    return await buildSnapshotFromConfig(config as AgentConfigDocument);
  } catch (error) {
    logger.warn('Could not reload the assistant roster after a confirmed change', error);
    return { refreshRequired: true };
  }
}

async function nativeRosterIncludes(gateway: AgentGateway, id: string) {
  const result = await gateway.rpc<{ agents: { id: string }[] }>('agents.list', {});
  if (!result?.agents?.length || result.agents.some(agent => !agent.id)) {
    throw new Error('Incomplete assistant roster');
  }
  return result.agents.some(agent => agent.id === id);
}

export async function createAgent(
  name: string,
  options?: { inheritWorkspace?: boolean; instructions?: string; modelRef?: string },
) {
  const modelRef = options?.modelRef?.trim();
  const instructions = options?.instructions?.trim();
  if (!name.trim()) throw new Error('Agent name is required');
  if (instructions && instructions.length > 4000) throw new Error('Agent instructions exceed 4000 characters');
  if (options?.modelRef !== undefined && (!modelRef || !isValidModelRef(modelRef))) {
    throw new Error('modelRef must be in "provider/model" format');
  }
  return withAgentGateway(async gateway => {
    const { defaultAgentId, agentsConfig } = normalizeAgentsConfig((await gateway.snapshot()).config as AgentConfigDocument);
    const documents = new Map<AgentFile, string>();
    if (instructions) documents.set('SOUL.md', instructions + '\n');
    if (options?.inheritWorkspace) {
      for (const file of ['AGENTS.md', 'SOUL.md', 'USER.md'] as const) {
        if (documents.has(file)) continue;
        const source = await readDocument(gateway, defaultAgentId, file);
        if (!source.file.missing) documents.set(file, source.file.content!);
      }
    }

    // create derives an ID from the name. Never reuse a retired ID or workspace.
    // Set the independent, Unicode display name through the native rename operation.
    const agentId = 'agent-' + randomUUID();
    const workspace = join(resolveOpenClawStateDir(), 'workspace-' + agentId);
    let initializationIncomplete = false;
    try {
      const result = await gateway.rpc<{ ok: boolean; agentId: string; workspace: string }>('agents.create', {
        name: agentId, workspace, ...(modelRef ? { model: modelRef } : {}),
      }, 60_000);
      if (!result?.ok || result.agentId !== agentId || result.workspace !== workspace) {
        throw new Error('Unexpected created assistant identity');
      }
    } catch (error) {
      if (!await nativeRosterIncludes(gateway, agentId).catch(() => false)) throw error;
      return { ...await afterCommit(gateway), initializationIncomplete: true };
    }

    try {
      await updateNativeAgent(gateway, agentId, { name: name.trim() });
      // Apply the desktop context only to this new assistant. The general startup
      // helper scans every workspace and writes directly to disk.
      for (const file of new Set<AgentFile>([...documents.keys(), 'AGENTS.md'])) {
        const target = await readDocument(gateway, agentId, file);
        if (target.workspace !== workspace) throw new Error('Assistant workspace changed during creation');
        let content = documents.get(file) ?? target.file.content;
        if (content === undefined) continue;
        if (file === 'AGENTS.md') {
          const context = await readFile(join(getResourcesDir(), 'context', 'AGENTS.clawx.md'), 'utf8');
          content = mergeClawXSection(stripFirstRunSection(content), context);
        }
        if (content !== target.file.content) await writeDocument(gateway, agentId, file, content, target);
      }
      if (modelRef && isPlainObject(agentsConfig.defaults?.model) && Array.isArray(agentsConfig.defaults.model.fallbacks)) {
        const snapshot = await gateway.snapshot();
        const { entry, agentsConfig: current } = requireAgent(snapshot.config as AgentConfigDocument, agentId);
        if (entry.model !== modelRef) throw new Error('Assistant model changed during creation');
        const model = agentModelWithPrimary(modelRef, undefined, current.defaults?.model);
        if (model.fallbacks) await patchExistingModel(gateway, snapshot, agentId, model);
      }
    } catch (error) {
      // Native creation already committed. Do not roll back a live assistant.
      initializationIncomplete = true;
      logger.warn('Assistant created with incomplete initial settings', error);
    }
    return { ...await afterCommit(gateway), initializationIncomplete };
  });
}

export async function updateAgentName(agentId: string, name: string) {
  if (!name.trim()) throw new Error('Agent name is required');
  return withAgentGateway(async gateway => {
    await updateNativeAgent(gateway, agentId, { name: name.trim() });
    return afterCommit(gateway);
  });
}

export async function updateAgentModel(agentId: string, modelRef: string | null) {
  const primary = modelRef?.trim() || null;
  if (modelRef !== null && (!primary || !isValidModelRef(primary))) {
    throw new Error('modelRef must be in "provider/model" format');
  }
  return withAgentGateway(async gateway => {
    const snapshot = await gateway.snapshot();
    const { entry, agentsConfig } = requireAgent(snapshot.config as AgentConfigDocument, agentId);
    const next = primary && agentModelWithPrimary(primary, entry.model, agentsConfig.defaults?.model);
    if (next && Object.keys(next).some(key => key !== 'primary')) {
      await patchExistingModel(gateway, snapshot, agentId, next);
    } else {
      await updateNativeAgent(gateway, agentId, { model: primary });
    }
    return afterCommit(gateway);
  });
}

export async function deleteAgentConfig(agentId: string) {
  if (agentId.trim().toLowerCase() === MAIN_AGENT_ID) throw new Error('Cannot delete the main agent');
  return withAgentGateway(async gateway => {
    const { agentsConfig, entries } = requireAgent((await gateway.snapshot()).config as AgentConfigDocument, agentId);
    if (entries.length === 1) throw new Error('The only configured agent cannot be deleted');
    for (const role of ['authInheritance', 'sessionStore'] as const) {
      if (findRosterEntryId(entries, readOwnerAgentId(agentsConfig.defaults?.[role])) === agentId) {
        throw new Error('Agent owns agents.defaults.' + role + '. Reassign that owner before deleting it');
      }
    }
    try {
      const result = await gateway.rpc<{ ok: boolean; agentId: string; failed?: unknown[] }>(
        'agents.delete', { agentId, deleteFiles: false }, 60_000,
      );
      if (!result?.ok || result.agentId !== agentId || result.failed?.length) {
        throw new Error('Agent removal was not confirmed');
      }
    } catch (error) {
      // OpenClaw may report a cleanup failure after committing removal. Its
      // recovery journal owns that work. Never replay deletion or remove files.
      if (await nativeRosterIncludes(gateway, agentId).catch(() => true)) throw error;
      return { ...await afterCommit(gateway), cleanupPending: true };
    }
    return { ...await afterCommit(gateway), cleanupPending: false };
  });
}

export async function assignChannelAccountToAgent(
  agentId: string,
  channelType: string,
  accountId: string,
  options?: { migrateLegacy?: boolean },
): Promise<AgentsSnapshot> {
  const trimmedAccountId = accountId.trim();
  if (!trimmedAccountId) {
    throw new Error('accountId is required');
  }
  let snapshot: AgentsSnapshot | undefined;
  await mutateOpenClawConfig(async (configSnapshot) => {
    const config = configSnapshot as AgentConfigDocument;
    const { entries } = normalizeAgentsConfig(config);
    if (!entries.some((entry) => entry.id === agentId)) {
      throw new Error(`Agent "${agentId}" not found`);
    }
    if (options?.migrateLegacy) {
      const validAgentIds = new Set(entries.map((entry) => normalizeAgentIdForBinding(entry.id)));
      migrateLegacyChannelBindingInConfig(config, channelType, validAgentIds);
    }
    config.bindings = upsertBindingsForChannel(config.bindings, channelType, agentId, trimmedAccountId);
    snapshot = await buildSnapshotFromConfig(config);
  });
  logger.info('Assigned channel account to agent', { agentId, channelType, accountId: trimmedAccountId });
  return snapshot!;
}

export async function clearChannelBinding(channelType: string, accountId?: string): Promise<AgentsSnapshot> {
  let snapshot: AgentsSnapshot | undefined;
  await mutateOpenClawConfig(async (configSnapshot) => {
    const config = configSnapshot as AgentConfigDocument;
    config.bindings = upsertBindingsForChannel(config.bindings, channelType, null, accountId);
    snapshot = await buildSnapshotFromConfig(config);
  });
  logger.info('Cleared channel binding', { channelType, accountId });
  return snapshot!;
}

export async function clearAllBindingsForChannel(channelType: string): Promise<void> {
  await mutateOpenClawConfig((configSnapshot) => {
    const config = configSnapshot as AgentConfigDocument;
    if (!Array.isArray(config.bindings)) return;

    const nextBindings = config.bindings.filter((binding) => {
      if (!isChannelBinding(binding)) return true;
      return binding.match?.channel !== channelType;
    });

    config.bindings = nextBindings.length > 0 ? nextBindings : undefined;
  });
  logger.info('Cleared all bindings for channel', { channelType });
}

function migrateLegacyChannelBindingInConfig(
  config: AgentConfigDocument,
  channelType: string,
  validAgentIds: Set<string>,
): void {
  const { channelToAgent, accountToAgent } = getChannelBindingMap(config.bindings);
  const legacyOwner = channelToAgent.get(channelType);
  if (!legacyOwner) return;

  const explicitDefaultOwner = accountToAgent.get(`${channelType}:${DEFAULT_ACCOUNT_ID}`);
  const defaultOwner = explicitDefaultOwner && validAgentIds.has(explicitDefaultOwner)
    ? explicitDefaultOwner
    : (validAgentIds.has(legacyOwner) ? legacyOwner : null);
  if (defaultOwner) {
    config.bindings = upsertBindingsForChannel(
      config.bindings,
      channelType,
      defaultOwner,
      DEFAULT_ACCOUNT_ID,
    );
  }
  config.bindings = upsertBindingsForChannel(config.bindings, channelType, null);
}

export async function migrateLegacyChannelWideBinding(channelType: string): Promise<void> {
  await mutateOpenClawConfig((configSnapshot) => {
    const config = configSnapshot as AgentConfigDocument;
    const { entries } = normalizeAgentsConfig(config);
    const validAgentIds = new Set(entries.map((entry) => normalizeAgentIdForBinding(entry.id)));
    migrateLegacyChannelBindingInConfig(config, channelType, validAgentIds);
  });
  logger.info('Migrated legacy channel-wide binding', { channelType });
}

export async function ensureScopedChannelBinding(channelType: string, accountId?: string): Promise<void> {
  const normalizedAccountId = accountId?.trim();
  if (!normalizedAccountId) return;

  await mutateOpenClawConfig((configSnapshot) => {
    const config = configSnapshot as AgentConfigDocument;
    const { entries } = normalizeAgentsConfig(config);
    if (entries.length === 0) return;
    const validAgentIds = new Set(entries.map((entry) => normalizeAgentIdForBinding(entry.id)));

    if (normalizedAccountId === DEFAULT_ACCOUNT_ID) {
      const mainAgent = entries.find((entry) => entry.id === MAIN_AGENT_ID);
      if (mainAgent) {
        config.bindings = upsertBindingsForChannel(
          config.bindings,
          channelType,
          mainAgent.id,
          DEFAULT_ACCOUNT_ID,
        );
      }
      return;
    }

    migrateLegacyChannelBindingInConfig(config, channelType, validAgentIds);
    const accountAgent = entries.find((entry) => entry.id === normalizedAccountId);
    if (accountAgent) {
      config.bindings = upsertBindingsForChannel(
        config.bindings,
        channelType,
        accountAgent.id,
        normalizedAccountId,
      );
    }
  });
  logger.info('Ensured scoped channel binding', { channelType, accountId: normalizedAccountId });
}
