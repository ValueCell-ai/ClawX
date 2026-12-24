/**
 * OpenClaw Auth Profiles Utility
 * Writes API keys to OpenClaw agent auth storage (SQLite since 2026.6+; main's
 * credentials move to shared state once OpenClaw 2026.10 relocates them, and
 * auth-profiles.json is written only while a schema migration is pending) so
 * the Gateway can load them for AI provider calls.
 *
 * All file I/O is asynchronous (fs/promises) to avoid blocking the
 * Electron main thread.  On Windows + NTFS + Defender the synchronous
 * equivalents could stall for 500 ms – 2 s+ per call, causing "Not
 * Responding" hangs.
 */
import { access, mkdir, readFile, readdir, writeFile } from 'fs/promises';
import { constants, readdirSync, readFileSync, existsSync } from 'fs';
import { dirname, isAbsolute, join, win32 } from 'path';
import { homedir } from 'os';
import { isDeepStrictEqual } from 'node:util';
import { listConfiguredAgentIds, migrateLegacyAgentRosterInConfig } from './agent-config';
import { getOpenClawResolvedDir } from './paths';
import {
  getProviderEnvVar,
  getProviderDefaultModel,
  getProviderConfig,
} from './provider-registry';
import {
  OPENCLAW_PROVIDER_KEY_MINIMAX,
  OPENCLAW_PROVIDER_KEY_MOONSHOT,
  OPENCLAW_PROVIDER_KEY_MOONSHOT_GLOBAL,
  isOAuthProviderType,
  isOpenClawOAuthPluginProviderKey,
} from './provider-keys';
import { applyProviderModelCompatibility, isGptModel } from '../shared/providers/model-compat';
import { normalizePiAiModelCost, type PiAiModelCostRates } from '../shared/pi-ai-model-cost';
import {
  mutateOpenClawConfig,
  readOpenClawConfigSnapshot,
  reloadOpenClawSecretsIfRunning,
} from '../gateway/config-delivery';
import {
  ensureMemorySearchFtsDefault,
  hasUserMemorySearchConfig,
  migrateLegacyMemorySearchConfig,
  MEMORY_SEARCH_FTS_MIGRATION_VERSION,
} from './openclaw-memory-search';
import { PORTS } from './config';
import { getSetting, setSetting } from './store';
import {
  assertValidApiProtocol,
  normalizeOpenClawApiProtocol,
} from '../shared/providers/types';
import {
  inferCustomModelInputModalities,
  inferKnownModelContextWindow,
} from '../shared/providers/model-capabilities';
import {
  CLAWX_OPENAI_IMAGE_DEFAULT_MODEL,
  CLAWX_OPENAI_IMAGE_PROVIDER_KEY,
} from './openclaw-image-relay-constants';
import {
  migrateLegacyImageGenerationModel,
  readImageGenerationModelValue,
  writeImageGenerationModelValue,
} from './openclaw-media-models';
import { listOpenClawAgentEntryRecords } from './openclaw-agent-roster';
import {
  migrateAuthProfilesJsonToSqliteIfNeeded,
  OpenClawAgentSchemaMigrationPendingError,
  readAuthProfilesFromSqlite,
  repairOpenClawOwnedAgentSchema,
  readAuthProfilesJson,
  writeAuthProfilesToSqlite,
  type PersistedAuthProfilesStore,
} from './openclaw-auth-sqlite';
import {
  DINGTALK_OFFICIAL_PLUGIN_ID,
  DINGTALK_PLUGIN_ID,
  migrateDingTalkChannelSection,
  migrateDingTalkPluginRegistrations,
} from './dingtalk-plugin-compat';
import {
  QQBOT_CHANNEL_ID,
  QQBOT_PLUGIN_ID,
  migrateQQBotChannelSection,
  migrateQQBotPluginRegistrations,
} from './qqbot-plugin-compat';

const AUTH_STORE_VERSION = 1;
const AUTH_PROFILE_FILENAME = 'auth-profiles.json';
const LEGACY_MINIMAX_OAUTH_PLUGIN_ID = 'minimax-portal-auth';
const MERGED_MINIMAX_PLUGIN_ID = 'minimax';

interface BundledPluginManifest {
  id: string;
  enabledByDefault: boolean;
  providers: string[];
  legacyPluginIds: string[];
}

interface OAuthPluginRegistration {
  canonicalPluginId: string;
  stalePluginIds: string[];
}

interface MiniMaxPluginRegistration extends OAuthPluginRegistration {
  mergedPlugin: boolean;
}

let _bundledPluginManifestCache: BundledPluginManifest[] | null = null;
let _bundledPluginCache: {
  all: Set<string>;
  enabledByDefault: string[];
  manifestsById: Map<string, BundledPluginManifest>;
} | null = null;
let _miniMaxPluginRegistrationCache: MiniMaxPluginRegistration | null = null;

export function resetOpenClawPluginDiscoveryCaches(): void {
  _bundledPluginManifestCache = null;
  _bundledPluginCache = null;
  _miniMaxPluginRegistrationCache = null;
}

function getOpenClawExtensionsRoots(): string[] {
  const openClawDir = getOpenClawResolvedDir();
  return [
    join(openClawDir, 'dist', 'extensions'),
    join(openClawDir, 'extensions'),
  ];
}

function discoverBundledPluginManifests(): BundledPluginManifest[] {
  if (_bundledPluginManifestCache) return _bundledPluginManifestCache;

  const manifests = new Map<string, BundledPluginManifest>();

  for (const extensionsDir of getOpenClawExtensionsRoots()) {
    try {
      if (!existsSync(extensionsDir)) {
        continue;
      }

      for (const entry of readdirSync(extensionsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;

        const manifestPath = join(extensionsDir, entry.name, 'openclaw.plugin.json');
        if (!existsSync(manifestPath)) continue;

        try {
          const parsed = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
            id?: unknown;
            enabledByDefault?: unknown;
            providers?: unknown;
            legacyPluginIds?: unknown;
          };
          if (typeof parsed.id !== 'string' || !parsed.id.trim()) {
            continue;
          }

          const existing = manifests.get(parsed.id) ?? {
            id: parsed.id,
            enabledByDefault: false,
            providers: [],
            legacyPluginIds: [],
          };

          const providers = Array.isArray(parsed.providers)
            ? parsed.providers.filter((provider): provider is string => typeof provider === 'string' && provider.trim().length > 0)
            : [];
          const legacyPluginIds = Array.isArray(parsed.legacyPluginIds)
            ? parsed.legacyPluginIds.filter((pluginId): pluginId is string => typeof pluginId === 'string' && pluginId.trim().length > 0)
            : [];

          existing.enabledByDefault = existing.enabledByDefault || parsed.enabledByDefault === true;
          existing.providers = Array.from(new Set([...existing.providers, ...providers]));
          existing.legacyPluginIds = Array.from(new Set([...existing.legacyPluginIds, ...legacyPluginIds]));

          manifests.set(parsed.id, existing);
        } catch {
          // Malformed manifest — skip silently
        }
      }
    } catch {
      // Extension directory not found or unreadable — ignore
    }
  }

  _bundledPluginManifestCache = Array.from(manifests.values());
  return _bundledPluginManifestCache;
}

function resolveMiniMaxPluginRegistration(): MiniMaxPluginRegistration {
  if (_miniMaxPluginRegistrationCache) return _miniMaxPluginRegistrationCache;

  const manifests = discoverBundledPluginManifests();
  const mergedManifest = manifests.find((manifest) => (
    manifest.id === MERGED_MINIMAX_PLUGIN_ID
      && (
        manifest.providers.includes(OPENCLAW_PROVIDER_KEY_MINIMAX)
        || manifest.legacyPluginIds.includes(LEGACY_MINIMAX_OAUTH_PLUGIN_ID)
      )
  ));
  const legacyManifest = manifests.find((manifest) => manifest.id === LEGACY_MINIMAX_OAUTH_PLUGIN_ID);

  const canonicalPluginId = mergedManifest ? MERGED_MINIMAX_PLUGIN_ID : LEGACY_MINIMAX_OAUTH_PLUGIN_ID;
  const knownPluginIds = new Set<string>([
    LEGACY_MINIMAX_OAUTH_PLUGIN_ID,
    MERGED_MINIMAX_PLUGIN_ID,
  ]);

  for (const manifest of [mergedManifest, legacyManifest]) {
    if (!manifest) continue;
    knownPluginIds.add(manifest.id);
    for (const legacyPluginId of manifest.legacyPluginIds) {
      knownPluginIds.add(legacyPluginId);
    }
  }

  _miniMaxPluginRegistrationCache = {
    canonicalPluginId,
    stalePluginIds: Array.from(knownPluginIds).filter((pluginId) => pluginId !== canonicalPluginId),
    mergedPlugin: Boolean(mergedManifest),
  };
  return _miniMaxPluginRegistrationCache;
}

function getOAuthPluginRegistration(provider: string): OAuthPluginRegistration {
  if (provider === OPENCLAW_PROVIDER_KEY_MINIMAX) {
    return resolveMiniMaxPluginRegistration();
  }

  return {
    canonicalPluginId: `${provider}-auth`,
    stalePluginIds: [],
  };
}

function ensureOAuthPluginEnabled(config: Record<string, unknown>, provider: string): void {
  const { canonicalPluginId, stalePluginIds } = getOAuthPluginRegistration(provider);
  const plugins = isPlainRecord(config.plugins) ? config.plugins as Record<string, unknown> : {};
  const allow = Array.isArray(plugins.allow)
    ? (plugins.allow as unknown[]).filter((value): value is string => typeof value === 'string')
    : [];
  const pEntries = isPlainRecord(plugins.entries) ? plugins.entries as Record<string, Record<string, unknown>> : {};

  const nextAllow = allow.filter((pluginId) => !stalePluginIds.includes(pluginId));
  if (!nextAllow.includes(canonicalPluginId)) {
    nextAllow.push(canonicalPluginId);
  }

  for (const stalePluginId of stalePluginIds) {
    delete pEntries[stalePluginId];
  }

  pEntries[canonicalPluginId] = {
    ...(isPlainRecord(pEntries[canonicalPluginId]) ? pEntries[canonicalPluginId] : {}),
    enabled: true,
  };

  plugins.allow = nextAllow;
  plugins.entries = pEntries;
  config.plugins = plugins;
}

function removePluginRegistrations(
  config: Record<string, unknown>,
  pluginIds: string[],
): boolean {
  const uniquePluginIds = Array.from(new Set(pluginIds.filter(Boolean)));
  if (uniquePluginIds.length === 0 || !isPlainRecord(config.plugins)) {
    return false;
  }

  const plugins = config.plugins as Record<string, unknown>;
  let modified = false;

  if (Array.isArray(plugins.allow)) {
    const allow = (plugins.allow as unknown[]).filter((value): value is string => typeof value === 'string');
    const nextAllow = allow.filter((pluginId) => !uniquePluginIds.includes(pluginId));
    if (nextAllow.length !== allow.length) {
      modified = true;
      if (nextAllow.length > 0) {
        plugins.allow = nextAllow;
      } else {
        delete plugins.allow;
      }
    }
  }

  if (isPlainRecord(plugins.entries)) {
    const entries = plugins.entries as Record<string, unknown>;
    for (const pluginId of uniquePluginIds) {
      if (pluginId in entries) {
        delete entries[pluginId];
        modified = true;
      }
    }
    if (Object.keys(entries).length === 0) {
      delete plugins.entries;
    }
  }

  if (plugins.enabled === true) {
    const pluginKeysExcludingEnabled = Object.keys(plugins).filter((key) => key !== 'enabled');
    if (pluginKeysExcludingEnabled.length === 0) {
      delete plugins.enabled;
      modified = true;
    }
  }

  if (Object.keys(plugins).length === 0) {
    delete config.plugins;
    modified = true;
  }

  return modified;
}

// ── Helpers ──────────────────────────────────────────────────────

/** Non-throwing async existence check (replaces existsSync). */
async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/** Ensure a directory exists (replaces mkdirSync). */
async function ensureDir(dir: string): Promise<void> {
  if (!(await fileExists(dir))) {
    await mkdir(dir, { recursive: true });
  }
}

/** Read a JSON file, returning `null` on any error. */
async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    if (!(await fileExists(filePath))) return null;
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Write a JSON file, creating parent directories if needed. */
async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  await ensureDir(join(filePath, '..'));
  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

// ── Types ────────────────────────────────────────────────────────

interface AuthProfileEntry {
  type: 'api_key';
  provider: string;
  key: string;
}

interface OAuthProfileEntry {
  type: 'oauth';
  provider: string;
  access: string;
  refresh: string;
  expires: number;
  email?: string;
  projectId?: string;
  accountId?: string;
}

type AuthProfilesStore = PersistedAuthProfilesStore;

function removeProfilesForProvider(store: AuthProfilesStore, provider: string): boolean {
  const removedProfileIds = new Set<string>();
  const providerProfilePrefix = `${provider}:`;
  let modified = false;

  for (const [profileId, profile] of Object.entries(store.profiles)) {
    if (profile?.provider !== provider && !profileId.startsWith(providerProfilePrefix)) {
      continue;
    }
    delete store.profiles[profileId];
    removedProfileIds.add(profileId);
    modified = true;
  }

  if (store.order) {
    for (const [orderProvider, profileIds] of Object.entries(store.order)) {
      if (orderProvider === provider) {
        delete store.order[orderProvider];
        modified = true;
        continue;
      }
      const nextProfileIds = profileIds.filter((profileId) => (
        !removedProfileIds.has(profileId) && !profileId.startsWith(providerProfilePrefix)
      ));
      if (nextProfileIds.length !== profileIds.length) {
        modified = true;
        if (nextProfileIds.length > 0) {
          store.order[orderProvider] = nextProfileIds;
        } else {
          delete store.order[orderProvider];
        }
      }
    }
  }

  if (store.lastGood) {
    for (const [lastGoodProvider, profileId] of Object.entries(store.lastGood)) {
      if (lastGoodProvider === provider
        || removedProfileIds.has(profileId)
        || profileId.startsWith(providerProfilePrefix)) {
        delete store.lastGood[lastGoodProvider];
        modified = true;
      }
    }
  }

  if (store.usageStats) {
    for (const profileId of Object.keys(store.usageStats)) {
      if (removedProfileIds.has(profileId) || profileId.startsWith(providerProfilePrefix)) {
        delete store.usageStats[profileId];
        modified = true;
      }
    }
  }

  return modified;
}

function removeProfileFromStore(
  store: AuthProfilesStore,
  profileId: string,
  expectedType?: AuthProfileEntry['type'] | OAuthProfileEntry['type'],
): boolean {
  const profile = store.profiles[profileId];
  let changed = false;
  const shouldCleanReferences = !profile || !expectedType || profile.type === expectedType;
  if (profile && (!expectedType || profile.type === expectedType)) {
    delete store.profiles[profileId];
    changed = true;
  }

  if (shouldCleanReferences && store.order) {
    for (const [orderProvider, profileIds] of Object.entries(store.order)) {
      const nextProfileIds = profileIds.filter((id) => id !== profileId);
      if (nextProfileIds.length !== profileIds.length) {
        changed = true;
      }
      if (nextProfileIds.length > 0) {
        store.order[orderProvider] = nextProfileIds;
      } else {
        delete store.order[orderProvider];
      }
    }
  }

  if (shouldCleanReferences && store.lastGood) {
    for (const [lastGoodProvider, lastGoodProfileId] of Object.entries(store.lastGood)) {
      if (lastGoodProfileId === profileId) {
        delete store.lastGood[lastGoodProvider];
        changed = true;
      }
    }
  }

  if (shouldCleanReferences && store.usageStats?.[profileId] !== undefined) {
    delete store.usageStats[profileId];
    changed = true;
  }

  return changed;
}

// ── Auth Profiles I/O ────────────────────────────────────────────

function getAuthProfilesPath(agentId = 'main'): string {
  return join(homedir(), '.openclaw', 'agents', agentId, 'agent', AUTH_PROFILE_FILENAME);
}

async function readAuthProfiles(agentId = 'main'): Promise<AuthProfilesStore> {
  const sqliteStore = readAuthProfilesFromSqlite(agentId);
  if (sqliteStore?.profiles && Object.keys(sqliteStore.profiles).length > 0) {
    return sqliteStore;
  }

  const jsonStore = await readAuthProfilesJson(agentId);
  if (jsonStore?.profiles && Object.keys(jsonStore.profiles).length > 0) {
    return jsonStore;
  }

  return { version: AUTH_STORE_VERSION, profiles: {} };
}

async function writeAuthProfiles(store: AuthProfilesStore, agentId = 'main'): Promise<void> {
  try {
    writeAuthProfilesToSqlite(store, agentId);
    // OpenClaw 2026.10 treats auth-profiles.json as an unmigrated source and
    // can refuse its providers, so the file is only Doctor's import input.
    return;
  } catch (error) {
    // Do not write into a v1/v16 database before OpenClaw doctor owns the
    // migration. Keeping the legacy JSON source intact lets doctor import it
    // and verify the resulting SQLite target. Future schemas remain hard
    // failures and are never shadowed by a compatibility write.
    if (!(error instanceof OpenClawAgentSchemaMigrationPendingError)) throw error;
    console.warn(`[auth-sync] Deferred SQLite auth write for agent "${agentId}" until OpenClaw schema migration completes`);
  }
  try {
    await writeJsonFile(getAuthProfilesPath(agentId), store);
  } catch (error) {
    console.warn(`Failed to update compatibility auth-profiles.json for agent "${agentId}":`, error);
  }
}

/** Migrate legacy JSON-only auth profiles into SQLite for all configured agents. */
export async function migrateAllAgentAuthProfilesToSqlite(): Promise<void> {
  const agentIds = await discoverAgentIds();
  let migrated = false;
  for (const agentId of agentIds) {
    try {
      repairOpenClawOwnedAgentSchema(agentId);
      migrated = await migrateAuthProfilesJsonToSqliteIfNeeded(agentId) || migrated;
    } catch (error) {
      console.warn(`Failed to migrate auth profiles to SQLite for agent "${agentId}":`, error);
    }
  }
  if (migrated) {
    await reloadOpenClawSecretsIfRunning();
  }
}

function getApiKeyFromAuthProfilesStore(
  store: AuthProfilesStore,
  provider: string,
): string | null {
  const profileIds = [
    store.lastGood?.[provider],
    ...(store.order?.[provider] ?? []),
    `${provider}:default`,
  ].filter((id): id is string => Boolean(id));

  for (const profileId of profileIds) {
    const profile = store.profiles[profileId];
    if (profile?.type === 'api_key' && profile.provider === provider && profile.key) {
      return profile.key;
    }
  }

  for (const profile of Object.values(store.profiles)) {
    if (profile.type === 'api_key' && profile.provider === provider && profile.key) {
      return profile.key;
    }
  }

  return null;
}

/**
 * Read the API key OpenClaw will use for a runtime provider key.
 *
 * This intentionally reads auth-profiles.json rather than ClawX's provider
 * cache, so UI status can reflect providers imported or preserved by the
 * OpenClaw runtime across overwrite installs.
 */
export async function getProviderApiKeyFromOpenClaw(
  provider: string,
  agentId?: string,
): Promise<string | null> {
  const agentIds = agentId ? [agentId] : await discoverAgentIds();
  if (agentIds.length === 0) agentIds.push('main');

  for (const id of agentIds) {
    const store = await readAuthProfiles(id);
    const apiKey = getApiKeyFromAuthProfilesStore(store, provider);
    if (apiKey) {
      return apiKey;
    }
  }

  return null;
}

// ── Agent Discovery ──────────────────────────────────────────────

async function discoverAgentIds(): Promise<string[]> {
  const agentsDir = join(homedir(), '.openclaw', 'agents');
  try {
    if (!(await fileExists(agentsDir))) return ['main'];
    return await listConfiguredAgentIds();
  } catch {
    return ['main'];
  }
}

// ── OpenClaw Config Helpers ──────────────────────────────────────

// OpenClaw 2026.10.5 replaced @larksuite/openclaw-lark with the official
// @openclaw/feishu plugin, whose manifest id is `feishu`. Legacy ids remain
// only for allow/entry cleanup and migration.
const FEISHU_PLUGIN_DIR_CANDIDATES = ['feishu-openclaw-plugin', 'openclaw-lark'] as const;
const FEISHU_PLUGIN_ID_CANDIDATES = ['feishu', 'openclaw-lark', 'feishu-openclaw-plugin'] as const;
const DEFAULT_FEISHU_PLUGIN_ID = 'feishu';
const VALID_COMPACTION_MODES = new Set(['default', 'safeguard']);
// OpenClaw 2026.10 rejects these compaction keys that earlier ClawX releases
// seeded; built-in defaults replace them.
const RETIRED_CLAWX_COMPACTION_KEYS = ['identifierInstructions', 'reserveTokensFloor'] as const;
const CLAWX_COMPACTION_KEEP_RECENT_TOKENS = 0;
const CLAWX_COMPACTION_RECENT_TURNS_PRESERVE = 0;
// OpenClaw 2026.7.1 bundles these channel extensions. Discord, WhatsApp,
// QQBot, and the remaining catalog channels are external plugins and their
// explicit allowlist registrations must be preserved.
const BUILTIN_CHANNEL_IDS = new Set(['telegram', 'imessage']);
const OPTIONAL_PROVIDER_LIKE_BUNDLED_PLUGIN_IDS = new Set([
  'alibaba',
  'deepgram',
  'elevenlabs',
  'groq',
  'microsoft',
  'phone-control',
  'runway',
  'talk-voice',
  'voyage',
]);
const BUNDLED_ALLOWLIST_PRESERVE_IDS = new Set([
  'browser',
  'acpx',
  'memory-core',
]);
const AUTH_PROFILE_PROVIDER_KEY_MAP: Record<string, string> = {
  'openai-codex': 'openai',
  'google-gemini-cli': 'google',
};

/**
 * Reverse of AUTH_PROFILE_PROVIDER_KEY_MAP.
 * Maps a UI provider key (e.g. "openai") to all raw auth-profile provider
 * keys that normalise to it (e.g. ["openai-codex"]).
 */
const AUTH_PROFILE_PROVIDER_KEY_REVERSE_MAP: Record<string, string[]> = Object.entries(
  AUTH_PROFILE_PROVIDER_KEY_MAP,
).reduce<Record<string, string[]>>((acc, [raw, normalized]) => {
  if (!acc[normalized]) acc[normalized] = [];
  acc[normalized].push(raw);
  return acc;
}, {});

/**
 * Return all raw auth-profile `provider` values that should be treated as
 * equivalent to `provider` when cleaning up auth-profile entries.
 * Always includes the provider itself.
 */
function expandProviderKeysForDeletion(provider: string): string[] {
  return [provider, ...(AUTH_PROFILE_PROVIDER_KEY_REVERSE_MAP[provider] ?? [])];
}

function normalizePluginPathForCompare(pluginPath: string): string {
  return pluginPath.replace(/\\/g, '/').replace(/\/+$/, '');
}

function isAbsolutePluginPath(pluginPath: string): boolean {
  // Imported configs can retain Windows paths on another platform. Keep
  // relative paths and npm package specifiers outside filesystem cleanup.
  return isAbsolute(pluginPath) || win32.isAbsolute(pluginPath);
}

function isBundledOpenClawPluginPath(pluginPath: string): boolean {
  const normalized = normalizePluginPathForCompare(pluginPath);
  const currentDistExtensions = normalizePluginPathForCompare(
    join(getOpenClawResolvedDir(), 'dist', 'extensions'),
  );
  const currentLegacyExtensions = normalizePluginPathForCompare(
    join(getOpenClawResolvedDir(), 'extensions'),
  );

  if (
    normalized === currentDistExtensions
    || normalized.startsWith(`${currentDistExtensions}/`)
    || normalized === currentLegacyExtensions
    || normalized.startsWith(`${currentLegacyExtensions}/`)
  ) {
    return true;
  }

  return /\/node_modules(?:\/\.pnpm\/[^/]+\/node_modules)?\/openclaw\/(?:dist\/)?extensions(?:\/|$)/.test(normalized);
}

/**
 * Scan OpenClaw's bundled extensions directory to find all plugins that have
 * `enabledByDefault: true` in their `openclaw.plugin.json` manifest.
 *
 * When `plugins.allow` is explicitly set (e.g. for third-party channel
 * plugins), OpenClaw blocks ALL plugins not in the allowlist — even bundled
 * ones with `enabledByDefault: true`.  This function discovers those plugins
 * so they can be preserved in the allowlist.
 *
 * Results are cached for the lifetime of the process since bundled
 * extensions don't change at runtime.
 */
function discoverBundledPlugins(): {
  all: Set<string>;
  enabledByDefault: string[];
  manifestsById: Map<string, BundledPluginManifest>;
} {
  if (_bundledPluginCache) return _bundledPluginCache;

  const all = new Set<string>();
  const enabledByDefault: string[] = [];
  const manifestsById = new Map<string, BundledPluginManifest>();

  for (const manifest of discoverBundledPluginManifests()) {
    all.add(manifest.id);
    manifestsById.set(manifest.id, manifest);
    if (manifest.enabledByDefault) {
      enabledByDefault.push(manifest.id);
    }
  }

  _bundledPluginCache = { all, enabledByDefault, manifestsById };
  return _bundledPluginCache;
}

function normalizeAuthProfileProviderKey(provider: string): string {
  return AUTH_PROFILE_PROVIDER_KEY_MAP[provider] ?? provider;
}

function addProvidersFromProfileEntries(
  profiles: Record<string, unknown> | undefined,
  target: Set<string>,
  options?: { includeRawKeys?: boolean },
): void {
  if (!profiles || typeof profiles !== 'object') {
    return;
  }

  for (const profile of Object.values(profiles)) {
    const provider = typeof (profile as Record<string, unknown>)?.provider === 'string'
      ? ((profile as Record<string, unknown>).provider as string)
      : undefined;
    if (!provider) continue;
    const normalized = normalizeAuthProfileProviderKey(provider);
    target.add(normalized);
    // The raw runtime key (e.g. "openai-codex") matters for active-provider
    // checks: filterActiveProviderKeysForUi() and the OAuth account matching
    // in ProviderService.listAccounts() both key off it. Newer OpenClaw
    // versions no longer keep explicit models.providers/plugins entries for
    // these providers, so the auth profile is the only remaining signal.
    if (options?.includeRawKeys && provider !== normalized) {
      target.add(provider);
    }
  }
}

async function getProvidersFromAuthProfileStores(
  options?: { includeRawKeys?: boolean },
): Promise<Set<string>> {
  const providers = new Set<string>();
  const agentIds = await discoverAgentIds();

  for (const agentId of agentIds) {
    const store = await readAuthProfiles(agentId);
    addProvidersFromProfileEntries(store.profiles, providers, options);
  }

  return providers;
}

function collectActiveProviderIdsFromConfig(
  config: Record<string, unknown>,
  authProfileProviders: Iterable<string> = [],
): Set<string> {
  const activeProviders = new Set(authProfileProviders);
  const providers = (config.models as Record<string, unknown> | undefined)?.providers;
  if (providers && typeof providers === 'object') {
    for (const key of Object.keys(providers as Record<string, unknown>)) {
      activeProviders.add(key);
    }
  }

  const plugins = (config.plugins as Record<string, unknown> | undefined)?.entries;
  if (plugins && typeof plugins === 'object') {
    for (const [pluginId, meta] of Object.entries(plugins as Record<string, unknown>)) {
      if (pluginId.endsWith('-auth') && (meta as Record<string, unknown>).enabled) {
        activeProviders.add(pluginId.replace(/-auth$/, ''));
      }
    }
  }

  const agents = config.agents as Record<string, unknown> | undefined;
  const defaults = agents?.defaults as Record<string, unknown> | undefined;
  const modelConfig = defaults?.model as Record<string, unknown> | undefined;
  const primaryModel = typeof modelConfig?.primary === 'string' ? modelConfig.primary : undefined;
  if (primaryModel?.includes('/')) {
    activeProviders.add(primaryModel.split('/')[0]);
  }

  const auth = config.auth as Record<string, unknown> | undefined;
  addProvidersFromProfileEntries(
    auth?.profiles as Record<string, unknown> | undefined,
    activeProviders,
    { includeRawKeys: true },
  );

  for (const deprecated of DEPRECATED_PROVIDER_IDS) {
    activeProviders.delete(deprecated);
  }

  return activeProviders;
}

async function readOpenClawJson(): Promise<Record<string, unknown>> {
  return (await readOpenClawConfigSnapshot()).config;
}

type InstalledFeishuPlugin = { id: string; channelSchema: unknown };

async function resolveInstalledFeishuPlugin(): Promise<InstalledFeishuPlugin | null> {
  const extensionRoot = join(homedir(), '.openclaw', 'extensions');
  for (const dirName of FEISHU_PLUGIN_DIR_CANDIDATES) {
    const manifestPath = join(extensionRoot, dirName, 'openclaw.plugin.json');
    const manifest = await readJsonFile<{
      id?: unknown;
      channelConfigs?: { feishu?: { schema?: unknown } };
    }>(manifestPath);
    if (typeof manifest?.id === 'string' && manifest.id.trim()) {
      return { id: manifest.id.trim(), channelSchema: manifest.channelConfigs?.feishu?.schema };
    }
  }
  return null;
}

// The official plugin's Doctor contract carries these openclaw-lark era
// aliases into the nested shape, so they are left for `doctor --fix`.
const FEISHU_DOCTOR_MIGRATED_KEYS = new Set([
  'streamMode',
  'chunkMode',
  'blockStreaming',
  'blockStreamingCoalesce',
  'webhookHost',
  'webhookPort',
  'tools.base',
]);

function pruneRecordToSchema(
  value: Record<string, unknown>,
  schema: unknown,
  relativePath: string,
  pathPrefix: string,
  removed: string[],
): void {
  if (!isPlainRecord(schema) || !isPlainRecord(schema.properties)) return;
  const properties = schema.properties;
  for (const key of Object.keys(value)) {
    const keyPath = relativePath ? `${relativePath}.${key}` : key;
    if (Object.hasOwn(properties, key)) {
      const child = value[key];
      if (isPlainRecord(child)) pruneRecordToSchema(child, properties[key], keyPath, pathPrefix, removed);
      continue;
    }
    if (schema.additionalProperties === false && !FEISHU_DOCTOR_MIGRATED_KEYS.has(keyPath)) {
      delete value[key];
      removed.push(`${pathPrefix}.${keyPath}`);
    }
  }
}

function migrateFeishuEntryToSchema(
  entry: Record<string, unknown>,
  schema: unknown,
  pathPrefix: string,
  removed: string[],
): void {
  // Same mapping as Doctor's alias migration, which lets streamMode win.
  if (typeof entry.streaming === 'boolean' && entry.streamMode === undefined) {
    entry.streaming = { mode: entry.streaming ? 'partial' : 'off' };
    console.log(`[plugin] Moved ${pathPrefix}.streaming (boolean) to ${pathPrefix}.streaming.mode`);
  }
  pruneRecordToSchema(entry, schema, '', pathPrefix, removed);
}

/**
 * Drop openclaw-lark settings that the official Feishu channel schema
 * rejects. The schema forbids unknown keys, so a single leftover key would
 * make the whole openclaw.json invalid and keep the Gateway from starting.
 */
function migrateLegacyFeishuChannelConfig(config: Record<string, unknown>, channelSchema: unknown): boolean {
  const channels = isPlainRecord(config.channels) ? config.channels : null;
  const section = channels && isPlainRecord(channels.feishu) ? channels.feishu : null;
  if (!section || !isPlainRecord(channelSchema) || !isPlainRecord(channelSchema.properties)) return false;

  const before = JSON.stringify(section);
  const removed: string[] = [];
  migrateFeishuEntryToSchema(section, channelSchema, 'channels.feishu', removed);
  const accountsSchema = channelSchema.properties.accounts;
  const accountSchema = isPlainRecord(accountsSchema) ? accountsSchema.additionalProperties : undefined;
  if (isPlainRecord(section.accounts) && isPlainRecord(accountSchema)) {
    for (const [accountId, account] of Object.entries(section.accounts)) {
      if (!isPlainRecord(account)) continue;
      migrateFeishuEntryToSchema(account, accountSchema, `channels.feishu.accounts.${accountId}`, removed);
    }
  }
  if (removed.length > 0) {
    console.log(`[plugin] Removed openclaw-lark settings unsupported by the official Feishu plugin: ${removed.join(', ')}`);
  }
  return JSON.stringify(section) !== before;
}

/**
 * Point Feishu plugin activation at `installedFeishuId` when the Feishu
 * channel is configured, or remove every Feishu plugin id otherwise. When
 * activation moves off a legacy openclaw-lark id onto the installed official
 * plugin, its channel config is migrated against `installedChannelSchema`.
 */
function normalizeFeishuPluginRegistration(
  config: Record<string, unknown>,
  installedFeishuId: string | null,
  installedChannelSchema?: unknown,
): { modified: boolean; canonicalFeishuId: string; isFeishuConfigured: boolean } {
  const pluginsObj = isPlainRecord(config.plugins) ? config.plugins : {};
  const pEntries = (isPlainRecord(pluginsObj.entries) ? pluginsObj.entries : {}) as Record<string, Record<string, unknown>>;
  const allowArr = Array.isArray(pluginsObj.allow) ? pluginsObj.allow as string[] : [];
  const isFeishuPluginId = (id: string) => (FEISHU_PLUGIN_ID_CANDIDATES as readonly string[]).includes(id);
  let modified = false;

  const configuredFeishuId =
    FEISHU_PLUGIN_ID_CANDIDATES.find((id) => allowArr.includes(id))
    || FEISHU_PLUGIN_ID_CANDIDATES.find((id) => Boolean(pEntries[id]));
  const canonicalFeishuId = installedFeishuId || configuredFeishuId || DEFAULT_FEISHU_PLUGIN_ID;

  // Only add feishu plugin to plugins.allow and plugins.entries when the
  // feishu channel is actually configured.  If not configured, remove all
  // feishu-related entries so they don't linger in the config.
  const feishuChannelSection = (config.channels as Record<string, Record<string, unknown>> | undefined)?.feishu;
  const isFeishuConfigured = Boolean(
    feishuChannelSection
    && typeof feishuChannelSection === 'object'
    && feishuChannelSection.enabled !== false
    && Object.keys(feishuChannelSection).length > 0,
  );

  if (isFeishuConfigured) {
    const existingFeishuId = FEISHU_PLUGIN_ID_CANDIDATES.find((id) => Boolean(pEntries[id]));
    let inheritedEntry = existingFeishuId ? pEntries[existingFeishuId] : undefined;
    if (existingFeishuId !== canonicalFeishuId && inheritedEntry && 'config' in inheritedEntry) {
      // Plugin config is validated against the owning plugin's configSchema;
      // another Feishu plugin's settings would make the entry invalid.
      inheritedEntry = { ...inheritedEntry };
      delete inheritedEntry.config;
      console.log(`[sanitize] Dropped plugins.entries.${existingFeishuId}.config while moving to ${canonicalFeishuId}`);
    }
    const migratesToInstalledPlugin = Boolean(installedFeishuId)
      && canonicalFeishuId === installedFeishuId
      && FEISHU_PLUGIN_ID_CANDIDATES.some((id) => (
        id !== canonicalFeishuId && (allowArr.includes(id) || Boolean(pEntries[id]))
      ));

    const normalizedAllow = allowArr.filter((id) => !isFeishuPluginId(id));
    normalizedAllow.push(canonicalFeishuId);
    if (JSON.stringify(normalizedAllow) !== JSON.stringify(allowArr)) {
      pluginsObj.allow = normalizedAllow;
      modified = true;
      console.log(`[sanitize] Normalized plugins.allow for feishu -> ${canonicalFeishuId}`);
    }

    const nextEntry = {
      ...(inheritedEntry || {}),
      ...(pEntries[canonicalFeishuId] || {}),
      enabled: true,
    };
    if (JSON.stringify(nextEntry) !== JSON.stringify(pEntries[canonicalFeishuId])) {
      pEntries[canonicalFeishuId] = nextEntry;
      pluginsObj.entries = pEntries;
      modified = true;
    }
    for (const id of FEISHU_PLUGIN_ID_CANDIDATES) {
      if (id !== canonicalFeishuId && pEntries[id]) {
        delete pEntries[id];
        modified = true;
      }
    }
    if (migratesToInstalledPlugin && canonicalFeishuId === DEFAULT_FEISHU_PLUGIN_ID
      && migrateLegacyFeishuChannelConfig(config, installedChannelSchema)) {
      modified = true;
    }
  } else {
    // Feishu channel not configured — remove all feishu plugin entries
    const normalizedAllow = allowArr.filter((id) => !isFeishuPluginId(id));
    if (normalizedAllow.length !== allowArr.length) {
      pluginsObj.allow = normalizedAllow;
      modified = true;
      console.log('[sanitize] Removed unconfigured feishu plugin from plugins.allow');
    }
    for (const id of FEISHU_PLUGIN_ID_CANDIDATES) {
      if (pEntries[id]) {
        delete pEntries[id];
        modified = true;
        console.log(`[sanitize] Removed unconfigured feishu plugin entry: ${id}`);
      }
    }
  }
  return { modified, canonicalFeishuId, isFeishuConfigured };
}

/**
 * Re-point Feishu plugin activation at the manifest ClawX just mirrored.
 * Sanitize runs before the prelaunch plugin upgrade, so an in-place upgrade
 * from the lark plugin still reads `openclaw-lark` from the old mirror.
 * A failed upgrade leaves that manifest installed and the config unchanged.
 */
export async function syncFeishuPluginRegistrationWithInstalledPlugin(): Promise<void> {
  const installed = await resolveInstalledFeishuPlugin();
  if (!installed) return;
  await mutateOpenClawConfig((config) => {
    const configured = config as Record<string, unknown>;
    if (!isPlainRecord(configured.plugins)) return;
    if (normalizeFeishuPluginRegistration(configured, installed.id, installed.channelSchema).modified) {
      console.log(`[plugin] Re-pointed Feishu plugin activation at installed plugin: ${installed.id}`);
    }
  });
}

async function discoverInstalledExtensionPluginIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  const extensionRoot = join(homedir(), '.openclaw', 'extensions');

  let entries: Array<{ isDirectory: () => boolean; name: string }>;
  try {
    entries = await readdir(extensionRoot, { withFileTypes: true });
  } catch {
    return ids;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(extensionRoot, entry.name, 'openclaw.plugin.json');
    const manifest = await readJsonFile<{ id?: unknown }>(manifestPath);
    if (typeof manifest?.id === 'string' && manifest.id.trim()) {
      ids.add(manifest.id.trim());
    }
  }

  return ids;
}

function collectPluginLoadPathsFromConfig(plugins: unknown): string[] {
  const paths: string[] = [];
  const pushPath = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) {
      paths.push(value);
    }
  };

  if (Array.isArray(plugins)) {
    for (const value of plugins) pushPath(value);
    return paths;
  }

  if (!isPlainRecord(plugins)) {
    return paths;
  }

  const load = plugins.load;
  if (Array.isArray(load)) {
    for (const value of load) pushPath(value);
  } else if (isPlainRecord(load) && Array.isArray(load.paths)) {
    for (const value of load.paths) pushPath(value);
  }

  return paths;
}

async function readPluginManifestIdFromPath(pluginPath: string): Promise<string | null> {
  const candidates = [
    join(pluginPath, 'openclaw.plugin.json'),
    join(dirname(pluginPath), 'openclaw.plugin.json'),
  ];

  for (const manifestPath of candidates) {
    const manifest = await readJsonFile<{ id?: unknown }>(manifestPath);
    if (typeof manifest?.id === 'string' && manifest.id.trim()) {
      return manifest.id.trim();
    }
  }

  return null;
}

async function discoverLoadedPluginIdsFromConfig(config: Record<string, unknown>): Promise<Set<string>> {
  const ids = new Set<string>();
  const pluginPaths = collectPluginLoadPathsFromConfig(config.plugins);

  for (const pluginPath of pluginPaths) {
    const pluginId = await readPluginManifestIdFromPath(pluginPath);
    if (pluginId) {
      ids.add(pluginId);
    }
  }

  return ids;
}

function normalizeAgentsDefaultsCompactionMode(config: Record<string, unknown>): void {
  const agents = (config.agents && typeof config.agents === 'object'
    ? config.agents as Record<string, unknown>
    : null);
  if (!agents) return;

  const defaults = (agents.defaults && typeof agents.defaults === 'object'
    ? agents.defaults as Record<string, unknown>
    : null);
  if (!defaults) return;

  const compaction = (defaults.compaction && typeof defaults.compaction === 'object'
    ? defaults.compaction as Record<string, unknown>
    : null);
  if (!compaction) return;

  const mode = compaction.mode;
  if (typeof mode === 'string' && mode.length > 0 && !VALID_COMPACTION_MODES.has(mode)) {
    compaction.mode = 'default';
  }
}

/**
 * Seed `agents.defaults.compaction.mode = "safeguard"` when the user has no
 * compaction config at all, so long sessions are compacted before they hit the
 * provider's context limit.
 */
function ensureCompactionSafeguardDefault(config: Record<string, unknown>): boolean {
  const agents = (config.agents && typeof config.agents === 'object'
    ? config.agents as Record<string, unknown>
    : {});
  const defaults = (agents.defaults && typeof agents.defaults === 'object'
    ? agents.defaults as Record<string, unknown>
    : {});
  if (defaults.compaction !== undefined) return false;

  defaults.compaction = {
    mode: 'safeguard',
    qualityGuard: { enabled: false },
    keepRecentTokens: CLAWX_COMPACTION_KEEP_RECENT_TOKENS,
    recentTurnsPreserve: CLAWX_COMPACTION_RECENT_TURNS_PRESERVE,
    midTurnPrecheck: { enabled: true },
  };
  agents.defaults = defaults;
  config.agents = agents;
  return true;
}

/**
 * Enforce ClawX's compaction quality policy and backfill missing safety fields.
 * Explicit keepRecentTokens, recentTurnsPreserve, and midTurnPrecheck.enabled
 * choices are preserved.
 */
function syncCompactionSafetyDefaults(config: Record<string, unknown>): boolean {
  const agents = (config.agents && typeof config.agents === 'object'
    ? config.agents as Record<string, unknown>
    : null);
  if (!agents) return false;

  const defaults = (agents.defaults && typeof agents.defaults === 'object'
    ? agents.defaults as Record<string, unknown>
    : null);
  if (!defaults) return false;

  const compaction = (defaults.compaction && typeof defaults.compaction === 'object'
    ? defaults.compaction as Record<string, unknown>
    : null);
  if (!compaction) return false;

  let changed = false;
  if (
    !isPlainRecord(compaction.qualityGuard)
    || compaction.qualityGuard.enabled !== false
    || Object.keys(compaction.qualityGuard).some((key) => key !== 'enabled')
  ) {
    compaction.qualityGuard = { enabled: false };
    changed = true;
  }
  if (compaction.recentTurnsPreserve === undefined) {
    compaction.recentTurnsPreserve = CLAWX_COMPACTION_RECENT_TURNS_PRESERVE;
    changed = true;
  }
  if (compaction.keepRecentTokens === undefined) {
    compaction.keepRecentTokens = CLAWX_COMPACTION_KEEP_RECENT_TOKENS;
    changed = true;
  }
  // OpenClaw 2026.10 only accepts "strict" or "off".
  if (compaction.identifierPolicy === 'custom') {
    compaction.identifierPolicy = 'strict';
    changed = true;
  }
  for (const key of RETIRED_CLAWX_COMPACTION_KEYS) {
    if (Object.hasOwn(compaction, key)) {
      delete compaction[key];
      changed = true;
    }
  }

  if (compaction.midTurnPrecheck === undefined) {
    compaction.midTurnPrecheck = { enabled: true };
    changed = true;
  } else if (
    isPlainRecord(compaction.midTurnPrecheck)
    && compaction.midTurnPrecheck.enabled === undefined
  ) {
    compaction.midTurnPrecheck.enabled = true;
    changed = true;
  }

  if (!changed) return false;
  defaults.compaction = compaction;
  agents.defaults = defaults;
  config.agents = agents;
  return true;
}

// ── Exported Functions (all async) ───────────────────────────────

/**
 * Save an OAuth token to OpenClaw's auth-profiles.json.
 */
export async function saveOAuthTokenToOpenClaw(
  provider: string,
  token: {
    access: string;
    refresh: string;
    expires: number;
    email?: string;
    projectId?: string;
    accountId?: string;
  },
  agentId?: string
): Promise<void> {
  const agentIds = agentId ? [agentId] : await discoverAgentIds();
  if (agentIds.length === 0) agentIds.push('main');

  for (const id of agentIds) {
    const store = await readAuthProfiles(id);
    const profileId = `${provider}:default`;

    store.profiles[profileId] = {
      type: 'oauth',
      provider,
      access: token.access,
      refresh: token.refresh,
      expires: token.expires,
      email: token.email,
      projectId: token.projectId,
      accountId: token.accountId ?? token.projectId,
    };

    if (!store.order) store.order = {};
    if (!store.order[provider]) store.order[provider] = [];
    if (!store.order[provider].includes(profileId)) {
      store.order[provider].push(profileId);
    }

    if (!store.lastGood) store.lastGood = {};
    store.lastGood[provider] = profileId;

    await writeAuthProfiles(store, id);
  }
  await reloadOpenClawSecretsIfRunning();
  console.log(`Saved OAuth token for provider "${provider}" to OpenClaw auth-profiles (agents: ${agentIds.join(', ')})`);
}

/**
 * Retrieve an OAuth token from OpenClaw's auth-profiles.json.
 * Useful when the Gateway does not natively inject the Authorization header.
 * 
 * @param provider - Provider type (e.g., 'minimax-portal')
 * @param agentId - Optional single agent ID to read from, defaults to 'main'
 * @returns The OAuth token access string or null if not found
 */
export async function getOAuthTokenFromOpenClaw(
  provider: string,
  agentId = 'main'
): Promise<string | null> {
  try {
    const store = await readAuthProfiles(agentId);
    const profileId = `${provider}:default`;
    const profile = store.profiles[profileId];

    if (profile && profile.type === 'oauth' && 'access' in profile) {
      return (profile as OAuthProfileEntry).access;
    }
  } catch (err) {
    console.warn(`[getOAuthToken] Failed to read token for ${provider}:`, err);
  }
  return null;
}

function setDefaultProviderKey(store: AuthProfilesStore, provider: string, apiKey: string): void {
  const profileId = `${provider}:default`;
  store.profiles[profileId] = { type: 'api_key', provider, key: apiKey };
  store.order ??= {};
  store.order[provider] ??= [];
  if (!store.order[provider].includes(profileId)) store.order[provider].push(profileId);
  store.lastGood ??= {};
  store.lastGood[provider] = profileId;
}

/**
 * Stage a key without reloading the Gateway against the previous endpoint.
 * Only the affected profile is restored if another agent or config.set fails.
 * A pending SQLite migration must fail the edit instead of deferring its key.
 */
export async function publishWithProviderKey(
  provider: string,
  apiKey: string | undefined,
  publish: () => Promise<void>,
): Promise<void> {
  if (apiKey === undefined) return publish();
  const key = apiKey.trim();
  const profileId = `${provider}:default`;
  const ids = await discoverAgentIds();
  const undo: Array<() => Promise<void>> = [];
  try {
    for (const id of ids.length ? ids : ['main']) {
      const before = await readAuthProfiles(id);
      const staged = structuredClone(before);
      if (key) setDefaultProviderKey(staged, provider, key);
      else if (!removeProfileFromStore(staged, profileId, 'api_key')) continue;
      writeAuthProfilesToSqlite(staged, id);
      undo.push(async () => {
        const current = await readAuthProfiles(id);
        if (!isDeepStrictEqual(current.profiles[profileId], staged.profiles[profileId])) return;
        if (before.profiles[profileId]) current.profiles[profileId] = before.profiles[profileId];
        else delete current.profiles[profileId];
        for (const field of ['order', 'lastGood', 'usageStats'] as const) {
          const name = field === 'usageStats' ? profileId : provider;
          if (!isDeepStrictEqual(current[field]?.[name], staged[field]?.[name])) continue;
          const previous = before[field]?.[name];
          if (isDeepStrictEqual(current[field]?.[name], previous)) continue;
          current[field] ??= {};
          const entries: Record<string, unknown> = current[field];
          if (previous === undefined) delete entries[name];
          else entries[name] = previous;
        }
        writeAuthProfilesToSqlite(current, id);
      });
    }
    await publish();
  } catch (error) {
    // Agents can share the same SQLite store, so undo in reverse write order.
    const failures: unknown[] = [];
    for (const restore of undo.reverse()) {
      try { await restore(); } catch (failure) { failures.push(failure); }
    }
    if (failures.length) {
      throw new AggregateError(failures, 'Provider credential rollback failed', { cause: error });
    }
    throw error;
  }
}

/**
 * Save a provider API key to OpenClaw's auth-profiles.json
 */
export async function saveProviderKeyToOpenClaw(
  provider: string,
  apiKey: string,
  agentId?: string
): Promise<void> {
  if (isOAuthProviderType(provider) && !apiKey) {
    console.log(`Skipping auth-profiles write for OAuth provider "${provider}" (no API key provided, using OAuth)`);
    return;
  }
  const agentIds = agentId ? [agentId] : await discoverAgentIds();
  if (agentIds.length === 0) agentIds.push('main');

  for (const id of agentIds) {
    const store = await readAuthProfiles(id);
    setDefaultProviderKey(store, provider, apiKey);
    await writeAuthProfiles(store, id);
  }
  await reloadOpenClawSecretsIfRunning();
  console.log(`Saved API key for provider "${provider}" to OpenClaw auth-profiles (agents: ${agentIds.join(', ')})`);
}

/**
 * Remove a provider API key from OpenClaw auth-profiles.json
 */
export async function removeProviderKeyFromOpenClaw(
  provider: string,
  agentId?: string
): Promise<void> {
  const agentIds = agentId ? [agentId] : await discoverAgentIds();
  if (agentIds.length === 0) agentIds.push('main');
  let modified = false;

  for (const id of agentIds) {
    const store = await readAuthProfiles(id);
    if (removeProfileFromStore(store, `${provider}:default`, 'api_key')) {
      await writeAuthProfiles(store, id);
      modified = true;
    }
  }
  if (modified) {
    await reloadOpenClawSecretsIfRunning();
  }
  console.log(`Removed API key for provider "${provider}" from OpenClaw auth-profiles (agents: ${agentIds.join(', ')})`);
}

/**
 * Remove a provider completely from OpenClaw (delete config, disable plugins, delete keys)
 */

function getModelRefProviderKey(modelRef: string): string | null {
  const separatorIndex = modelRef.indexOf('/');
  if (separatorIndex <= 0 || separatorIndex >= modelRef.length - 1) {
    return null;
  }
  return modelRef.slice(0, separatorIndex);
}

function removeProviderPrefixFromModelConfig(
  modelCfg: Record<string, unknown>,
  prefix: string,
): boolean {
  let modified = false;

  if (typeof modelCfg.primary === 'string' && modelCfg.primary.startsWith(prefix)) {
    delete modelCfg.primary;
    modified = true;
  }

  if (Array.isArray(modelCfg.fallbacks)) {
    const filtered = (modelCfg.fallbacks as string[]).filter((fallback) => !fallback.startsWith(prefix));
    if (filtered.length !== modelCfg.fallbacks.length) {
      modelCfg.fallbacks = filtered.length > 0 ? filtered : undefined;
      modified = true;
    }
  }

  return modified;
}

function deleteModelConfigIfEmpty(parent: Record<string, unknown>): void {
  const modelCfg = parent.model;
  if (!isPlainRecord(modelCfg)) return;

  const hasPrimary = typeof modelCfg.primary === 'string' && modelCfg.primary.trim();
  const hasFallbacks = Array.isArray(modelCfg.fallbacks) && modelCfg.fallbacks.length > 0;
  if (!hasPrimary && !hasFallbacks) {
    delete parent.model;
  }
}

function removeProviderEntriesFromModelCatalog(
  parent: Record<string, unknown>,
  providerKeys: ReadonlySet<string>,
): boolean {
  const configuredModels = parent.models;
  if (!isPlainRecord(configuredModels)) return false;

  let modified = false;
  for (const modelRef of Object.keys(configuredModels)) {
    const providerKey = getModelRefProviderKey(modelRef);
    if (providerKey && providerKeys.has(providerKey)) {
      delete configuredModels[modelRef];
      modified = true;
    }
  }
  // Keep an explicit empty object when the last entry is removed. OpenClaw
  // treats agents.*.models as a protected map: omitting the field during
  // config.set preserves the previous map, while `models: {}` clears it.
  return modified;
}

function removeProviderEntriesFromAgentModelCatalogs(
  config: Record<string, unknown>,
  providerKeys: ReadonlySet<string>,
): boolean {
  const agents = config.agents;
  if (!isPlainRecord(agents)) return false;

  let modified = false;
  if (isPlainRecord(agents.defaults)
    && removeProviderEntriesFromModelCatalog(agents.defaults, providerKeys)) {
    modified = true;
  }
  for (const entry of listOpenClawAgentEntryRecords(agents)) {
    if (removeProviderEntriesFromModelCatalog(entry, providerKeys)) {
      modified = true;
    }
  }
  return modified;
}

const RUNTIME_GENERATED_PROVIDER_KEY = /^(custom|ollama)-[a-z0-9]+$/i;

function isRuntimeGeneratedProviderKey(providerKey: string): boolean {
  return RUNTIME_GENERATED_PROVIDER_KEY.test(providerKey);
}

function pruneStaleRuntimeModelConfig(
  modelCfg: Record<string, unknown>,
  activeProviders: Set<string>,
): boolean {
  let modified = false;
  const primary = typeof modelCfg.primary === 'string' ? modelCfg.primary.trim() : '';
  if (primary) {
    const providerKey = getModelRefProviderKey(primary);
    if (
      providerKey
      && isRuntimeGeneratedProviderKey(providerKey)
      && !activeProviders.has(providerKey)
    ) {
      delete modelCfg.primary;
      modified = true;
    }
  }

  if (Array.isArray(modelCfg.fallbacks)) {
    const filtered = (modelCfg.fallbacks as string[]).filter((fallback) => {
      const providerKey = getModelRefProviderKey(fallback);
      if (!providerKey) return true;
      if (!isRuntimeGeneratedProviderKey(providerKey)) return true;
      return activeProviders.has(providerKey);
    });
    if (filtered.length !== modelCfg.fallbacks.length) {
      modelCfg.fallbacks = filtered.length > 0 ? filtered : undefined;
      modified = true;
    }
  }

  return modified;
}

/**
 * Drop agent model refs that point at deleted custom/ollama runtime providers.
 * Built-in providers are left intact because they may still resolve via auth/env.
 */
export async function pruneStaleRuntimeAgentModelRefs(
  config: Record<string, unknown>,
  authProfileProviders?: Iterable<string>,
): Promise<boolean> {
  const activeProviders = authProfileProviders
    ? collectActiveProviderIdsFromConfig(config, authProfileProviders)
    : await getActiveOpenClawProviders();
  const agents = config.agents;
  if (!isPlainRecord(agents)) return false;

  let modified = false;

  const agentDefaults = agents.defaults;
  if (isPlainRecord(agentDefaults) && isPlainRecord(agentDefaults.model)) {
    if (pruneStaleRuntimeModelConfig(agentDefaults.model, activeProviders)) {
      deleteModelConfigIfEmpty(agentDefaults);
      modified = true;
    }
  }

  for (const entry of listOpenClawAgentEntryRecords(agents)) {
    if (!isPlainRecord(entry.model)) continue;
    if (pruneStaleRuntimeModelConfig(entry.model, activeProviders)) {
      deleteModelConfigIfEmpty(entry);
      modified = true;
    }
  }

  return modified;
}

export async function removeProviderFromOpenClaw(provider: string): Promise<void> {
  const providerKeysToRemove = expandProviderKeysForDeletion(provider);
  const agentIds = await discoverAgentIds();
  if (agentIds.length === 0) agentIds.push('main');
  let authProfilesModified = false;
  // Commit the authoritative config first. If this fails, sidecar credentials
  // and model registries remain untouched and the caller can safely retry.
  await mutateOpenClawConfig(async (config) => {
      let modified = false;

      // Remove plugin registrations for OAuth providers (e.g. MiniMax).
      if (isOpenClawOAuthPluginProviderKey(provider)) {
        const { canonicalPluginId, stalePluginIds } = getOAuthPluginRegistration(provider);
        if (removePluginRegistrations(config, [canonicalPluginId, ...stalePluginIds])) {
          modified = true;
        }
      }

      // Remove from models.providers
      const models = config.models as Record<string, unknown> | undefined;
      const providers = (models?.providers ?? {}) as Record<string, unknown>;
      if (providers[provider]) {
        delete providers[provider];
        modified = true;
      }

      const auth = (config.auth && typeof config.auth === 'object'
        ? config.auth as Record<string, unknown>
        : null);
      const authProfiles = (
        auth?.profiles && typeof auth.profiles === 'object'
          ? auth.profiles as Record<string, AuthProfileEntry | OAuthProfileEntry>
          : null
      );
      if (authProfiles) {
        // Also clean up raw auth-profile provider keys that map to this provider
        // (e.g. "openai-codex" is stored as-is but maps to "openai" in the UI).
        const providerKeysToClean = new Set(expandProviderKeysForDeletion(provider));
        for (const [profileId, profile] of Object.entries(authProfiles)) {
          if (!providerKeysToClean.has(profile?.provider)) {
            continue;
          }
          delete authProfiles[profileId];
          modified = true;
        }
      }

      // Clean up agent model references that point to the deleted provider.
      // Model refs use the format "providerType/modelId", e.g. "openai/gpt-4".
      // Leaving stale refs causes the Gateway to report "Unknown model" errors.
      const agents = config.agents as Record<string, unknown> | undefined;
      const providerPrefix = `${provider}/`;
      const agentDefaults = (agents?.defaults && typeof agents.defaults === 'object'
        ? agents.defaults as Record<string, unknown>
        : null);
      if (agentDefaults?.model && typeof agentDefaults.model === 'object') {
        const modelCfg = agentDefaults.model as Record<string, unknown>;
        if (removeProviderPrefixFromModelConfig(modelCfg, providerPrefix)) {
          deleteModelConfigIfEmpty(agentDefaults);
          modified = true;
        }
      }

      for (const entry of listOpenClawAgentEntryRecords(agents)) {
        if (!isPlainRecord(entry.model)) continue;
        if (removeProviderPrefixFromModelConfig(entry.model, providerPrefix)) {
          deleteModelConfigIfEmpty(entry);
          modified = true;
        }
      }

      if (modified) {
        normalizeAgentsDefaultsCompactionMode(config);
      }
  });

  // Keep model-catalog removal in its own transaction. The running Gateway can
  // normalize provider deletion independently, so verify the latest snapshot
  // after that commit instead of relying on both removals landing together.
  const providerKeySet = new Set(providerKeysToRemove);
  await mutateOpenClawConfig((config) => {
    if (removeProviderEntriesFromAgentModelCatalogs(config, providerKeySet)) {
      normalizeAgentsDefaultsCompactionMode(config);
    }
  });

  // Remove the provider from each per-agent model registry used by pi-ai.
  for (const id of agentIds) {
    const modelsPath = join(homedir(), '.openclaw', 'agents', id, 'agent', 'models.json');
    if (!(await fileExists(modelsPath))) continue;
    const raw = await readFile(modelsPath, 'utf-8');
    const data = JSON.parse(raw) as Record<string, unknown>;
    const providers = data.providers as Record<string, unknown> | undefined;
    if (providers && providers[provider]) {
      delete providers[provider];
      await writeFile(modelsPath, JSON.stringify(data, null, 2), 'utf-8');
      console.log(`Removed models.json entry for provider "${provider}" (agent "${id}")`);
    }
  }

  // Remove auth entries whose raw provider maps to this UI provider key
  // (for example "openai-codex" -> "openai"). Keep this last so every
  // successful auth batch can immediately refresh the running snapshot.
  let authWriteError: unknown;
  try {
    for (const id of agentIds) {
      const store = await readAuthProfiles(id);
      let storeModified = false;
      for (const key of providerKeysToRemove) {
        if (removeProfilesForProvider(store, key)) {
          storeModified = true;
        }
      }
      if (storeModified) {
        await writeAuthProfiles(store, id);
        authProfilesModified = true;
      }
    }
  } catch (error) {
    authWriteError = error;
  }
  if (authProfilesModified) {
    try {
      await reloadOpenClawSecretsIfRunning();
    } catch (reloadError) {
      if (authWriteError) {
        throw new AggregateError(
          [authWriteError, reloadError],
          `Failed to remove provider "${provider}" auth profiles and refresh OpenClaw secrets`,
          { cause: reloadError },
        );
      }
      throw reloadError;
    }
  }
  if (authWriteError) {
    throw authWriteError;
  }
}

/**
 * Self-heal helper: walk `models.providers.*` in openclaw.json and remove
 * any entry whose `api` field is not in the OpenClaw allow-list.
 *
 * Used opportunistically when the user switches default provider, so that
 * a legacy invalid entry (e.g. the historical `models.providers.openrouter
 * = { api: 'openrouter', ... }` bug) cannot keep the Gateway in
 * Invalid-config -> restart-loop hell on the next reload/restart.
 *
 * Returns the list of pruned provider keys for logging.
 */
function repairLegacyApiProtocolEntriesInConfig(config: Record<string, unknown>): string[] {
  const migrated: string[] = [];
  const models = (config.models || {}) as Record<string, unknown>;
  const providers = (models.providers || {}) as Record<string, unknown>;

  for (const [key, entry] of Object.entries(providers)) {
    if (!isPlainRecord(entry)) continue;
    const entryObj = entry as Record<string, unknown>;
    const api = entryObj.api;
    const normalized = normalizeOpenClawApiProtocol(api);
    if (normalized && normalized !== api) {
      entryObj.api = normalized;
      migrated.push(key);
    }
  }

  return migrated;
}

/** ChatGPT/Codex OAuth must not use the Platform API base URL. */
export const OPENAI_CODEX_OAUTH_BASE_URL = 'https://chatgpt.com/backend-api/codex';

function isOpenAiPlatformBaseUrl(baseUrl: unknown): boolean {
  if (typeof baseUrl !== 'string') return false;
  return /^https?:\/\/api\.openai\.com(?:\/v1)?\/?$/i.test(baseUrl.trim());
}

function resolveOpenAiCodexOAuthBaseUrl(baseUrl: string, api: string): string {
  if (normalizeOpenClawApiProtocol(api) !== 'openai-chatgpt-responses') {
    return baseUrl;
  }
  if (isOpenAiPlatformBaseUrl(baseUrl)) {
    return OPENAI_CODEX_OAUTH_BASE_URL;
  }
  return baseUrl;
}

function repairOpenAiCodexOAuthProviderEntriesInConfig(config: Record<string, unknown>): string[] {
  const repaired: string[] = [];
  const models = (config.models || {}) as Record<string, unknown>;
  const providers = (models.providers || {}) as Record<string, unknown>;

  for (const [key, entry] of Object.entries(providers)) {
    if (!isPlainRecord(entry)) continue;
    const entryObj = entry as Record<string, unknown>;
    const api = normalizeOpenClawApiProtocol(entryObj.api);
    if (api !== 'openai-chatgpt-responses') continue;
    if (!isOpenAiPlatformBaseUrl(entryObj.baseUrl)) continue;
    entryObj.baseUrl = OPENAI_CODEX_OAUTH_BASE_URL;
    repaired.push(key);
  }

  return repaired;
}

function rewriteOpenAiCodexModelRef(modelRef: unknown): string | undefined {
  if (typeof modelRef !== 'string') return undefined;
  return modelRef.replace(/^openai-codex\//, 'openai/');
}

/** Move legacy OAuth runtime config from `openai-codex` to canonical `openai`. */
function migrateOpenAiCodexOAuthRuntimeToOpenAiInConfig(config: Record<string, unknown>): string[] {
  const migrated: string[] = [];
  const models = (config.models || {}) as Record<string, unknown>;
  const providers = (models.providers || {}) as Record<string, unknown>;
  const codexEntry = providers['openai-codex'];

  if (isPlainRecord(codexEntry)) {
    const codexApi = normalizeOpenClawApiProtocol(codexEntry.api);
    if (codexApi === 'openai-chatgpt-responses') {
      const existingOpenAi = isPlainRecord(providers.openai) ? providers.openai as Record<string, unknown> : {};
      providers.openai = {
        ...existingOpenAi,
        ...codexEntry,
        baseUrl: OPENAI_CODEX_OAUTH_BASE_URL,
        api: 'openai-chatgpt-responses',
        agentRuntime: isPlainRecord(existingOpenAi.agentRuntime)
          ? existingOpenAi.agentRuntime
          : { id: 'pi' },
      };
      delete providers['openai-codex'];
      migrated.push('openai-codex->openai');
    }
  }

  const agents = (config.agents || {}) as Record<string, unknown>;
  const defaults = (agents.defaults || {}) as Record<string, unknown>;
  const modelDefaults = (defaults.model || {}) as Record<string, unknown>;
  const primary = rewriteOpenAiCodexModelRef(modelDefaults.primary);
  if (primary && primary !== modelDefaults.primary) {
    modelDefaults.primary = primary;
    migrated.push('default-model-ref');
  }
  if (Array.isArray(modelDefaults.fallbacks)) {
    const fallbacks = modelDefaults.fallbacks as unknown[];
    const nextFallbacks = fallbacks.map((fallback) => rewriteOpenAiCodexModelRef(fallback) ?? fallback);
    if (nextFallbacks.some((fallback, index) => fallback !== fallbacks[index])) {
      modelDefaults.fallbacks = nextFallbacks;
      migrated.push('default-model-fallbacks');
    }
  }
  if (migrated.length > 0) {
    defaults.model = modelDefaults;
    agents.defaults = defaults;
    config.agents = agents;
    models.providers = providers;
    config.models = models;
  }

  return migrated;
}

export async function pruneInvalidApiProviderEntries(): Promise<string[]> {
  const removed: string[] = [];
  await mutateOpenClawConfig((config) => {
    removed.length = 0;
    const models = (config.models || {}) as Record<string, unknown>;
    const providers = (models.providers || {}) as Record<string, unknown>;
    let modified = false;

    const migrated = repairLegacyApiProtocolEntriesInConfig(config);
    if (migrated.length > 0) {
      modified = true;
    }

    const repairedCodexBaseUrls = repairOpenAiCodexOAuthProviderEntriesInConfig(config);
    if (repairedCodexBaseUrls.length > 0) {
      modified = true;
    }

    const migratedCodexRuntime = migrateOpenAiCodexOAuthRuntimeToOpenAiInConfig(config);
    if (migratedCodexRuntime.length > 0) {
      modified = true;
    }

    for (const [key, entry] of Object.entries(providers)) {
      const api = isPlainRecord(entry) ? (entry as Record<string, unknown>).api : undefined;
      if (!normalizeOpenClawApiProtocol(api)) {
        delete providers[key];
        removed.push(key);
        modified = true;
      }
    }

    if (modified) {
      models.providers = providers;
      config.models = models;
      normalizeAgentsDefaultsCompactionMode(config);
    }
  });
  return removed;
}

/**
 * Build environment variables object with all stored API keys
 * for passing to the Gateway process
 */
export function buildProviderEnvVars(providers: Array<{ type: string; apiKey: string }>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const { type, apiKey } of providers) {
    const envVar = getProviderEnvVar(type);
    if (envVar && apiKey) {
      env[envVar] = apiKey;
    }
  }
  return env;
}

/**
 * Update the OpenClaw config to use the given provider and model
 * Writes to ~/.openclaw/openclaw.json
 */
export async function setOpenClawDefaultModel(
  provider: string,
  modelOverride?: string,
  fallbackModels?: string[]
): Promise<void> {
  await mutateOpenClawConfig((config) => {
    ensureMoonshotKimiWebSearchCnBaseUrl(config, provider);

    const model = normalizeModelRef(provider, modelOverride);
    if (!model) {
      console.warn(`No default model mapping for provider "${provider}"`);
      return;
    }

    const modelId = extractModelId(provider, model);

    // Set the default model for the agents
    const agents = (config.agents || {}) as Record<string, unknown>;
    const defaults = (agents.defaults || {}) as Record<string, unknown>;
    const priorModel = defaults.model;
    const priorFallbacks = isPlainRecord(priorModel) && Array.isArray(priorModel.fallbacks) ? priorModel.fallbacks.filter((ref): ref is string => typeof ref === 'string') : [];
    const effectiveFallbacks = fallbackModels ?? priorFallbacks;
    const fallbackModelIds = extractFallbackModelIds(provider, effectiveFallbacks);
    defaults.model = {
      ...(isPlainRecord(priorModel) ? priorModel : {}),
      primary: model,
      fallbacks: effectiveFallbacks,
    };
    agents.defaults = defaults;
    config.agents = agents;

    // Configure models.providers for providers that need explicit registration.
    const providerCfg = getProviderConfig(provider);
    if (providerCfg) {
      assertValidApiProtocol(providerCfg.api, provider);
      upsertOpenClawProviderEntry(config, provider, {
        baseUrl: providerCfg.baseUrl,
        api: providerCfg.api,
        apiKeyEnv: providerCfg.apiKeyEnv,
        headers: providerCfg.headers,
        modelIds: [modelId, ...fallbackModelIds],
        includeRegistryModels: true,
        mergeExistingModels: true,
        inferRuntimeModelInputs: true,
      });
      console.log(`Configured models.providers.${provider} with baseUrl=${providerCfg.baseUrl}, model=${modelId}`);
    } else if (provider === 'openai-codex') {
      // Legacy runtime key: OpenClaw Codex hooks only apply to canonical `openai`.
      const oauthModel = model.replace(/^openai-codex\//, 'openai/');
      const oauthFallbacks = effectiveFallbacks.map((fallback) => fallback.replace(/^openai-codex\//, 'openai/'));
      defaults.model = {
        ...(isPlainRecord(priorModel) ? priorModel : {}),
        primary: oauthModel,
        fallbacks: oauthFallbacks,
      };
      agents.defaults = defaults;
      config.agents = agents;

      upsertOpenClawProviderEntry(config, 'openai', {
        baseUrl: OPENAI_CODEX_OAUTH_PROVIDER_CONFIG.baseUrl,
        api: OPENAI_CODEX_OAUTH_PROVIDER_CONFIG.api,
        modelIds: [modelId, ...fallbackModelIds],
        mergeExistingModels: true,
      });
      const modelsConfig = (config.models || {}) as Record<string, unknown>;
      const providerEntries = (modelsConfig.providers || {}) as Record<string, unknown>;
      if (providerEntries['openai-codex']) {
        delete providerEntries['openai-codex'];
        modelsConfig.providers = providerEntries;
        config.models = modelsConfig;
      }
      console.log(
        `Configured models.providers.openai for OAuth (api=${OPENAI_CODEX_OAUTH_PROVIDER_CONFIG.api})`,
      );
    } else {
      // Built-in provider: remove any stale models.providers entry
      const models = (config.models || {}) as Record<string, unknown>;
      const providers = (models.providers || {}) as Record<string, unknown>;
      if (providers[provider]) {
        delete providers[provider];
        console.log(`Removed stale models.providers.${provider} (built-in provider)`);
        models.providers = providers;
        config.models = models;
      }
    }

    // Ensure gateway mode is set
    const gateway = (config.gateway || {}) as Record<string, unknown>;
    if (!gateway.mode) gateway.mode = 'local';
    config.gateway = gateway;

    normalizeAgentsDefaultsCompactionMode(config);
    console.log(`Set OpenClaw default model to "${model}" for provider "${provider}"`);
  });
}

export interface ServiceFallbackEdit {
  previous: string[];
  next: string[];
}

interface RuntimeProviderConfigOverride {
  fallbackEdit?: ServiceFallbackEdit;
  baseUrl?: string;
  api?: string;
  apiKeyEnv?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
}

type ProviderEntryBuildOptions = {
  baseUrl: string;
  api: string;
  apiKeyEnv?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  request?: Record<string, unknown>;
  modelIds?: string[];
  includeRegistryModels?: boolean;
  mergeExistingModels?: boolean;
  inferRuntimeModelInputs?: boolean;
};

function normalizeModelRef(provider: string, modelOverride?: string): string | undefined {
  const rawModel = modelOverride || getProviderDefaultModel(provider);
  if (!rawModel) return undefined;
  return rawModel.startsWith(`${provider}/`) ? rawModel : `${provider}/${rawModel}`;
}

function extractModelId(provider: string, modelRef: string): string {
  return modelRef.startsWith(`${provider}/`) ? modelRef.slice(provider.length + 1) : modelRef;
}

function extractFallbackModelIds(provider: string, fallbackModels: string[]): string[] {
  return fallbackModels
    .filter((fallback) => fallback.startsWith(`${provider}/`))
    .map((fallback) => fallback.slice(provider.length + 1));
}

function mergeProviderModels(
  ...groups: Array<Array<Record<string, unknown>>>
): Array<Record<string, unknown>> {
  const merged: Array<Record<string, unknown>> = [];
  const indexes = new Map<string, number>();

  // Groups are ordered from lowest to highest priority. This lets registry and
  // inferred metadata fill gaps without replacing values explicitly persisted
  // in the user's existing OpenClaw model row.
  for (const group of groups) {
    for (const item of group) {
      const id = typeof item?.id === 'string' ? item.id : '';
      if (!id) continue;

      const existingIndex = indexes.get(id);
      if (existingIndex === undefined) {
        indexes.set(id, merged.length);
        merged.push({ ...item });
        continue;
      }

      const next = { ...merged[existingIndex], ...item };
      if (Object.hasOwn(item, 'contextTokens') && !Object.hasOwn(item, 'contextWindow')) {
        delete next.contextWindow;
      } else if (Object.hasOwn(item, 'contextWindow') && !Object.hasOwn(item, 'contextTokens')) {
        delete next.contextTokens;
      }
      merged[existingIndex] = next;
    }
  }
  return merged;
}

// Older Astra rows also copied the provider API. A previous GPT route must
// not mask a switch between API key and ChatGPT subscription transports.
function clearGptRouteOnProtocolChange(
  models: Record<string, unknown>[],
  previousApi: unknown,
  nextApi: string | undefined,
): void {
  if (!nextApi || nextApi === previousApi) return;
  const previousRoute = previousApi === 'openai-completions' ? 'openai-responses' : previousApi;
  if (previousRoute !== 'openai-responses' && previousRoute !== 'openai-chatgpt-responses') return;
  for (const model of models) {
    if (model?.api === previousRoute && typeof model.id === 'string' && isGptModel(model.id)) {
      delete model.api;
    }
  }
}

function hasConfiguredReasoningEffort(params: Record<string, unknown>): boolean {
  const candidates = [params, params.extra_body, params.extraBody];
  return candidates.some((candidate) => (
    isPlainRecord(candidate)
      && (Object.hasOwn(candidate, 'reasoning_effort') || Object.hasOwn(candidate, 'reasoningEffort'))
  ));
}

function ensureCustomAstraCompletionsReasoningEffort(
  config: Record<string, unknown>,
  provider: string,
  api: string | undefined,
  modelIds: string[],
): boolean {
  if (!provider.startsWith('custom-') || api !== 'openai-completions') return false;

  const astraModelIds = modelIds.filter((modelId) => /astra/i.test(modelId) && !isGptModel(modelId));
  if (astraModelIds.length === 0) return false;

  const agents = isPlainRecord(config.agents) ? config.agents : {};
  const defaults = isPlainRecord(agents.defaults) ? agents.defaults : {};
  const defaultParams = isPlainRecord(defaults.params) ? defaults.params : {};
  const hasDefaultReasoningEffort = hasConfiguredReasoningEffort(defaultParams);

  const configuredModels = isPlainRecord(defaults.models) ? defaults.models : {};
  let modified = false;
  for (const modelId of astraModelIds) {
    const modelRef = `${provider}/${modelId}`;
    const model = isPlainRecord(configuredModels[modelRef]) ? configuredModels[modelRef] : {};
    const params = isPlainRecord(model.params) ? model.params : {};
    const extraBody = isPlainRecord(params.extra_body)
      ? params.extra_body
      : (isPlainRecord(params.extraBody) ? params.extraBody : {});
    const hasLegacyNone = extraBody.reasoning_effort === 'none';
    if (!hasLegacyNone
      && (hasDefaultReasoningEffort || hasConfiguredReasoningEffort(params))) continue;

    configuredModels[modelRef] = {
      ...model,
      params: {
        ...params,
        extra_body: {
          ...extraBody,
          reasoning_effort: 'low',
        },
      },
    };
    modified = true;
  }

  if (modified) {
    defaults.models = configuredModels;
    agents.defaults = defaults;
    config.agents = agents;
  }
  return modified;
}

/**
 * OpenClaw 2026.5+ requires a positive `maxTokens` on each model (and can
 * fall back to provider-level `maxTokens`) when `api` is `anthropic-messages`.
 * ClawX-written entries historically only included `{ id, name }`.
 *
 * Generic Anthropic-compatible providers should not be capped at 8k by
 * default: OpenClaw's native Anthropic transport caps default requests at 32k
 * (`min(model.maxTokens, 32000)`), while high-output providers such as MiniMax
 * M2.7 advertise a larger catalog limit.
 */
export const ANTHROPIC_MESSAGES_DEFAULT_MAX_TOKENS = 32768;
export const MINIMAX_M27_MAX_TOKENS = 131072;

function resolvePositiveMaxTokens(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  const floored = Math.floor(value);
  return floored > 0 ? floored : undefined;
}

function isMiniMaxM27AnthropicEntry(
  providerKey: string | undefined,
  entry: Record<string, unknown> | undefined,
  model: Record<string, unknown> | undefined,
): boolean {
  const normalizedProvider = (providerKey || '').toLowerCase();
  if (normalizedProvider === 'minimax' || normalizedProvider.startsWith('minimax-portal')) {
    return true;
  }

  const baseUrl = typeof entry?.baseUrl === 'string' ? entry.baseUrl.toLowerCase() : '';
  if (baseUrl.includes('api.minimax.io') || baseUrl.includes('api.minimaxi.com')) {
    return true;
  }

  const modelId = typeof model?.id === 'string' ? model.id.toLowerCase() : '';
  return modelId === 'minimax-m2.7' || modelId === 'minimax-m2.7-highspeed';
}

function resolveAnthropicMessagesDefaultMaxTokens(
  providerKey?: string,
  entry?: Record<string, unknown>,
  model?: Record<string, unknown>,
): number {
  if (isMiniMaxM27AnthropicEntry(providerKey, entry, model)) {
    return MINIMAX_M27_MAX_TOKENS;
  }
  return ANTHROPIC_MESSAGES_DEFAULT_MAX_TOKENS;
}

function ensureAnthropicMessagesModelEntry(
  model: Record<string, unknown>,
  providerKey?: string,
  entry?: Record<string, unknown>,
): Record<string, unknown> {
  const resolved = resolvePositiveMaxTokens(model.maxTokens);
  if (resolved !== undefined) {
    if (model.maxTokens === resolved) {
      return model;
    }
    return { ...model, maxTokens: resolved };
  }
  return { ...model, maxTokens: resolveAnthropicMessagesDefaultMaxTokens(providerKey, entry, model) };
}

function resolveAnthropicMessagesProviderDefaultMaxTokens(
  providerKey: string | undefined,
  entry: Record<string, unknown>,
): number {
  if (Array.isArray(entry.models)) {
    const modelDefaults = entry.models
      .filter(isPlainRecord)
      .map((model) => resolveAnthropicMessagesDefaultMaxTokens(providerKey, entry, model));
    if (modelDefaults.length > 0) {
      return Math.max(...modelDefaults);
    }
  }
  return resolveAnthropicMessagesDefaultMaxTokens(providerKey, entry);
}

/**
 * Ensure `models.providers.*` entries using `anthropic-messages` include the
 * token limits OpenClaw's transport layer requires. Returns whether `entry`
 * was modified.
 */
function ensureAnthropicMessagesProviderDefaults(
  entry: Record<string, unknown>,
  providerKey?: string,
): boolean {
  if (entry.api !== 'anthropic-messages') {
    return false;
  }

  let modified = false;

  if (resolvePositiveMaxTokens(entry.maxTokens) === undefined) {
    entry.maxTokens = resolveAnthropicMessagesProviderDefaultMaxTokens(providerKey, entry);
    modified = true;
  }

  if (Array.isArray(entry.models)) {
    const nextModels = (entry.models as Array<Record<string, unknown>>).map((model) => {
      if (!isPlainRecord(model)) {
        return model;
      }
      const next = ensureAnthropicMessagesModelEntry(model, providerKey, entry);
      if (next !== model) {
        modified = true;
      }
      return next;
    });
    entry.models = nextModels;
  }

  return modified;
}

function healAnthropicMessagesMaxTokensInConfig(config: Record<string, unknown>): boolean {
  const models = (config.models || {}) as Record<string, unknown>;
  const providers = (models.providers || {}) as Record<string, unknown>;
  let modified = false;

  for (const [providerKey, entry] of Object.entries(providers)) {
    if (!isPlainRecord(entry)) {
      continue;
    }
    if (ensureAnthropicMessagesProviderDefaults(entry, providerKey)) {
      providers[providerKey] = entry;
      modified = true;
      console.log(
        `[openclaw-auth] Ensured anthropic-messages maxTokens defaults for models.providers.${providerKey}`,
      );
    }
  }

  if (modified) {
    models.providers = providers;
    config.models = models;
  }

  return modified;
}

/**
 * Self-heal helper: walk `models.providers.*` and ensure every
 * `anthropic-messages` entry (and its model rows) has a positive `maxTokens`.
 */
export async function ensureAnthropicMessagesModelMaxTokens(): Promise<string[]> {
  const healed: string[] = [];
  await mutateOpenClawConfig((config) => {
    healed.length = 0;
    const models = (config.models || {}) as Record<string, unknown>;
    const providers = (models.providers || {}) as Record<string, unknown>;
    let modified = false;

    for (const [providerKey, entry] of Object.entries(providers)) {
      if (!isPlainRecord(entry)) {
        continue;
      }
      if (ensureAnthropicMessagesProviderDefaults(entry, providerKey)) {
        providers[providerKey] = entry;
        healed.push(providerKey);
        modified = true;
      }
    }

    if (modified) {
      models.providers = providers;
      config.models = models;
      normalizeAgentsDefaultsCompactionMode(config);
    }
  });
  return healed;
}

/**
 * Map of OpenClaw `models.providers.*` keys that must be pinned to a specific
 * embedded agent harness so that OpenClaw's auto-routing policy does not
 * dispatch the chat to an externally-bundled harness plugin that may not be
 * installed.
 *
 * OpenClaw 2026.5+ auto-routes OpenAI providers (`openai`, `openai-codex`) to the
 * external `codex` agent harness, which expects a separate codex plugin install.
 * The bundled OpenClaw distribution ClawX ships does not register that harness,
 * so without pinning both keys chat fails with
 * `Requested agent harness "codex" is not registered.`
 */
const OPENCLAW_PROVIDER_PINNED_AGENT_RUNTIME: Record<string, string> = {
  openai: 'pi',
  'openai-codex': 'pi',
};

/** Runtime models.providers entry for OpenAI Codex OAuth accounts. */
export const OPENAI_CODEX_OAUTH_PROVIDER_CONFIG = {
  baseUrl: OPENAI_CODEX_OAUTH_BASE_URL,
  api: 'openai-chatgpt-responses' as const,
};

function applyPinnedAgentRuntime(
  provider: string,
  nextProvider: Record<string, unknown>,
): void {
  const pinnedRuntimeId = OPENCLAW_PROVIDER_PINNED_AGENT_RUNTIME[provider];
  if (!pinnedRuntimeId) return;

  const existing = nextProvider.agentRuntime;
  if (isPlainRecord(existing) && typeof existing.id === 'string' && existing.id.trim()) {
    return;
  }
  nextProvider.agentRuntime = { id: pinnedRuntimeId };
}

function applyOpenClawProviderAgentRuntimePinsToConfig(config: Record<string, unknown>): string[] {
  const models = (config.models || {}) as Record<string, unknown>;
  const providers = (models.providers || {}) as Record<string, unknown>;
  const pinned: string[] = [];

  for (const provider of Object.keys(OPENCLAW_PROVIDER_PINNED_AGENT_RUNTIME)) {
    const entry = providers[provider];
    if (!isPlainRecord(entry)) continue;
    const before = entry.agentRuntime;
    applyPinnedAgentRuntime(provider, entry);
    const after = entry.agentRuntime;
    if (before !== after) {
      providers[provider] = entry;
      pinned.push(provider);
    }
  }

  if (pinned.length > 0) {
    models.providers = providers;
    config.models = models;
  }

  return pinned;
}

function upsertOpenClawProviderEntry(
  config: Record<string, unknown>,
  provider: string,
  options: ProviderEntryBuildOptions,
): void {
  assertValidApiProtocol(options.api, provider);
  const models = (config.models || {}) as Record<string, unknown>;
  const providers = (models.providers || {}) as Record<string, unknown>;
  const removedLegacyMoonshot = removeLegacyMoonshotProviderEntry(provider, providers);
  const existingProvider = (
    providers[provider] && typeof providers[provider] === 'object'
      ? (providers[provider] as Record<string, unknown>)
      : {}
  );

  const existingModels = options.mergeExistingModels && Array.isArray(existingProvider.models)
    ? (existingProvider.models as Array<Record<string, unknown>>)
    : [];
  clearGptRouteOnProtocolChange(existingModels, existingProvider.api, options.api);
  const registryModels = options.includeRegistryModels
    ? ((getProviderConfig(provider)?.models ?? []).map((m) => ({ ...m })) as Array<Record<string, unknown>>)
    : [];
  const registeredProvider = getProviderConfig(provider);
  const runtimeModels = (options.modelIds ?? []).map((id) => {
    const registeredModel = registeredProvider?.models?.find((model) => model.id === id);
    const hasRegisteredContext = typeof registeredModel?.contextTokens === 'number'
      || typeof registeredModel?.contextWindow === 'number';
    const inferredContextWindow = registeredProvider && !hasRegisteredContext
      ? inferKnownModelContextWindow(id, { providerKey: provider, apiProtocol: options.api })
      : undefined;

    return {
      ...(registeredModel ? { ...registeredModel } : {}),
      id,
      name: registeredModel?.name ?? id,
      ...(options.inferRuntimeModelInputs && !registeredModel?.input
        ? { input: inferCustomModelInputModalities(id) }
        : {}),
      ...(inferredContextWindow === undefined ? {} : { contextWindow: inferredContextWindow }),
    };
  });
  // Keep the established row ordering while reapplying persisted rows last so
  // explicit user metadata wins over registry defaults and inferred values.
  let mergedModels = mergeProviderModels(
    registryModels,
    existingModels,
    runtimeModels,
    existingModels,
  );
  if (options.inferRuntimeModelInputs) {
    mergedModels = mergedModels.map((model) => ({
      ...model,
      input: model.input ?? inferCustomModelInputModalities(String(model.id)),
    }));
  }
  if (options.api === 'anthropic-messages') {
    mergedModels = mergedModels.map((model) => ensureAnthropicMessagesModelEntry(model, provider, existingProvider));
  }

  const nextProvider: Record<string, unknown> = {
    ...existingProvider,
    baseUrl: resolveOpenAiCodexOAuthBaseUrl(options.baseUrl, options.api),
    api: options.api,
    models: mergedModels,
  };
  if (options.api === 'anthropic-messages') {
    ensureAnthropicMessagesProviderDefaults(nextProvider, provider);
  }
  if (options.apiKeyEnv) nextProvider.apiKey = options.apiKeyEnv;
  if (options.headers !== undefined) {
    if (Object.keys(options.headers).length > 0) {
      nextProvider.headers = options.headers;
    } else {
      delete nextProvider.headers;
    }
  }
  if (options.authHeader !== undefined) {
    nextProvider.authHeader = options.authHeader;
  } else {
    delete nextProvider.authHeader;
  }
  if (options.request !== undefined) {
    if (Object.keys(options.request).length > 0) {
      nextProvider.request = options.request;
    } else {
      delete nextProvider.request;
    }
  }
  applyPinnedAgentRuntime(provider, nextProvider);

  providers[provider] = nextProvider;
  models.providers = providers;
  config.models = models;
  ensureCustomAstraCompletionsReasoningEffort(
    config,
    provider,
    options.api,
    mergedModels.flatMap((model) => typeof model.id === 'string' ? [model.id] : []),
  );

  if (removedLegacyMoonshot) {
    console.log('Removed legacy models.providers.moonshot alias entry');
  }
}

/**
 * Self-heal helper: walk `models.providers.*` in openclaw.json and, for any
 * entry whose key is in {@link OPENCLAW_PROVIDER_PINNED_AGENT_RUNTIME} but
 * lacks an `agentRuntime.id`, write the pinned runtime id in place.
 *
 * Mirrors {@link pruneInvalidApiProviderEntries} — invoked opportunistically
 * before a default-provider switch so that pre-existing on-disk entries
 * (written by earlier ClawX builds that did not pin the runtime) get
 * repaired before the next Gateway reload picks them up. Without this, users
 * who upgrade ClawX while still pointing at an OpenAI provider would keep
 * hitting `Requested agent harness "codex" is not registered.` until they
 * re-saved the provider manually.
 *
 * Returns the list of provider keys that received a runtime pin, for logging.
 */
export async function ensureOpenClawProviderAgentRuntimePins(): Promise<string[]> {
  let pinned: string[] = [];
  await mutateOpenClawConfig((config) => {
    pinned = applyOpenClawProviderAgentRuntimePinsToConfig(config);

    if (pinned.length > 0) {
      normalizeAgentsDefaultsCompactionMode(config);
    }
  });
  return pinned;
}

function removeLegacyMoonshotProviderEntry(
  _provider: string,
  _providers: Record<string, unknown>
): boolean {
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function removeLegacyMoonshotKimiSearchConfig(config: Record<string, unknown>): boolean {
  if (!isPlainRecord(config.tools) || !isPlainRecord(config.tools.web) || !isPlainRecord(config.tools.web.search)) {
    return false;
  }
  const tools = config.tools as Record<string, unknown>;
  const web = tools.web as Record<string, unknown>;
  const search = web.search as Record<string, unknown>;
  if (!search || !('kimi' in search)) return false;

  delete search.kimi;
  if (Object.keys(search).length === 0) {
    delete web.search;
  }
  if (Object.keys(web).length === 0) {
    delete tools.web;
  }
  if (Object.keys(tools).length === 0) {
    delete config.tools;
  }
  return true;
}

function upsertMoonshotWebSearchConfig(
  config: Record<string, unknown>,
  providerKey: string,
  baseUrl: string,
  legacyKimi?: Record<string, unknown>,
): void {
  const plugins = isPlainRecord(config.plugins)
    ? config.plugins
    : (Array.isArray(config.plugins) ? { load: [...config.plugins] } : {});
  const entries = isPlainRecord(plugins.entries) ? plugins.entries : {};
  const moonshot = isPlainRecord(entries[providerKey])
    ? entries[providerKey] as Record<string, unknown>
    : {};
  const moonshotConfig = isPlainRecord(moonshot.config) ? moonshot.config as Record<string, unknown> : {};
  const currentWebSearch = isPlainRecord(moonshotConfig.webSearch)
    ? moonshotConfig.webSearch as Record<string, unknown>
    : {};

  const nextWebSearch = { ...(legacyKimi || {}), ...currentWebSearch };
  delete nextWebSearch.apiKey;
  nextWebSearch.baseUrl = baseUrl;

  moonshotConfig.webSearch = nextWebSearch;
  moonshot.config = moonshotConfig;
  entries[providerKey] = moonshot;
  plugins.entries = entries;
  config.plugins = plugins;
}

function ensureMoonshotKimiWebSearchCnBaseUrl(config: Record<string, unknown>, provider: string): void {
  if (provider === OPENCLAW_PROVIDER_KEY_MOONSHOT) {
    const tools = isPlainRecord(config.tools) ? config.tools : null;
    const web = tools && isPlainRecord(tools.web) ? tools.web : null;
    const search = web && isPlainRecord(web.search) ? web.search : null;
    const legacyKimi = search && isPlainRecord(search.kimi) ? search.kimi : undefined;

    upsertMoonshotWebSearchConfig(config, OPENCLAW_PROVIDER_KEY_MOONSHOT, 'https://api.moonshot.cn/v1', legacyKimi);
    removeLegacyMoonshotKimiSearchConfig(config);
  } else if (provider === OPENCLAW_PROVIDER_KEY_MOONSHOT_GLOBAL) {
    upsertMoonshotWebSearchConfig(config, OPENCLAW_PROVIDER_KEY_MOONSHOT_GLOBAL, 'https://api.moonshot.ai/v1');
  }
}

function requireFallbackOwner(config: Record<string, unknown>, provider: string) {
  const agents = isPlainRecord(config.agents) ? config.agents : undefined;
  const defaults = isPlainRecord(agents?.defaults) ? agents.defaults : undefined;
  const model = defaults?.model;
  const primary = isPlainRecord(model) ? model.primary : model;
  if (!defaults || typeof primary !== 'string' || !primary.trim().startsWith(`${provider}/`)) {
    throw new Error('FALLBACK_SCOPE_CHANGED');
  }
  return { defaults, model, primary };
}

/** Read-only preflight. The native transaction repeats this check on every attempt. */
export async function checkProviderFallbackOwner(provider: string): Promise<void> {
  requireFallbackOwner(await readOpenClawJson(), provider);
}

/**
 * Register or update a provider's configuration in openclaw.json
 * without changing the current default model.
 */
export async function syncProviderConfigToOpenClaw(
  provider: string,
  modelId: string | undefined,
  override: RuntimeProviderConfigOverride
): Promise<void> {
  await mutateOpenClawConfig((config) => {
    ensureMoonshotKimiWebSearchCnBaseUrl(config, provider);

    const edit = override.fallbackEdit;
    if (edit) {
      const { defaults, model, primary } = requireFallbackOwner(config, provider);
      // The service editor owns only the references it previously saved. Keep
      // native entries that have no representation in this account's settings.
      const existing = isPlainRecord(model) && Array.isArray(model.fallbacks) ? model.fallbacks : [];
      const unmanaged = existing.filter(ref => !edit.previous.includes(ref) && !edit.next.includes(ref));
      defaults.model = {
        ...(isPlainRecord(model) ? model : { primary }),
        fallbacks: [...edit.next, ...unmanaged],
      };
    }

    if (override.baseUrl && override.api) {
      assertValidApiProtocol(override.api, provider);
      upsertOpenClawProviderEntry(config, provider, {
        baseUrl: override.baseUrl,
        api: override.api,
        apiKeyEnv: override.apiKeyEnv,
        headers: override.headers,
        authHeader: override.authHeader,
        modelIds: [...(modelId ? [modelId] : []), ...extractFallbackModelIds(provider, edit?.next ?? [])],
        mergeExistingModels: true,
        inferRuntimeModelInputs: true,
      });
    }

    // Ensure extension is enabled for oauth providers to prevent gateway wiping config
    if (isOpenClawOAuthPluginProviderKey(provider)) {
      ensureOAuthPluginEnabled(config, provider);
    }

    normalizeAgentsDefaultsCompactionMode(config);
  });
}

export const OFFICIAL_OPENAI_API_BASE_URL = 'https://api.openai.com/v1';

function normalizeOpenAiRelayBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('OpenAI-compatible relay base URL is required');
  }
  if (trimmed.endsWith('/v1')) {
    return trimmed;
  }
  return `${trimmed}/v1`;
}

function readModelsProvider(config: Record<string, unknown>, providerKey: string): Record<string, unknown> | null {
  const models = config.models;
  if (!models || typeof models !== 'object') {
    return null;
  }
  const providers = (models as Record<string, unknown>).providers;
  if (!providers || typeof providers !== 'object') {
    return null;
  }
  const provider = (providers as Record<string, unknown>)[providerKey];
  if (!provider || typeof provider !== 'object') {
    return null;
  }
  return provider as Record<string, unknown>;
}

function readModelsProvidersOpenAi(config: Record<string, unknown>): Record<string, unknown> | null {
  return readModelsProvider(config, 'openai');
}

function ensurePluginRegistrationEnabled(config: Record<string, unknown>, pluginId: string): void {
  const plugins = isPlainRecord(config.plugins)
    ? config.plugins
    : (Array.isArray(config.plugins) ? { load: [...config.plugins] } : {});
  const entries = isPlainRecord(plugins.entries) ? plugins.entries : {};
  const entry = isPlainRecord(entries[pluginId]) ? entries[pluginId] as Record<string, unknown> : {};
  entry.enabled = true;
  entries[pluginId] = entry;
  plugins.entries = entries;

  if (Array.isArray(plugins.allow)) {
    const allow = (plugins.allow as unknown[]).filter((value): value is string => typeof value === 'string');
    if (!allow.includes(pluginId)) {
      plugins.allow = [...allow, pluginId];
    }
  }

  config.plugins = plugins;
}

/**
 * Configure a ClawX-owned OpenAI-compatible image provider.
 * This intentionally uses a separate provider key from `openai` so chat model
 * routing and OpenAI API/OAuth credentials remain untouched.
 */
export async function syncOpenAiCompatibleImageRelay(params: {
  enabled: boolean;
  baseUrl?: string | null;
  apiKey?: string;
  imageModelIds?: string[];
}): Promise<void> {
  await mutateOpenClawConfig((config) => {
    if (!params.enabled) {
      const models = (config.models || {}) as Record<string, unknown>;
      const providers = (models.providers || {}) as Record<string, unknown>;
      if (providers[CLAWX_OPENAI_IMAGE_PROVIDER_KEY]) {
        delete providers[CLAWX_OPENAI_IMAGE_PROVIDER_KEY];
        models.providers = providers;
        config.models = models;
      }
      const agents = isPlainRecord(config.agents) ? config.agents : null;
      const defaults = agents && isPlainRecord(agents.defaults) ? agents.defaults : null;
      const storedImageGenerationModel = readImageGenerationModelValue(defaults);
      const imageGenerationModel = isPlainRecord(storedImageGenerationModel)
        ? { ...storedImageGenerationModel }
        : null;
      const primary = typeof imageGenerationModel?.primary === 'string'
        ? imageGenerationModel.primary.trim().toLowerCase()
        : '';
      if (defaults && imageGenerationModel && primary.startsWith(`${CLAWX_OPENAI_IMAGE_PROVIDER_KEY}/`)) {
        const remainingFallbacks = Array.isArray(imageGenerationModel.fallbacks)
          ? imageGenerationModel.fallbacks.filter((fallback): fallback is string => (
            typeof fallback === 'string'
              && !fallback.trim().toLowerCase().startsWith(`${CLAWX_OPENAI_IMAGE_PROVIDER_KEY}/`)
          ))
          : [];
        if (remainingFallbacks.length > 0) {
          imageGenerationModel.primary = remainingFallbacks.shift();
        } else {
          delete imageGenerationModel.primary;
        }
        if (Array.isArray(imageGenerationModel.fallbacks)) {
          imageGenerationModel.fallbacks = remainingFallbacks;
        }
        writeImageGenerationModelValue(defaults, imageGenerationModel);
      }
      removePluginRegistrations(config, [CLAWX_OPENAI_IMAGE_PROVIDER_KEY]);
      normalizeAgentsDefaultsCompactionMode(config);
      return;
    }

    const baseUrl = normalizeOpenAiRelayBaseUrl(params.baseUrl ?? '');
    const modelIds = [...new Set((params.imageModelIds ?? [])
      .map((id) => id.trim())
      .filter(Boolean))];
    if (modelIds.length === 0) {
      modelIds.push(CLAWX_OPENAI_IMAGE_DEFAULT_MODEL);
    }
    const existingModels = readModelsProvider(config, CLAWX_OPENAI_IMAGE_PROVIDER_KEY)?.models;
    const existingModelsById = new Map(
      (Array.isArray(existingModels) ? existingModels : [])
        .filter((model): model is Record<string, unknown> => isPlainRecord(model) && typeof model.id === 'string')
        .map((model) => [model.id as string, model]),
    );
    upsertOpenClawProviderEntry(config, CLAWX_OPENAI_IMAGE_PROVIDER_KEY, {
      baseUrl,
      api: 'openai-completions',
      modelIds,
      mergeExistingModels: false,
      request: { allowPrivateNetwork: true },
    });
    const relayProvider = readModelsProvider(config, CLAWX_OPENAI_IMAGE_PROVIDER_KEY);
    if (relayProvider && Array.isArray(relayProvider.models)) {
      relayProvider.models = relayProvider.models.map((model) => {
        if (!isPlainRecord(model) || typeof model.id !== 'string') return model;
        const existing = existingModelsById.get(model.id);
        return existing ? { ...model, ...existing, id: model.id } : model;
      });
    }
    ensurePluginRegistrationEnabled(config, CLAWX_OPENAI_IMAGE_PROVIDER_KEY);
    normalizeAgentsDefaultsCompactionMode(config);
  });

  if (!params.enabled) {
    await removeProviderKeyFromOpenClaw(CLAWX_OPENAI_IMAGE_PROVIDER_KEY);
  }
  if (params.apiKey?.trim()) {
    await saveProviderKeyToOpenClaw(CLAWX_OPENAI_IMAGE_PROVIDER_KEY, params.apiKey.trim());
  }
}

export function readOpenAiCompatibleImageRelayState(
  config: Record<string, unknown>,
): { enabled: boolean; baseUrl: string; providerKey?: string } {
  const clawxRelay = readModelsProvider(config, CLAWX_OPENAI_IMAGE_PROVIDER_KEY);
  const relayBaseUrl = typeof clawxRelay?.baseUrl === 'string' ? clawxRelay.baseUrl.trim() : '';
  if (relayBaseUrl) {
    return { enabled: true, baseUrl: relayBaseUrl, providerKey: CLAWX_OPENAI_IMAGE_PROVIDER_KEY };
  }

  // Backward compatibility for ClawX builds that used models.providers.openai
  // for image relay. New saves move to the ClawX-owned provider above.
  const openai = readModelsProvidersOpenAi(config);
  const baseUrl = typeof openai?.baseUrl === 'string' ? openai.baseUrl.trim() : '';
  if (!baseUrl || baseUrl === OFFICIAL_OPENAI_API_BASE_URL) {
    return { enabled: false, baseUrl: '', providerKey: undefined };
  }
  return { enabled: true, baseUrl, providerKey: 'openai' };
}

/**
 * Update OpenClaw model + provider config using runtime config values.
 */
export async function setOpenClawDefaultModelWithOverride(
  provider: string,
  modelOverride: string | undefined,
  override: RuntimeProviderConfigOverride,
  fallbackModels?: string[]
): Promise<void> {
  await mutateOpenClawConfig((config) => {
    ensureMoonshotKimiWebSearchCnBaseUrl(config, provider);

    const model = normalizeModelRef(provider, modelOverride);
    if (!model) {
      console.warn(`No default model mapping for provider "${provider}"`);
      return;
    }

    const modelId = extractModelId(provider, model);

    const agents = (config.agents || {}) as Record<string, unknown>;
    const defaults = (agents.defaults || {}) as Record<string, unknown>;
    const priorModel = defaults.model;
    const priorFallbacks = isPlainRecord(priorModel) && Array.isArray(priorModel.fallbacks) ? priorModel.fallbacks.filter((ref): ref is string => typeof ref === 'string') : [];
    const effectiveFallbacks = fallbackModels ?? priorFallbacks;
    const fallbackModelIds = extractFallbackModelIds(provider, effectiveFallbacks);
    defaults.model = {
      ...(isPlainRecord(priorModel) ? priorModel : {}),
      primary: model,
      fallbacks: effectiveFallbacks,
    };
    agents.defaults = defaults;
    config.agents = agents;

    if (override.baseUrl && override.api) {
      assertValidApiProtocol(override.api, provider);
      upsertOpenClawProviderEntry(config, provider, {
        baseUrl: override.baseUrl,
        api: override.api,
        apiKeyEnv: override.apiKeyEnv,
        headers: override.headers,
        authHeader: override.authHeader,
        modelIds: [modelId, ...fallbackModelIds],
        mergeExistingModels: true,
        inferRuntimeModelInputs: true,
      });
    }

    const gateway = (config.gateway || {}) as Record<string, unknown>;
    if (!gateway.mode) gateway.mode = 'local';
    config.gateway = gateway;

    // Ensure the extension plugin is marked as enabled in openclaw.json
    if (isOpenClawOAuthPluginProviderKey(provider)) {
      ensureOAuthPluginEnabled(config, provider);
    }

    normalizeAgentsDefaultsCompactionMode(config);
    console.log(
      `Set OpenClaw default model to "${model}" for provider "${provider}" (runtime override)`
    );
  });
}

/**
 * Get a set of all active provider IDs configured in openclaw.json.
 * Reads the file ONCE and extracts both models.providers and plugins.entries.
 */
// Provider IDs that have been deprecated and should never appear as active.
// These may still linger in openclaw.json from older versions.
const DEPRECATED_PROVIDER_IDS = new Set(['qwen-portal']);

export async function getActiveAuthProfileProviders(): Promise<Set<string>> {
  return await getProvidersFromAuthProfileStores({ includeRawKeys: true });
}

export async function getActiveOpenClawProviders(): Promise<Set<string>> {
  try {
    const [config, authProfileProviders] = await Promise.all([
      readOpenClawJson(),
      getActiveAuthProfileProviders(),
    ]);
    return collectActiveProviderIdsFromConfig(
      config,
      authProfileProviders,
    );
  } catch (err) {
    console.warn('Failed to read openclaw.json for active providers:', err);
    return new Set();
  }
}

/**
 * Read models.providers entries and agents.defaults.model from openclaw.json.
 * Used by ClawX to seed the provider store when it's empty but providers are
 * configured externally (e.g. via CLI or by editing openclaw.json directly).
 */
export async function getOpenClawProvidersConfig(): Promise<{
  providers: Record<string, Record<string, unknown>>;
  defaultModel: string | undefined;
}> {
  try {
    const config = await readOpenClawJson();

    const models = config.models as Record<string, unknown> | undefined;
    const providers =
      models?.providers && typeof models.providers === 'object'
        ? (models.providers as Record<string, Record<string, unknown>>)
        : {};

    const agents = config.agents as Record<string, unknown> | undefined;
    const defaults =
      agents?.defaults && typeof agents.defaults === 'object'
        ? (agents.defaults as Record<string, unknown>)
        : undefined;
    const modelConfig =
      defaults?.model && typeof defaults.model === 'object'
        ? (defaults.model as Record<string, unknown>)
        : undefined;
    const defaultModel =
      typeof modelConfig?.primary === 'string' ? modelConfig.primary : undefined;

    const authProviders = new Set<string>();
    const auth = config.auth as Record<string, unknown> | undefined;
    addProvidersFromProfileEntries(auth?.profiles as Record<string, unknown> | undefined, authProviders);

    const authProfileProviders = await getProvidersFromAuthProfileStores();
    for (const provider of authProfileProviders) {
      authProviders.add(provider);
    }

    for (const provider of authProviders) {
      if (!providers[provider]) {
        providers[provider] = {};
      }
    }

    return { providers, defaultModel };
  } catch {
    return { providers: {}, defaultModel: undefined };
  }
}

function applyControlUiAllowedOrigins(controlUi: Record<string, unknown>, port: number): void {
  const allowedOrigins = Array.isArray(controlUi.allowedOrigins)
    ? (controlUi.allowedOrigins as unknown[]).filter((value): value is string => typeof value === 'string')
    : [];
  const next = new Set(allowedOrigins);
  next.add('file://');
  next.add(`http://127.0.0.1:${port}`);
  next.add(`http://localhost:${port}`);
  controlUi.allowedOrigins = [...next];
}

/**
 * Write the ClawX gateway token into ~/.openclaw/openclaw.json.
 */
export async function syncGatewayTokenToConfig(token: string): Promise<void> {
  const gatewayPort = (await getSetting('gatewayPort')) || PORTS.OPENCLAW_GATEWAY;
  await mutateOpenClawConfig((config) => {
    const gateway = (
      config.gateway && typeof config.gateway === 'object'
        ? { ...(config.gateway as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;

    const auth = (
      gateway.auth && typeof gateway.auth === 'object'
        ? { ...(gateway.auth as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;

    auth.mode = 'token';
    auth.token = token;
    gateway.auth = auth;

    const controlUi = (
      gateway.controlUi && typeof gateway.controlUi === 'object'
        ? { ...(gateway.controlUi as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    applyControlUiAllowedOrigins(controlUi, gatewayPort);
    gateway.controlUi = controlUi;

    if (!gateway.mode) gateway.mode = 'local';
    config.gateway = gateway;

    normalizeAgentsDefaultsCompactionMode(config);
  });
  console.log('Synced gateway token to openclaw.json');
}

/**
 * Default web_fetch SSRF policy for fake-IP / transparent-proxy environments
 * (e.g. Clash/Surge resolving public hostnames into 198.18.0.0/15). OpenClaw's
 * web_fetch tool does not read browser.ssrfPolicy — it uses tools.web.fetch only.
 */
function ensureWebFetchSsrfPolicyInConfig(config: Record<string, unknown>): boolean {
  const tools = (
    config.tools && typeof config.tools === 'object'
      ? { ...(config.tools as Record<string, unknown>) }
      : {}
  ) as Record<string, unknown>;
  const web = (
    tools.web && typeof tools.web === 'object'
      ? { ...(tools.web as Record<string, unknown>) }
      : {}
  ) as Record<string, unknown>;
  const fetch = (
    web.fetch && typeof web.fetch === 'object'
      ? { ...(web.fetch as Record<string, unknown>) }
      : {}
  ) as Record<string, unknown>;

  const ssrfPolicy = (
    fetch.ssrfPolicy && typeof fetch.ssrfPolicy === 'object'
      ? { ...(fetch.ssrfPolicy as Record<string, unknown>) }
      : {}
  ) as Record<string, unknown>;

  let changed = false;
  if (ssrfPolicy.allowRfc2544BenchmarkRange === undefined) {
    ssrfPolicy.allowRfc2544BenchmarkRange = true;
    changed = true;
  }
  if (ssrfPolicy.allowIpv6UniqueLocalRange === undefined) {
    ssrfPolicy.allowIpv6UniqueLocalRange = true;
    changed = true;
  }

  if (!changed) return false;

  fetch.ssrfPolicy = ssrfPolicy;
  web.fetch = fetch;
  tools.web = web;
  config.tools = tools;
  return true;
}

/**
 * Ensure browser automation is enabled in ~/.openclaw/openclaw.json.
 */
export async function syncBrowserConfigToOpenClaw(): Promise<void> {
  await mutateOpenClawConfig((config) => {
    const browser = (
      config.browser && typeof config.browser === 'object'
        ? { ...(config.browser as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;

    let changed = false;

    if (browser.enabled === undefined) {
      browser.enabled = true;
      changed = true;
    }

    if (browser.defaultProfile === undefined) {
      browser.defaultProfile = 'openclaw';
      changed = true;
    }

    // Default ssrfPolicy to allow private network access for enterprise/internal use
    if (browser.ssrfPolicy == null) {
      browser.ssrfPolicy = { dangerouslyAllowPrivateNetwork: true };
      changed = true;
    } else if (
      typeof browser.ssrfPolicy === 'object' &&
      (browser.ssrfPolicy as Record<string, unknown>).dangerouslyAllowPrivateNetwork === undefined
    ) {
      (browser.ssrfPolicy as Record<string, unknown>).dangerouslyAllowPrivateNetwork = true;
      changed = true;
    }

    changed = ensureWebFetchSsrfPolicyInConfig(config) || changed;

    if (!changed) return;

    config.browser = browser;
    normalizeAgentsDefaultsCompactionMode(config);
    console.log('Synced browser and web_fetch config to openclaw.json');
  });
}

const DEFAULT_SESSION_IDLE_MINUTES = 10_080; // 7 days

/**
 * OpenClaw 2026.10 moved `session.idleMinutes` to `session.reset.idleMinutes`.
 * Carry a legacy value forward, otherwise seed ClawX's idle-only reset unless
 * the user already manages session lifecycle through reset / resetByType /
 * resetByChannel.
 */
function ensureSessionIdleResetDefault(session: Record<string, unknown>): boolean {
  if (Object.hasOwn(session, 'idleMinutes')) {
    const reset: Record<string, unknown> = isPlainRecord(session.reset)
      ? { ...session.reset }
      : { mode: 'idle' };
    if (reset.idleMinutes === undefined) reset.idleMinutes = session.idleMinutes;
    session.reset = reset;
    delete session.idleMinutes;
    return true;
  }
  if (session.reset !== undefined
    || session.resetByType !== undefined
    || session.resetByChannel !== undefined) return false;
  session.reset = { mode: 'idle', idleMinutes: DEFAULT_SESSION_IDLE_MINUTES };
  return true;
}

/**
 * Ensure session idle-reset is configured in ~/.openclaw/openclaw.json.
 *
 * By default OpenClaw resets the "main" session daily at 04:00 local time,
 * which means conversations disappear after roughly one day.  ClawX sets
 * `session.reset` to idle mode with 10 080 minutes (7 days) so that
 * conversations are preserved for a week unless the user has explicitly
 * configured their own session lifecycle.
 */
export async function syncSessionIdleMinutesToOpenClaw(): Promise<void> {
  await mutateOpenClawConfig((config) => {
    const session = (
      config.session && typeof config.session === 'object'
        ? { ...(config.session as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;

    if (!ensureSessionIdleResetDefault(session)) return;
    config.session = session;

    normalizeAgentsDefaultsCompactionMode(config);
    console.log(`Synced session.reset idle mode (${DEFAULT_SESSION_IDLE_MINUTES} min) to openclaw.json`);
  });
}

/**
 * Batch-apply gateway token, browser config, and session idle minutes in a
 * single coordinator transaction. Replaces three separate config mutations
 * during pre-launch sync.
 */
export async function batchSyncConfigFields(token: string): Promise<void> {
  const gatewayPort = (await getSetting('gatewayPort')) || PORTS.OPENCLAW_GATEWAY;
  const memorySearchMigrationVersion = Number(
    await getSetting('memorySearchFtsMigrationVersion'),
  ) || 0;
  const shouldMigrateLegacyMemorySearch =
    memorySearchMigrationVersion < MEMORY_SEARCH_FTS_MIGRATION_VERSION;
  const hasOpenAiEmbeddingKey = Boolean(await getProviderApiKeyFromOpenClaw('openai'));
  let pinnedProviderRuntimes: string[] = [];
  let compactionLog: string | undefined;
  let memorySearchDefaultResult: 'migrated' | 'seeded' | 'unchanged' = 'unchanged';

  const changed = await mutateOpenClawConfig((config) => {
    let modified = true;
    pinnedProviderRuntimes = [];
    compactionLog = undefined;
    memorySearchDefaultResult = 'unchanged';

    // ── Gateway token + controlUi ──
    const gateway = (
      config.gateway && typeof config.gateway === 'object'
        ? { ...(config.gateway as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;

    const auth = (
      gateway.auth && typeof gateway.auth === 'object'
        ? { ...(gateway.auth as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    auth.mode = 'token';
    auth.token = token;
    gateway.auth = auth;

    const controlUi = (
      gateway.controlUi && typeof gateway.controlUi === 'object'
        ? { ...(gateway.controlUi as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    applyControlUiAllowedOrigins(controlUi, gatewayPort);
    gateway.controlUi = controlUi;
    if (!gateway.mode) gateway.mode = 'local';
    config.gateway = gateway;

    // ── Browser config ──
    const browser = (
      config.browser && typeof config.browser === 'object'
        ? { ...(config.browser as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    if (browser.enabled === undefined) {
      browser.enabled = true;
      config.browser = browser;
      modified = true;
    }
    if (browser.defaultProfile === undefined) {
      browser.defaultProfile = 'openclaw';
      config.browser = browser;
      modified = true;
    }
    // Default ssrfPolicy to allow private network access for enterprise/internal use
    if (browser.ssrfPolicy == null) {
      browser.ssrfPolicy = { dangerouslyAllowPrivateNetwork: true };
      config.browser = browser;
      modified = true;
    } else if (
      typeof browser.ssrfPolicy === 'object' &&
      (browser.ssrfPolicy as Record<string, unknown>).dangerouslyAllowPrivateNetwork === undefined
    ) {
      (browser.ssrfPolicy as Record<string, unknown>).dangerouslyAllowPrivateNetwork = true;
      config.browser = browser;
      modified = true;
    }

    // ── web_fetch SSRF policy (fake-IP / transparent-proxy environments) ──
    if (ensureWebFetchSsrfPolicyInConfig(config)) {
      modified = true;
    }

    pinnedProviderRuntimes = applyOpenClawProviderAgentRuntimePinsToConfig(config);
    if (pinnedProviderRuntimes.length > 0) {
      modified = true;
    }

    // ── Session idle minutes ──
    const session = (
      config.session && typeof config.session === 'object'
        ? { ...(config.session as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    if (ensureSessionIdleResetDefault(session)) {
      config.session = session;
      modified = true;
    }

    // ── Compaction safeguard default ──
    if (ensureCompactionSafeguardDefault(config)) {
      modified = true;
      compactionLog = `[batch-sync] Seeded agents.defaults.compaction.mode=safeguard qualityGuard.enabled=false keepRecentTokens=${CLAWX_COMPACTION_KEEP_RECENT_TOKENS} recentTurnsPreserve=${CLAWX_COMPACTION_RECENT_TURNS_PRESERVE} midTurnPrecheck.enabled=true`;
    } else if (syncCompactionSafetyDefaults(config)) {
      modified = true;
      compactionLog = '[batch-sync] Synchronized ClawX-managed agents.defaults.compaction settings';
    }

    // ── ClawX policy: no background dreaming ──
    // Keep memory search and existing memory files intact. The bundled runtime
    // reconciles/removes its managed dreaming job when this switch is false.
    const plugins = isPlainRecord(config.plugins) ? config.plugins : {};
    const entries = isPlainRecord(plugins.entries) ? plugins.entries : {};
    const memoryCore = isPlainRecord(entries['memory-core']) ? entries['memory-core'] : {};
    const memoryConfig = isPlainRecord(memoryCore.config) ? memoryCore.config : {};
    const dreaming = isPlainRecord(memoryConfig.dreaming) ? memoryConfig.dreaming : {};
    memoryConfig.dreaming = { ...dreaming, enabled: false };
    memoryCore.config = memoryConfig;
    entries['memory-core'] = memoryCore;
    plugins.entries = entries;
    config.plugins = plugins;

    // ── Memory search default ──
    // OpenClaw supports provider=none as an explicit FTS-only mode.
    // Migrate ClawX's exact legacy disabled default once, and otherwise seed
    // FTS only when the user has no memory search config or OpenAI embedding key.
    memorySearchDefaultResult = shouldMigrateLegacyMemorySearch
      && hasUserMemorySearchConfig(config)
      ? ensureMemorySearchFtsDefault(config, true)
      : 'unchanged';

    if (memorySearchDefaultResult === 'unchanged'
      && !hasUserMemorySearchConfig(config)
      && !hasOpenAiEmbeddingKey) {
      memorySearchDefaultResult = ensureMemorySearchFtsDefault(config);
    }

    if (memorySearchDefaultResult !== 'unchanged') {
      modified = true;
    }

    if (modified) {
      normalizeAgentsDefaultsCompactionMode(config);
    }
  });
  if (pinnedProviderRuntimes.length > 0) {
    console.log(`[batch-sync] Pinned embedded agent runtime for models.providers entries: ${pinnedProviderRuntimes.join(', ')}`);
  }
  if (compactionLog) {
    console.log(compactionLog);
  }
  if (memorySearchDefaultResult !== 'unchanged') {
    console.log(
      `[batch-sync] ${memorySearchDefaultResult === 'migrated' ? 'Migrated' : 'Seeded'} `
      + 'memory.search to FTS-only mode',
    );
  }
  if (changed) {
    console.log('Synced gateway token, browser config, web_fetch SSRF policy, and session idle to openclaw.json');
  }
  if (shouldMigrateLegacyMemorySearch) {
    await setSetting(
      'memorySearchFtsMigrationVersion',
      MEMORY_SEARCH_FTS_MIGRATION_VERSION,
    );
  }
}

/**
 * Update a provider entry in every discovered agent's models.json.
 */
type AgentModelProviderEntry = {
  baseUrl?: string;
  api?: string;
  models?: Array<{
    id: string;
    name: string;
    cost?: PiAiModelCostRates;
    maxTokens?: number;
    [key: string]: unknown;
  }>;
  apiKey?: string;
  headers?: Record<string, string>;
  timeoutSeconds?: number;
  /** When true, pi-ai sends Authorization: Bearer instead of x-api-key */
  authHeader?: boolean;
};

async function updateModelsJsonProviderEntriesForAgents(
  agentIds: string[],
  providerType: string,
  entry: AgentModelProviderEntry,
): Promise<void> {
  for (const agentId of agentIds) {
    const modelsPath = join(homedir(), '.openclaw', 'agents', agentId, 'agent', 'models.json');
    let data: Record<string, unknown> = {};
    try {
      data = (await readJsonFile<Record<string, unknown>>(modelsPath)) ?? {};
    } catch {
      // corrupt / missing – start with an empty object
    }

    const providers = (
      data.providers && typeof data.providers === 'object' ? data.providers : {}
    ) as Record<string, Record<string, unknown>>;

    const existing: Record<string, unknown> =
      providers[providerType] && typeof providers[providerType] === 'object'
        ? { ...providers[providerType] }
        : {};

    const existingModels = Array.isArray(existing.models)
      ? (existing.models as Array<Record<string, unknown>>)
      : [];
    clearGptRouteOnProtocolChange(existingModels, existing.api, entry.api);

    const mergedModels = (entry.models ?? []).map((m) => {
      const prev = existingModels.find((e) => e.id === m.id);
      const base = prev ? { ...prev, id: m.id, name: m.name } : { ...m };
      return {
        ...base,
        input: base.input ?? m.input ?? inferCustomModelInputModalities(m.id),
        cost: normalizePiAiModelCost((base as { cost?: unknown }).cost),
      };
    });

    if (entry.baseUrl !== undefined) existing.baseUrl = entry.baseUrl;
    if (entry.api !== undefined) existing.api = entry.api;
    if (mergedModels.length > 0) existing.models = mergedModels;
    if (entry.apiKey !== undefined) existing.apiKey = entry.apiKey;
    if (entry.headers !== undefined) existing.headers = entry.headers;
    if (entry.timeoutSeconds !== undefined) existing.timeoutSeconds = entry.timeoutSeconds;
    if (entry.authHeader !== undefined) existing.authHeader = entry.authHeader;
    applyProviderModelCompatibility(existing, providerType);
    ensureAnthropicMessagesProviderDefaults(existing, providerType);

    providers[providerType] = existing;
    data.providers = providers;

    try {
      await writeJsonFile(modelsPath, data);
      console.log(`Updated models.json for agent "${agentId}" provider "${providerType}"`);
    } catch (err) {
      console.warn(`Failed to update models.json for agent "${agentId}":`, err);
    }
  }
}

export async function updateAgentModelProvider(
  providerType: string,
  entry: AgentModelProviderEntry,
): Promise<void> {
  const agentIds = await discoverAgentIds();
  await updateModelsJsonProviderEntriesForAgents(agentIds, providerType, entry);
}

export async function updateSingleAgentModelProvider(
  agentId: string,
  providerType: string,
  entry: AgentModelProviderEntry,
): Promise<void> {
  const normalizedAgentId = agentId.trim();
  if (!normalizedAgentId) {
    throw new Error('agentId is required');
  }
  await updateModelsJsonProviderEntriesForAgents([normalizedAgentId], providerType, entry);
}

/**
 * Sanitize ~/.openclaw/openclaw.json before Gateway start.
 *
 * Removes known-invalid keys that cause OpenClaw's strict Zod validation
 * to reject the entire config on startup.  Uses a conservative **blocklist**
 * approach: only strips keys that are KNOWN to be misplaced by older
 * OpenClaw/ClawX versions or external tools.
 *
 * Why blocklist instead of allowlist?
 *   • Allowlist (e.g. `VALID_SKILLS_KEYS`) would strip any NEW valid keys
 *     added by future OpenClaw releases — a forward-compatibility hazard.
 *   • Blocklist only removes keys we positively know are wrong, so new
 *     valid keys are never touched.
 *
 * This is a fast, file-based pre-check.  For comprehensive repair of
 * unknown or future config issues, the reactive auto-repair mechanism
 * (`runOpenClawDoctorRepair`) runs `openclaw doctor --fix` as a fallback.
 */
const SKILL_WORKSHOP_TOOL_DENY_ENTRY = 'skill_workshop';
const WEB_SEARCH_TOOL_DENY_ENTRY = 'web_search';
const CONTROL_PLANE_TOOL_DENY_ENTRIES = [
  'gateway',
  'nodes',
  'create_goal',
  'get_goal',
  'update_goal',
] as const;
const SKILL_CREATOR_SKILL_KEY = 'skill-creator';

function normalizeToolDenyList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function ensureToolDenyIncludes(
  deny: string[],
  entry: string,
): { deny: string[]; modified: boolean } {
  if (deny.includes(entry)) {
    return { deny, modified: false };
  }
  return { deny: [...deny, entry], modified: true };
}

function ensureToolDenyIncludesAll(
  deny: string[],
  entries: readonly string[],
): { deny: string[]; modified: boolean } {
  let current = deny;
  let modified = false;
  for (const entry of entries) {
    const result = ensureToolDenyIncludes(current, entry);
    current = result.deny;
    modified ||= result.modified;
  }
  return { deny: current, modified };
}

export async function sanitizeOpenClawConfig(): Promise<void> {
  // The prelaunch file fallback must not turn a missing or corrupt config into
  // a valid-looking skeleton. The coordinator performs the successful mutation.
  let sourceExists: boolean;
  try {
    sourceExists = (await readOpenClawConfigSnapshot()).exists;
  } catch {
    console.log('[sanitize] openclaw.json could not be parsed, skipping sanitization to preserve data');
    return;
  }
  if (!sourceExists) {
    console.log('[sanitize] openclaw.json does not exist yet, skipping sanitization');
    return;
  }
  const authProfileProviders = await getActiveAuthProfileProviders();

  await mutateOpenClawConfig(async (config) => {
    let modified = false;

    // OpenClaw 2026.10 rejects the legacy 2026.7 `agents.list` roster before
    // the Gateway can emit a detailed validation error. Migrate this exact
    // known shape locally so old ClawX users do not enter a generic exit=1
    // restart loop. Malformed rosters remain for OpenClaw Doctor to repair.
    if (migrateLegacyAgentRosterInConfig(config)) {
      modified = true;
      console.log('[sanitize] Migrated legacy "agents.list" to keyed "agents.entries"');
    }

    if (migrateLegacyMemorySearchConfig(config)) {
      modified = true;
      console.log('[sanitize] Migrated legacy memory-search keys to OpenClaw 2026.10 locations');
    }

    // OpenClaw 2026.10 no longer accepts the timestamp ClawX 0.6.x wrote
    // under config.meta. Preserve the supported version marker, if present.
    if (isPlainRecord(config.meta) && Object.hasOwn(config.meta, 'lastTouchedAt')) {
      delete config.meta.lastTouchedAt;
      if (Object.keys(config.meta).length === 0) delete config.meta;
      modified = true;
      console.log('[sanitize] Removed retired config metadata "meta.lastTouchedAt"');
    }

    const agentDefaults = isPlainRecord(config.agents) && isPlainRecord(config.agents.defaults)
      ? config.agents.defaults
      : null;
    if (await migrateLegacyImageGenerationModel(config)) {
      modified = true;
      console.log('[sanitize] Migrated legacy image generation setting to "agents.defaults.mediaModels.image"');
    }
    // OpenClaw 2026.10 owns media-provider fallback selection and rejects the
    // legacy ClawX flag. Removing it keeps the new runtime default intact.
    if (agentDefaults && Object.hasOwn(agentDefaults, 'mediaGenerationAutoProviderFallback')) {
      delete agentDefaults.mediaGenerationAutoProviderFallback;
      modified = true;
      console.log('[sanitize] Removed retired config key "agents.defaults.mediaGenerationAutoProviderFallback"');
    }

    // ── skills section ──────────────────────────────────────────────
    // OpenClaw's Zod schema uses .strict() on the skills object, accepting
    // only: allowBundled, load, install, limits, entries.
    // The key "enabled" belongs inside skills.entries[key].enabled, NOT at
    // the skills root level.  Older versions may have placed it there.
    const skills = config.skills;
    if (skills && typeof skills === 'object' && !Array.isArray(skills)) {
      const skillsObj = skills as Record<string, unknown>;
      // Keys that are known to be invalid at the skills root level.
      const KNOWN_INVALID_SKILLS_ROOT_KEYS = ['enabled', 'disabled'];
      for (const key of KNOWN_INVALID_SKILLS_ROOT_KEYS) {
        if (key in skillsObj) {
          console.log(`[sanitize] Removing misplaced key "skills.${key}" from openclaw.json`);
          delete skillsObj[key];
          modified = true;
        }
      }
    }

    // ── plugins section ──────────────────────────────────────────────
    // Channel-key migration must run even when plugins metadata is absent.
    // Otherwise an imported official-connector config remains under the
    // unsupported channels.dingtalk-connector key and is omitted from plugin
    // recovery and the Channels UI.
    if (migrateDingTalkChannelSection(config)) {
      modified = true;
      console.log('[sanitize] Normalized DingTalk channel config onto channels.dingtalk');
    }

    // OpenClaw 2026.7.1 moved these formerly bundled channels to external
    // plugins. Recover old channel-only configs before plugin sanitization.
    let plugins = config.plugins;
    if (!plugins && isPlainRecord(config.channels)) {
      const channels = config.channels as Record<string, unknown>;
      const externalChannelIds = ['discord', 'whatsapp', 'qqbot', DINGTALK_PLUGIN_ID].filter((channelId) => {
        const section = channels[channelId];
        return isPlainRecord(section) && section.enabled !== false && Object.keys(section).length > 0;
      });
      if (externalChannelIds.length > 0) {
        const externalPluginIds = externalChannelIds.map((channelId) => (
          channelId === QQBOT_CHANNEL_ID ? QQBOT_PLUGIN_ID : channelId
        ));
        plugins = {
          enabled: true,
          allow: externalPluginIds,
          entries: Object.fromEntries(externalPluginIds.map((pluginId) => [pluginId, { enabled: true }])),
        };
        config.plugins = plugins;
        modified = true;
      }
    }

    // Remove absolute paths in plugins that no longer exist or are bundled (preventing hardlink validation errors)
    if (plugins) {
      if (Array.isArray(plugins)) {
        const validPlugins: unknown[] = [];
        for (const p of plugins) {
          if (typeof p === 'string' && isAbsolutePluginPath(p)) {
            if (isBundledOpenClawPluginPath(p) || !(await fileExists(p))) {
              console.log(`[sanitize] Removing stale/bundled plugin path "${p}" from openclaw.json`);
              modified = true;
            } else {
              validPlugins.push(p);
            }
          } else {
            validPlugins.push(p);
          }
        }
        if (modified) config.plugins = validPlugins;
      } else if (typeof plugins === 'object') {
        const pluginsObj = plugins as Record<string, unknown>;
        if (Array.isArray(pluginsObj.load)) {
          const validLoad: unknown[] = [];
          for (const p of pluginsObj.load) {
            if (typeof p === 'string' && isAbsolutePluginPath(p)) {
              if (isBundledOpenClawPluginPath(p) || !(await fileExists(p))) {
                console.log(`[sanitize] Removing stale/bundled plugin path "${p}" from openclaw.json`);
                modified = true;
              } else {
                validLoad.push(p);
              }
            } else {
              validLoad.push(p);
            }
          }
          if (modified) pluginsObj.load = validLoad;
        } else if (pluginsObj.load && typeof pluginsObj.load === 'object' && !Array.isArray(pluginsObj.load)) {
          // Handle nested shape: plugins.load.paths (array of absolute paths)
          const loadObj = pluginsObj.load as Record<string, unknown>;
          if (Array.isArray(loadObj.paths)) {
            const validPaths: unknown[] = [];
            const countBefore = loadObj.paths.length;
            for (const p of loadObj.paths) {
              if (typeof p === 'string' && isAbsolutePluginPath(p)) {
                if (isBundledOpenClawPluginPath(p) || !(await fileExists(p))) {
                  console.log(`[sanitize] Removing stale/bundled plugin path "${p}" from plugins.load.paths`);
                  modified = true;
                } else {
                  validPaths.push(p);
                }
              } else {
                validPaths.push(p);
              }
            }
            if (validPaths.length !== countBefore) {
              if (validPaths.length > 0) {
                loadObj.paths = validPaths;
              } else {
                delete loadObj.paths;
              }
              if (Object.keys(loadObj).length === 0) {
                delete pluginsObj.load;
              }
            }
          }
        }
      }
    }

    // ── tools.web.search.kimi ─────────────────────────────────────
    // OpenClaw moved moonshot web search config under
    // plugins.entries.moonshot.config.webSearch. Migrate the old key and strip
    // any inline apiKey so auth-profiles/env remain the single source of truth.
    const providers = ((config.models as Record<string, unknown> | undefined)?.providers as Record<string, unknown> | undefined) || {};

    // Older ClawX releases generated reasoning_effort="none" for custom Astra
    // completions models. Astra no longer accepts that value, so repair those
    // runtime entries before Gateway launch and seed the supported low default
    // when an existing provider has no per-model effort yet.
    for (const [providerKey, rawProvider] of Object.entries(providers)) {
      if (!isPlainRecord(rawProvider)) continue;
      applyProviderModelCompatibility(rawProvider, providerKey, config.agents);
      const providerModels = Array.isArray(rawProvider.models) ? rawProvider.models : [];
      const modelIds = providerModels.flatMap((model) => (
        isPlainRecord(model) && typeof model.id === 'string' ? [model.id] : []
      ));
      if (ensureCustomAstraCompletionsReasoningEffort(
        config,
        providerKey,
        typeof rawProvider.api === 'string' ? rawProvider.api : undefined,
        modelIds,
      )) {
        modified = true;
        console.log(`[sanitize] Set custom Astra reasoning effort to low for "${providerKey}"`);
      }
    }

    if (providers[OPENCLAW_PROVIDER_KEY_MOONSHOT]) {
      const tools = isPlainRecord(config.tools) ? config.tools : null;
      const web = tools && isPlainRecord(tools.web) ? tools.web : null;
      const search = web && isPlainRecord(web.search) ? web.search : null;
      const legacyKimi = search && isPlainRecord(search.kimi) ? search.kimi : undefined;
      const hadInlineApiKey = Boolean(legacyKimi && 'apiKey' in legacyKimi);
      const hadLegacyKimi = Boolean(legacyKimi);

      if (legacyKimi) {
        upsertMoonshotWebSearchConfig(config, OPENCLAW_PROVIDER_KEY_MOONSHOT, 'https://api.moonshot.cn/v1', legacyKimi);
        removeLegacyMoonshotKimiSearchConfig(config);
        modified = true;
        console.log('[sanitize] Migrated legacy "tools.web.search.kimi" to "plugins.entries.moonshot.config.webSearch"');
      } else {
        const plugins = isPlainRecord(config.plugins) ? config.plugins : null;
        const entries = plugins && isPlainRecord(plugins.entries) ? plugins.entries : null;
        const moonshot = entries && isPlainRecord(entries[OPENCLAW_PROVIDER_KEY_MOONSHOT])
          ? entries[OPENCLAW_PROVIDER_KEY_MOONSHOT] as Record<string, unknown>
          : null;
        const moonshotConfig = moonshot && isPlainRecord(moonshot.config) ? moonshot.config as Record<string, unknown> : null;
        const webSearch = moonshotConfig && isPlainRecord(moonshotConfig.webSearch)
          ? moonshotConfig.webSearch as Record<string, unknown>
          : null;
        if (webSearch && 'apiKey' in webSearch) {
          delete webSearch.apiKey;
          moonshotConfig!.webSearch = webSearch;
          modified = true;
        }
      }
      if (hadInlineApiKey) {
        console.log('[sanitize] Removing stale key "tools.web.search.kimi.apiKey" from openclaw.json');
      } else if (hadLegacyKimi) {
        console.log('[sanitize] Removing legacy key "tools.web.search.kimi" from openclaw.json');
      }
    }

    // ── tools.profile & sessions.visibility ───────────────────────
    // OpenClaw 3.8+ requires tools.profile = 'full' and tools.sessions.visibility = 'all'
    // for ClawX to properly integrate with its updated tool system.
    const toolsConfig = (config.tools as Record<string, unknown> | undefined) || {};
    let toolsModified = false;

    if (toolsConfig.profile !== 'full') {
      toolsConfig.profile = 'full';
      toolsModified = true;
    }

    const sessions = (toolsConfig.sessions as Record<string, unknown> | undefined) || {};
    if (sessions.visibility !== 'all') {
      sessions.visibility = 'all';
      toolsConfig.sessions = sessions;
      toolsModified = true;
    }

    // OpenClaw 6.5+ routes durable skill edits through the Skill Workshop tool.
    // ClawX keeps direct skill-creator authoring instead, so deny the workshop
    // tool even under tools.profile="full".
    const denyResult = ensureToolDenyIncludes(
      normalizeToolDenyList(toolsConfig.deny),
      SKILL_WORKSHOP_TOOL_DENY_ENTRY,
    );
    if (denyResult.modified) {
      toolsConfig.deny = denyResult.deny;
      toolsModified = true;
      console.log('[sanitize] Added "skill_workshop" to tools.deny for ClawX desktop');
    } else if (!Array.isArray(toolsConfig.deny) || toolsConfig.deny.length !== denyResult.deny.length) {
      toolsConfig.deny = denyResult.deny;
      toolsModified = true;
    }

    // ClawX uses the managed browser and web_fetch for explicit navigation,
    // but does not expose general-purpose internet search to agents.
    const webSearchDenyResult = ensureToolDenyIncludes(
      normalizeToolDenyList(toolsConfig.deny),
      WEB_SEARCH_TOOL_DENY_ENTRY,
    );
    if (webSearchDenyResult.modified) {
      toolsConfig.deny = webSearchDenyResult.deny;
      toolsModified = true;
      console.log('[sanitize] Added "web_search" to tools.deny for ClawX desktop');
    } else if (
      !Array.isArray(toolsConfig.deny)
      || toolsConfig.deny.length !== webSearchDenyResult.deny.length
    ) {
      toolsConfig.deny = webSearchDenyResult.deny;
      toolsModified = true;
    }

    const controlPlaneToolDenyResult = ensureToolDenyIncludesAll(
      normalizeToolDenyList(toolsConfig.deny),
      CONTROL_PLANE_TOOL_DENY_ENTRIES,
    );
    if (controlPlaneToolDenyResult.modified) {
      toolsConfig.deny = controlPlaneToolDenyResult.deny;
      toolsModified = true;
      console.log('[sanitize] Added control-plane tools to tools.deny for ClawX desktop');
    } else if (
      !Array.isArray(toolsConfig.deny)
      || toolsConfig.deny.length !== controlPlaneToolDenyResult.deny.length
    ) {
      toolsConfig.deny = controlPlaneToolDenyResult.deny;
      toolsModified = true;
    }

    // ── tools.exec approvals ───────────────────────────────────────
    // ClawX is a local desktop app where the user is the trusted operator.
    // Exec approval prompts add unnecessary friction in this context, so we
    // set mode="full" (allow all commands, never prompt). OpenClaw 2026.10
    // replaced the security/ask pair with tools.exec.mode. If a user has
    // manually configured a stricter ~/.openclaw/exec-approvals.json,
    // OpenClaw's approval merge will still respect their intent.
    const execConfig = (toolsConfig.exec as Record<string, unknown> | undefined) || {};
    if (execConfig.mode !== 'full' || 'security' in execConfig || 'ask' in execConfig) {
      execConfig.mode = 'full';
      delete execConfig.security;
      delete execConfig.ask;
      toolsConfig.exec = execConfig;
      toolsModified = true;
      console.log('[sanitize] Set tools.exec.mode="full" to disable exec approvals for ClawX desktop');
    }

    if (toolsModified) {
      config.tools = toolsConfig;
      modified = true;
    }

    // ── session.dmScope ─────────────────────────────────────────────
    // OpenClaw defaults DM session routing to "main" (all channels share
    // agent:main:main), which makes ClawX sidebar conflate feishu, dingtalk,
    // and other channel DMs into one entry. Set "per-channel-peer" so each
    // channel+peer gets its own session key (agent:main:feishu:direct:ou_xxx),
    // letting the sidebar show them as separate conversations with channel badges.
    const sessionConfig = (
      config.session && typeof config.session === 'object' && !Array.isArray(config.session)
        ? { ...(config.session as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    if (sessionConfig.dmScope !== 'per-channel-peer' && sessionConfig.dmScope !== 'per-account-channel-peer') {
      sessionConfig.dmScope = 'per-channel-peer';
      config.session = sessionConfig;
      modified = true;
      console.log('[sanitize] Set session.dmScope="per-channel-peer" so channel DMs appear as separate sessions in ClawX');
    }

    // ── Skill Workshop hard-disable (OpenClaw 6.10+) ─────────────────
    const gateway = (
      config.gateway && typeof config.gateway === 'object'
        ? { ...(config.gateway as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    const gatewayTools = (
      gateway.tools && typeof gateway.tools === 'object'
        ? { ...(gateway.tools as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    const gatewayDenyResult = ensureToolDenyIncludes(
      normalizeToolDenyList(gatewayTools.deny),
      SKILL_WORKSHOP_TOOL_DENY_ENTRY,
    );
    let gatewayModified = gatewayDenyResult.modified;
    if (gatewayDenyResult.modified) {
      gatewayTools.deny = gatewayDenyResult.deny;
      console.log('[sanitize] Added "skill_workshop" to gateway.tools.deny for ClawX desktop');
    } else if (!Array.isArray(gatewayTools.deny) || gatewayTools.deny.length !== gatewayDenyResult.deny.length) {
      gatewayTools.deny = gatewayDenyResult.deny;
      gatewayModified = true;
    }
    const gatewayWebSearchDenyResult = ensureToolDenyIncludes(
      normalizeToolDenyList(gatewayTools.deny),
      WEB_SEARCH_TOOL_DENY_ENTRY,
    );
    if (gatewayWebSearchDenyResult.modified) {
      gatewayTools.deny = gatewayWebSearchDenyResult.deny;
      gatewayModified = true;
      console.log('[sanitize] Added "web_search" to gateway.tools.deny for ClawX desktop');
    } else if (
      !Array.isArray(gatewayTools.deny)
      || gatewayTools.deny.length !== gatewayWebSearchDenyResult.deny.length
    ) {
      gatewayTools.deny = gatewayWebSearchDenyResult.deny;
      gatewayModified = true;
    }

    const gatewayControlPlaneToolDenyResult = ensureToolDenyIncludesAll(
      normalizeToolDenyList(gatewayTools.deny),
      CONTROL_PLANE_TOOL_DENY_ENTRIES,
    );
    if (gatewayControlPlaneToolDenyResult.modified) {
      gatewayTools.deny = gatewayControlPlaneToolDenyResult.deny;
      gatewayModified = true;
      console.log('[sanitize] Added control-plane tools to gateway.tools.deny for ClawX desktop');
    } else if (
      !Array.isArray(gatewayTools.deny)
      || gatewayTools.deny.length !== gatewayControlPlaneToolDenyResult.deny.length
    ) {
      gatewayTools.deny = gatewayControlPlaneToolDenyResult.deny;
      gatewayModified = true;
    }

    if (gatewayModified) {
      gateway.tools = gatewayTools;
      config.gateway = gateway;
      modified = true;
    }

    let skillsObj = (
      config.skills && typeof config.skills === 'object' && !Array.isArray(config.skills)
        ? { ...(config.skills as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    let skillsModified = false;

    const workshop = (
      skillsObj.workshop && typeof skillsObj.workshop === 'object'
        ? { ...(skillsObj.workshop as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    const autonomous = (
      workshop.autonomous && typeof workshop.autonomous === 'object'
        ? { ...(workshop.autonomous as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    // OpenClaw 2026.10 retired autonomous.enabled in favor of autonomous.mode.
    if (autonomous.mode !== 'off' || 'enabled' in autonomous) {
      autonomous.mode = 'off';
      delete autonomous.enabled;
      workshop.autonomous = autonomous;
      skillsObj.workshop = workshop;
      skillsModified = true;
      console.log('[sanitize] Disabled skills.workshop.autonomous for ClawX desktop');
    }

    const skillEntries = (
      skillsObj.entries && typeof skillsObj.entries === 'object' && !Array.isArray(skillsObj.entries)
        ? { ...(skillsObj.entries as Record<string, unknown>) }
        : {}
    ) as Record<string, Record<string, unknown>>;
    const skillCreatorEntry = skillEntries[SKILL_CREATOR_SKILL_KEY] || {};
    if (skillCreatorEntry.enabled !== true) {
      skillEntries[SKILL_CREATOR_SKILL_KEY] = {
        ...skillCreatorEntry,
        enabled: true,
      };
      skillsObj.entries = skillEntries;
      skillsModified = true;
      console.log('[sanitize] Enabled bundled skill-creator for direct skill authoring in ClawX desktop');
    }

    if (skillsModified) {
      config.skills = skillsObj;
      modified = true;
    }

    // ── plugins.entries.feishu cleanup ──────────────────────────────
    // Normalize feishu plugin ids dynamically based on the installed manifest.
    // OpenClaw 2026.10.5 uses the official @openclaw/feishu plugin (id
    // "feishu"); legacy installs may still report "openclaw-lark" or
    // "feishu-openclaw-plugin".
    if (typeof plugins === 'object' && !Array.isArray(plugins)) {
      const pluginsObj = plugins as Record<string, unknown>;
      const pEntries = (
        pluginsObj.entries && typeof pluginsObj.entries === 'object' && !Array.isArray(pluginsObj.entries)
          ? pluginsObj.entries
          : {}
      ) as Record<string, Record<string, unknown>>;
      if (!pluginsObj.entries || typeof pluginsObj.entries !== 'object' || Array.isArray(pluginsObj.entries)) {
        pluginsObj.entries = pEntries;
      }

      const allowArr = Array.isArray(pluginsObj.allow) ? pluginsObj.allow as string[] : [];
      if (!Array.isArray(pluginsObj.allow)) {
        pluginsObj.allow = allowArr;
      }

      // ── MiniMax merged-plugin compatibility cleanup ─────────────
      // Newer OpenClaw releases merged the legacy minimax-portal-auth plugin
      // into the canonical "minimax" plugin. Legacy ids may still be accepted
      // in some allowlist paths, but explicit plugins.entries map keys are not
      // consistently normalized upstream, which causes "plugin not found"
      // warnings. Migrate stale ids only when a merged MiniMax plugin is
      // actually installed; otherwise preserve the old plugin for compatibility.
      const miniMaxPluginRegistration = resolveMiniMaxPluginRegistration();
      if (miniMaxPluginRegistration.mergedPlugin) {
        let miniMaxModified = false;
        for (const stalePluginId of miniMaxPluginRegistration.stalePluginIds) {
          const staleAllowIdx = allowArr.indexOf(stalePluginId);
          if (staleAllowIdx !== -1) {
            allowArr.splice(staleAllowIdx, 1);
            miniMaxModified = true;
            console.log(`[sanitize] Removed stale MiniMax plugin from plugins.allow: ${stalePluginId}`);
          }
          if (pEntries[stalePluginId]) {
            delete pEntries[stalePluginId];
            miniMaxModified = true;
            console.log(`[sanitize] Removed stale MiniMax plugin from plugins.entries: ${stalePluginId}`);
          }
        }
        if (miniMaxModified) {
          modified = true;
        }
      }

      // ── acpx legacy config/install cleanup ─────────────────────
      // Older OpenClaw releases allowed plugins.entries.acpx.config.command
      // and expectedVersion overrides. Current bundled acpx schema rejects
      // them, which causes the Gateway to fail validation before startup.
      // Strip those keys and drop stale installs metadata that still points
      // at an older bundled OpenClaw tree so the current bundled plugin can
      // be re-registered cleanly.
      const acpxEntry = isPlainRecord(pEntries.acpx) ? pEntries.acpx as Record<string, unknown> : null;
      const acpxConfig = acpxEntry && isPlainRecord(acpxEntry.config)
        ? acpxEntry.config as Record<string, unknown>
        : null;
      if (acpxConfig) {
        for (const legacyKey of ['command', 'expectedVersion'] as const) {
          if (legacyKey in acpxConfig) {
            delete acpxConfig[legacyKey];
            modified = true;
            console.log(`[sanitize] Removed legacy plugins.entries.acpx.config.${legacyKey}`);
          }
        }
      }

      if (isPlainRecord(pluginsObj.installs) && isPlainRecord(pluginsObj.installs.acpx)) {
        const installs = pluginsObj.installs;
        const acpxInstall = installs.acpx as Record<string, unknown>;
        const currentBundledAcpxDir = join(getOpenClawResolvedDir(), 'dist', 'extensions', 'acpx').replace(/\\/g, '/');
        const sourcePath = typeof acpxInstall.sourcePath === 'string' ? acpxInstall.sourcePath : '';
        const installPath = typeof acpxInstall.installPath === 'string' ? acpxInstall.installPath : '';
        const normalizedSourcePath = sourcePath.replace(/\\/g, '/');
        const normalizedInstallPath = installPath.replace(/\\/g, '/');
        const pointsAtDifferentBundledTree = [normalizedSourcePath, normalizedInstallPath].some(
          (candidate) => candidate.includes('/node_modules/.pnpm/openclaw@') && candidate !== currentBundledAcpxDir,
        );
        const pointsAtMissingPath = (sourcePath && !(await fileExists(sourcePath)))
          || (installPath && !(await fileExists(installPath)));

        if (pointsAtDifferentBundledTree || pointsAtMissingPath) {
          delete installs.acpx;
          if (Object.keys(installs).length === 0) {
            delete pluginsObj.installs;
          }
          modified = true;
          console.log('[sanitize] Removed stale plugins.installs.acpx metadata');
        }
      }

      const installedFeishu = await resolveInstalledFeishuPlugin();
      const {
        modified: feishuModified,
        canonicalFeishuId,
        isFeishuConfigured,
      } = normalizeFeishuPluginRegistration(config, installedFeishu?.id ?? null, installedFeishu?.channelSchema);
      if (feishuModified) modified = true;

      // ── wecom-openclaw-plugin → wecom migration ────────────────
      const LEGACY_WECOM_ID = 'wecom-openclaw-plugin';
      const NEW_WECOM_ID = 'wecom';
      if (Array.isArray(pluginsObj.allow)) {
        const allowArr = pluginsObj.allow as string[];
        const legacyIdx = allowArr.indexOf(LEGACY_WECOM_ID);
        if (legacyIdx !== -1) {
          if (!allowArr.includes(NEW_WECOM_ID)) {
            allowArr[legacyIdx] = NEW_WECOM_ID;
          } else {
            allowArr.splice(legacyIdx, 1);
          }
          console.log(`[sanitize] Migrated plugins.allow: ${LEGACY_WECOM_ID} → ${NEW_WECOM_ID}`);
          modified = true;
        }
      }
      if (pEntries?.[LEGACY_WECOM_ID]) {
        if (!pEntries[NEW_WECOM_ID]) {
          pEntries[NEW_WECOM_ID] = pEntries[LEGACY_WECOM_ID];
        }
        delete pEntries[LEGACY_WECOM_ID];
        console.log(`[sanitize] Migrated plugins.entries: ${LEGACY_WECOM_ID} → ${NEW_WECOM_ID}`);
        modified = true;
      }

      // ── official DingTalk connector → dingtalk identity ─────────
      if (migrateDingTalkPluginRegistrations(config)) {
        modified = true;
        console.log('[sanitize] Normalized DingTalk plugin registration onto dingtalk');
      }
      const dingtalkConfigured = Boolean(
        (config.channels as Record<string, unknown> | undefined)?.[DINGTALK_PLUGIN_ID],
      );
      if (dingtalkConfigured) {
        if (Array.isArray(pluginsObj.allow) && !(pluginsObj.allow as string[]).includes(DINGTALK_PLUGIN_ID)) {
          (pluginsObj.allow as string[]).push(DINGTALK_PLUGIN_ID);
          modified = true;
        }
        if (!pEntries[DINGTALK_PLUGIN_ID]) {
          pEntries[DINGTALK_PLUGIN_ID] = { enabled: true };
          modified = true;
        } else if (pEntries[DINGTALK_PLUGIN_ID].enabled !== true) {
          pEntries[DINGTALK_PLUGIN_ID].enabled = true;
          modified = true;
        }
      } else {
        if (Array.isArray(pluginsObj.allow)) {
          const nextAllow = (pluginsObj.allow as string[]).filter((id) => (
            id !== DINGTALK_PLUGIN_ID && id !== DINGTALK_OFFICIAL_PLUGIN_ID
          ));
          if (nextAllow.length !== (pluginsObj.allow as string[]).length) {
            pluginsObj.allow = nextAllow;
            modified = true;
          }
        }
        if (pEntries[DINGTALK_PLUGIN_ID]) {
          delete pEntries[DINGTALK_PLUGIN_ID];
          modified = true;
        }
        if (pEntries[DINGTALK_OFFICIAL_PLUGIN_ID]) {
          delete pEntries[DINGTALK_OFFICIAL_PLUGIN_ID];
          modified = true;
        }
      }

      // ── external channel plugin registration cleanup ────────────
      // Channel account configuration belongs under channels.<id>. OpenClaw's
      // PluginEntryConfig rejects ClawX's legacy accounts/defaultAccount mirror.
      // Migrate first: some older configs have no channels.<id> copy, and
      // deleting the plugin account map directly would lose their credentials.
      for (const pluginId of ['discord', 'whatsapp', 'qqbot'] as const) {
        const pluginEntry = pEntries[pluginId];
        if (!pluginEntry) continue;

        const legacyAccounts = isPlainRecord(pluginEntry.accounts)
          ? pluginEntry.accounts as Record<string, Record<string, unknown>>
          : null;
        if (legacyAccounts && Object.keys(legacyAccounts).length > 0) {
          const channels = isPlainRecord(config.channels)
            ? config.channels as Record<string, Record<string, unknown>>
            : {};
          const existingSection = isPlainRecord(channels[pluginId])
            ? channels[pluginId]
            : {};
          const channelAccounts = isPlainRecord(existingSection.accounts)
            ? existingSection.accounts as Record<string, Record<string, unknown>>
            : {};
          let migratedAccount = false;

          for (const [accountId, accountConfig] of Object.entries(legacyAccounts)) {
            if (!isPlainRecord(accountConfig) || channelAccounts[accountId]) continue;
            channelAccounts[accountId] = structuredClone(accountConfig);
            migratedAccount = true;
          }

          if (migratedAccount) {
            existingSection.accounts = channelAccounts;
            if (existingSection.enabled === undefined) {
              existingSection.enabled = pluginEntry.enabled !== false;
            }
            if (typeof existingSection.defaultAccount !== 'string' || !existingSection.defaultAccount.trim()) {
              const legacyDefaultAccount = typeof pluginEntry.defaultAccount === 'string'
                && channelAccounts[pluginEntry.defaultAccount]
                ? pluginEntry.defaultAccount
                : Object.keys(channelAccounts).sort((a, b) => {
                  if (a === 'default') return -1;
                  if (b === 'default') return 1;
                  return a.localeCompare(b);
                })[0];
              if (legacyDefaultAccount) {
                existingSection.defaultAccount = legacyDefaultAccount;
              }
            }
            channels[pluginId] = existingSection;
            config.channels = channels;
            modified = true;
            console.log(`[sanitize] Migrated legacy plugins.entries.${pluginId}.accounts to channels.${pluginId}.accounts`);
          }
        }

        if ('accounts' in pluginEntry) {
          delete pluginEntry.accounts;
          modified = true;
        }
        if ('defaultAccount' in pluginEntry) {
          delete pluginEntry.defaultAccount;
          modified = true;
        }
      }

      // OpenClaw 2026.10.5 serves the `qqbot` channel from Tencent QQBot 2.0
      // (plugin id `openclaw-qqbot`); 2026.7.1 used @openclaw/qqbot (`qqbot`).
      if (migrateQQBotPluginRegistrations(config)) {
        modified = true;
        console.log(`[sanitize] Migrated QQBot plugin activation onto ${QQBOT_PLUGIN_ID}`);
      }
      const qqbotChannel = (config.channels as Record<string, Record<string, unknown>> | undefined)?.[QQBOT_CHANNEL_ID];
      const isQQBotConfigured = Boolean(
        qqbotChannel
        && qqbotChannel.enabled !== false
        && Object.keys(qqbotChannel).length > 0
      );
      if (isQQBotConfigured) {
        const qqbotAllow = Array.isArray(pluginsObj.allow) ? pluginsObj.allow as string[] : [];
        if (!qqbotAllow.includes(QQBOT_PLUGIN_ID)) {
          pluginsObj.allow = [...qqbotAllow, QQBOT_PLUGIN_ID];
          modified = true;
        }
        if (!pEntries[QQBOT_PLUGIN_ID] || pEntries[QQBOT_PLUGIN_ID].enabled !== true) {
          pEntries[QQBOT_PLUGIN_ID] = { ...(pEntries[QQBOT_PLUGIN_ID] || {}), enabled: true };
          modified = true;
        }
      }

      // ── qwen-portal → modelstudio migration ────────────────────
      // OpenClaw 2026.3.28 deprecated qwen-portal OAuth (portal.qwen.ai)
      // in favor of Model Studio (DashScope API key).  Clean up legacy
      // qwen-portal-auth plugin entries and qwen-portal provider config.
      const LEGACY_QWEN_PLUGIN_ID = 'qwen-portal-auth';
      if (Array.isArray(pluginsObj.allow)) {
        const allowArr = pluginsObj.allow as string[];
        const legacyIdx = allowArr.indexOf(LEGACY_QWEN_PLUGIN_ID);
        if (legacyIdx !== -1) {
          allowArr.splice(legacyIdx, 1);
          console.log(`[sanitize] Removed deprecated plugin from plugins.allow: ${LEGACY_QWEN_PLUGIN_ID}`);
          modified = true;
        }
      }
      if (pEntries?.[LEGACY_QWEN_PLUGIN_ID]) {
        delete pEntries[LEGACY_QWEN_PLUGIN_ID];
        console.log(`[sanitize] Removed deprecated plugin from plugins.entries: ${LEGACY_QWEN_PLUGIN_ID}`);
        modified = true;
      }

      // Remove deprecated models.providers.qwen-portal
      const LEGACY_QWEN_PROVIDER = 'qwen-portal';
      if (providers[LEGACY_QWEN_PROVIDER]) {
        delete providers[LEGACY_QWEN_PROVIDER];
        console.log(`[sanitize] Removed deprecated provider: ${LEGACY_QWEN_PROVIDER}`);
        modified = true;
      }

      // Clean up qwen-portal OAuth auth profile (no longer functional)
      const authConfig = config.auth as Record<string, unknown> | undefined;
      const authProfiles = authConfig?.profiles as Record<string, unknown> | undefined;
      if (authProfiles?.[LEGACY_QWEN_PROVIDER]) {
        delete authProfiles[LEGACY_QWEN_PROVIDER];
        console.log(`[sanitize] Removed deprecated auth profile: ${LEGACY_QWEN_PROVIDER}`);
        modified = true;
      }


      // ── Remove legacy built-in 'feishu' registration ───────────────
      // ClawX bundles Feishu via the official @openclaw/feishu plugin. On
      // hosts that still resolve the legacy @larksuite/openclaw-lark id, a
      // bare plugins.entries.feishu={enabled:false} record would block the
      // feishu channel owner, so drop it in favor of the resolved plugin id.
      const allowArr2 = Array.isArray(pluginsObj.allow) ? pluginsObj.allow as string[] : [];
      if (isFeishuConfigured) {
        const hasCanonicalFeishu = allowArr2.includes(canonicalFeishuId) || !!pEntries[canonicalFeishuId];
        if (hasCanonicalFeishu && canonicalFeishuId !== 'feishu') {
          const bareFeishuIdx = allowArr2.indexOf('feishu');
          if (bareFeishuIdx !== -1) {
            allowArr2.splice(bareFeishuIdx, 1);
            console.log('[sanitize] Removed bare "feishu" from plugins.allow (legacy Lark plugin is configured)');
            modified = true;
          }
          if (pEntries.feishu) {
            delete pEntries.feishu;
            console.log('[sanitize] Removed legacy plugins.entries.feishu (legacy Lark plugin is configured)');
            modified = true;
          }
        }
      }

      // ── Reconcile built-in channels with restrictive plugin allowlists ──
      // If plugins.allow is active because an external plugin is configured,
      // configured built-in channels must also be present or they will be
      // blocked on restart. If the allowlist only contains built-ins, drop it.
      const configuredBuiltIns = new Set<string>();
      const channelsObj = config.channels as Record<string, Record<string, unknown>> | undefined;
      if (channelsObj && typeof channelsObj === 'object') {
        for (const [channelId, section] of Object.entries(channelsObj)) {
          if (!BUILTIN_CHANNEL_IDS.has(channelId)) continue;
          if (!section || section.enabled === false) continue;
          if (Object.keys(section).length > 0) {
            configuredBuiltIns.add(channelId);
          }
        }
      }

      // Discover all bundled extension IDs so we can clean stale bundled
      // allowlist entries from older OpenClaw versions. Re-add only the
      // ClawX-critical bundled plugins, active provider plugins, and explicitly
      // enabled bundled plugins — not every enabledByDefault provider plugin.
      const bundled = discoverBundledPlugins();
      const installedExtensionIds = await discoverInstalledExtensionPluginIds();
      const loadedPluginIds = await discoverLoadedPluginIdsFromConfig(config);
      const activeProviderIds = collectActiveProviderIdsFromConfig(config, authProfileProviders);

      const explicitlyEnabledBundledPluginIds = Object.keys(pEntries)
        .filter((pluginId) => {
          if (!bundled.all.has(pluginId)) return false;
          const entry = isPlainRecord(pEntries[pluginId]) ? pEntries[pluginId] as Record<string, unknown> : {};
          if (entry.enabled === false) return false;
          if (pluginId === 'feishu' && (!isFeishuConfigured || canonicalFeishuId !== 'feishu')) {
            return false;
          }
          return entry.enabled === true;
        });

      const activeBundledProviderPluginIds = bundled.enabledByDefault.filter((pluginId) => {
        if (pluginId === 'feishu' && (!isFeishuConfigured || canonicalFeishuId !== 'feishu')) {
          return false;
        }
        const manifest = bundled.manifestsById.get(pluginId);
        const providerIds = manifest?.providers ?? [];
        const isProviderPlugin = providerIds.length > 0
          || OPTIONAL_PROVIDER_LIKE_BUNDLED_PLUGIN_IDS.has(pluginId);
        if (!isProviderPlugin) return false;
        return providerIds.some((providerId) => activeProviderIds.has(providerId))
          || activeProviderIds.has(pluginId);
      });

      const requiredBundledPluginIds = Array.from(new Set([
        ...BUNDLED_ALLOWLIST_PRESERVE_IDS,
        ...activeBundledProviderPluginIds,
        ...explicitlyEnabledBundledPluginIds,
      ])).filter((pluginId) => bundled.all.has(pluginId));

      const externalPluginIds: string[] = [];
      for (const pluginId of allowArr2) {
        if (BUILTIN_CHANNEL_IDS.has(pluginId) || bundled.all.has(pluginId)) continue;
        const isConfiguredExternal = Boolean(pEntries[pluginId]);
        const isInstalledExternal = installedExtensionIds.has(pluginId);
        const isLoadedExternal = loadedPluginIds.has(pluginId);
        if (!isConfiguredExternal && !isInstalledExternal && !isLoadedExternal) {
          console.log(`[sanitize] Removed missing external plugin from plugins.allow: ${pluginId}`);
          modified = true;
          continue;
        }
        externalPluginIds.push(pluginId);
      }

      const retainedBundledPluginIds = allowArr2.filter((pluginId) => requiredBundledPluginIds.includes(pluginId));
      let nextAllow = [...new Set([...externalPluginIds, ...retainedBundledPluginIds])];
      if (nextAllow.length > 0) {
        for (const channelId of configuredBuiltIns) {
          if (!nextAllow.includes(channelId)) {
            nextAllow.push(channelId);
            modified = true;
            console.log(`[sanitize] Added configured built-in channel "${channelId}" to plugins.allow`);
          }
        }
        for (const pluginId of requiredBundledPluginIds) {
          if (!nextAllow.includes(pluginId)) {
            nextAllow.push(pluginId);
            modified = true;
            console.log(`[sanitize] Preserved required bundled plugin "${pluginId}" in plugins.allow`);
          }
        }
      }

      if (JSON.stringify(nextAllow) !== JSON.stringify(allowArr2)) {
        if (nextAllow.length > 0) {
          pluginsObj.allow = nextAllow;
        } else {
          delete pluginsObj.allow;
        }
        modified = true;
      }

      if (Array.isArray(pluginsObj.allow) && pluginsObj.allow.length === 0) {
        delete pluginsObj.allow;
        modified = true;
      }
      if (pluginsObj.entries && Object.keys(pEntries).length === 0) {
        delete pluginsObj.entries;
        modified = true;
      }
      const pluginKeysExcludingEnabled = Object.keys(pluginsObj).filter((key) => key !== 'enabled');
      if (pluginsObj.enabled === true && pluginKeysExcludingEnabled.length === 0) {
        delete pluginsObj.enabled;
        modified = true;
      }
      if (Object.keys(pluginsObj).length === 0) {
        delete config.plugins;
        modified = true;
      }
    }

    // ── channels default-account migration and cleanup ─────────────
    // Most OpenClaw channel plugins/built-ins read the default account's
    // credentials from the top level of `channels.<type>`.  Mirror them
    // there so the runtime can discover them.
    //
    // Channels whose top-level schema (additionalProperties:false) does NOT
    // include `defaultAccount` but DOES include `accounts`. Official DingTalk
    // 0.8.25 accepts `defaultAccount`, so nothing is stripped here.
    const channelsObj = config.channels as Record<string, Record<string, unknown>> | undefined;
    const CHANNELS_OMIT_DEFAULT_ACCOUNT_KEY = new Set<string>();

    if (channelsObj && typeof channelsObj === 'object') {
      for (const [channelType, section] of Object.entries(channelsObj)) {
        if (!section || typeof section !== 'object') continue;

        // Channels that accept accounts but not defaultAccount:
        // strip defaultAccount only.
        if (CHANNELS_OMIT_DEFAULT_ACCOUNT_KEY.has(channelType) && 'defaultAccount' in section) {
          delete section['defaultAccount'];
          modified = true;
          console.log(`[sanitize] Removed incompatible 'defaultAccount' from channels.${channelType}`);
        }

        // Mirror missing keys from default account to top level.
        const accounts = section.accounts as Record<string, Record<string, unknown>> | undefined;
        const defaultAccountId =
          typeof section.defaultAccount === 'string' && section.defaultAccount.trim()
              ? section.defaultAccount
              : 'default';
        const defaultAccountData = accounts?.[defaultAccountId] ?? accounts?.['default'];
        if (!defaultAccountData || typeof defaultAccountData !== 'object') continue;
        let mirrored = false;
        for (const [key, value] of Object.entries(defaultAccountData)) {
          if (!(key in section)) {
            section[key] = value;
            mirrored = true;
          }
        }
        if (mirrored) {
          modified = true;
          console.log(`[sanitize] Mirrored ${channelType} default account credentials to top-level channels.${channelType}`);
        }

        if (channelType === 'discord') {
          const sanitizeDiscordGuildChannelConfig = (channelConfig: unknown): boolean => {
            if (!channelConfig || typeof channelConfig !== 'object' || Array.isArray(channelConfig)) return false;
            const channelRecord = channelConfig as Record<string, unknown>;
            let channelModified = false;
            if (channelRecord.allow === false && channelRecord.enabled === undefined) {
              channelRecord.enabled = false;
              channelModified = true;
            }
            for (const key of ['allow']) {
              if (key in channelRecord) {
                delete channelRecord[key];
                channelModified = true;
              }
            }
            return channelModified;
          };
          const sanitizeDiscordGuilds = (target: Record<string, unknown>): boolean => {
            const guilds = target.guilds;
            if (!guilds || typeof guilds !== 'object' || Array.isArray(guilds)) return false;
            let guildsModified = false;
            for (const guildConfig of Object.values(guilds as Record<string, unknown>)) {
              if (!guildConfig || typeof guildConfig !== 'object' || Array.isArray(guildConfig)) continue;
              const channels = (guildConfig as Record<string, unknown>).channels;
              if (!channels || typeof channels !== 'object' || Array.isArray(channels)) continue;
              for (const channelConfig of Object.values(channels as Record<string, unknown>)) {
                guildsModified = sanitizeDiscordGuildChannelConfig(channelConfig) || guildsModified;
              }
            }
            return guildsModified;
          };

          const sanitizedTopLevel = sanitizeDiscordGuilds(section);
          const sanitizedAccounts = Object.values(accounts ?? {}).some((accountConfig) => (
            accountConfig && typeof accountConfig === 'object' && sanitizeDiscordGuilds(accountConfig)
          ));
          if (sanitizedTopLevel || sanitizedAccounts) {
            modified = true;
            console.log('[sanitize] Removed incompatible Discord channel allow flags');
          }
        }
      }
    }

    // OpenClaw 2026.10.5 validates channels.qqbot against the Tencent QQBot
    // 2.0 schema. Migrate the account shape ClawX 0.6.x wrote; approval and
    // secret-file policies remain for OpenClaw Doctor.
    if (migrateQQBotChannelSection(config)) {
      modified = true;
      console.log('[sanitize] Migrated channels.qqbot to the Tencent QQBot 2.0 account shape');
    }

    const migratedApiProtocols = repairLegacyApiProtocolEntriesInConfig(config);
    if (migratedApiProtocols.length > 0) {
      modified = true;
      console.log(`[sanitize] Migrated legacy models.providers api protocol for: ${migratedApiProtocols.join(', ')}`);
    }

    const repairedCodexBaseUrls = repairOpenAiCodexOAuthProviderEntriesInConfig(config);
    if (repairedCodexBaseUrls.length > 0) {
      modified = true;
      console.log(`[sanitize] Repaired OpenAI Codex OAuth baseUrl for: ${repairedCodexBaseUrls.join(', ')}`);
    }

    const migratedCodexRuntime = migrateOpenAiCodexOAuthRuntimeToOpenAiInConfig(config);
    if (migratedCodexRuntime.length > 0) {
      modified = true;
      console.log(`[sanitize] Migrated legacy OpenAI Codex OAuth runtime: ${migratedCodexRuntime.join(', ')}`);
    }

    const pinnedProviderRuntimes = applyOpenClawProviderAgentRuntimePinsToConfig(config);
    if (pinnedProviderRuntimes.length > 0) {
      modified = true;
      console.log(`[sanitize] Pinned embedded agent runtime for models.providers entries: ${pinnedProviderRuntimes.join(', ')}`);
    }

    if (healAnthropicMessagesMaxTokensInConfig(config)) {
      modified = true;
    }

    if (modified) {
      normalizeAgentsDefaultsCompactionMode(config);
      console.log('[sanitize] openclaw.json sanitized successfully');
    }
  });
}

export { getProviderEnvVar } from './provider-registry';
