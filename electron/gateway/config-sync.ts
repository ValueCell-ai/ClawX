import { app } from 'electron';
import path from 'path';
import { existsSync, readFileSync, mkdirSync, readdirSync, symlinkSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

function fsPath(filePath: string): string {
  if (process.platform !== 'win32') return filePath;
  if (!filePath) return filePath;
  if (filePath.startsWith('\\\\?\\')) return filePath;
  const windowsPath = filePath.replace(/\//g, '\\');
  if (!path.win32.isAbsolute(windowsPath)) return windowsPath;
  if (windowsPath.startsWith('\\\\')) {
    return `\\\\?\\UNC\\${windowsPath.slice(2)}`;
  }
  return `\\\\?\\${windowsPath}`;
}
import { getAllSettings } from '../utils/store';
import { getApiKey, getDefaultProvider, getProvider } from '../utils/secure-storage';
import { getProviderEnvVar, getKeyableProviderTypes } from '../utils/provider-registry';
import {
  getOpenClawConfigDir,
  getOpenClawDir,
  getOpenClawEntryPath,
  getOpenClawResolvedDir,
  getOpenClawSkillsDir,
  isOpenClawPresent,
} from '../utils/paths';
import { getUvMirrorEnv } from '../utils/uv-env';
import { cleanupDanglingWeChatPluginState, listConfiguredChannelsFromConfig, readOpenClawConfig } from '../utils/channel-config';
import {
  sanitizeOpenClawConfig,
  batchSyncConfigFields,
  syncFeishuPluginRegistrationWithInstalledPlugin,
} from '../utils/openclaw-auth';
import { buildProxyEnv, resolveProxySettings } from '../utils/proxy';
import { syncProxyConfigToOpenClaw } from '../utils/openclaw-proxy';
import { withPrelaunchConfigMigration } from './config-delivery';
import { logger } from '../utils/logger';
import { prependPathEntry } from '../utils/env-path';
import { ensureDingTalkDwsInstalled, resolveDingTalkDwsBinDir } from '../utils/dingtalk-dws';
import { ensurePluginInstalled, buildCandidateSources, repairTrustedOfficialPluginInstallRecords, removeTrustedOfficialPluginInstallRecord, removeLegacyOfficialDingTalkExtension } from '../utils/plugin-install';
import { ensureClawXPluginCapabilityConsent } from '../utils/plugin-capability-consent';
import { safeRmSync } from '../utils/safe-fs';
import { CLAWX_OPENAI_IMAGE_PROVIDER_KEY } from '../utils/openclaw-image-relay-constants';
import { readImageGenerationModelValue } from '../utils/openclaw-media-models';
import {
  ensureOpenClawUpgradeSnapshot,
  quarantineLegacyUpdateCheckState,
} from '../utils/openclaw-upgrade-snapshot';
import { openCronSnapshot, prepareCronInferenceMigration, prepareCronTimeoutMigration } from '../utils/openclaw-cron-migration';
import { writeCronInferenceLaunchManifest, type GatewayStartupPreparationResult } from './cron-inference-continuity';
import { stripSystemdSupervisorEnv, withCronMigrationManifestEnv, withCuaConnectionFileEnv } from './config-sync-env';
import { cleanupAgentsSymlinkedSkills, cleanupStalePluginRuntimeDeps } from './skills-symlink-cleanup';
import {
  buildPrelaunchMaintenanceCacheKey,
  directoryChildrenSignature,
  pathSignature,
  runCachedPrelaunchMaintenanceTask,
  runCachedPrelaunchMaintenanceTaskAsync,
  type PrelaunchMaintenanceRunResult,
  type PrelaunchMaintenanceTaskName,
} from './prelaunch-maintenance-cache';


export interface GatewayLaunchContext {
  appSettings: Awaited<ReturnType<typeof getAllSettings>>;
  openclawDir: string;
  entryScript: string;
  gatewayArgs: string[];
  forkEnv: Record<string, string | undefined>;
  mode: 'dev' | 'packaged';
  binPathExists: boolean;
  loadedProviderKeyCount: number;
  proxySummary: string;
  channelStartupSummary: string;
}

export interface GatewayPrelaunchSyncSummary {
  timingsMs: Record<string, number>;
  maintenance: Partial<Record<PrelaunchMaintenanceTaskName, PrelaunchMaintenanceRunResult>>;
  configuredChannels: string[];
}

// ── Auto-upgrade bundled plugins on startup ──────────────────────

const CHANNEL_PLUGIN_MAP: Record<string, { dirName: string; npmName: string }> = {
  dingtalk: { dirName: 'dingtalk', npmName: '@dingtalk-real-ai/dingtalk-connector' },
  wecom: { dirName: 'wecom', npmName: '@wecom/wecom-openclaw-plugin' },
  feishu: { dirName: 'feishu-openclaw-plugin', npmName: '@openclaw/feishu' },
  discord: { dirName: 'discord', npmName: '@openclaw/discord' },
  qqbot: { dirName: 'qqbot', npmName: '@tencent-connect/openclaw-qqbot' },
  whatsapp: { dirName: 'whatsapp', npmName: '@openclaw/whatsapp' },

  'openclaw-weixin': { dirName: 'openclaw-weixin', npmName: '@tencent-weixin/openclaw-weixin' },
  [CLAWX_OPENAI_IMAGE_PROVIDER_KEY]: { dirName: CLAWX_OPENAI_IMAGE_PROVIDER_KEY, npmName: 'clawx-openai-image-plugin' },
};

/**
 * OpenClaw ships some channel plugins as bundled extensions under
 * dist/extensions/. If ClawX previously mirrored one of those ids into
 * ~/.openclaw/extensions/, the stale copy overrides the bundled plugin.
 * Only remove extension copies whose id is actually bundled in the
 * currently resolved OpenClaw runtime (e.g. telegram in 2026.6.10).
 */
function listBundledOpenClawExtensionPluginIds(): string[] {
  const extensionsDir = join(getOpenClawResolvedDir(), 'dist', 'extensions');
  if (!existsSync(fsPath(extensionsDir))) {
    return [];
  }

  const pluginIds: string[] = [];
  for (const entry of readdirSync(fsPath(extensionsDir), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;

    const manifestPath = join(extensionsDir, entry.name, 'openclaw.plugin.json');
    if (!existsSync(fsPath(manifestPath))) continue;

    try {
      const parsed = JSON.parse(readFileSync(fsPath(manifestPath), 'utf-8')) as { id?: unknown };
      if (typeof parsed.id === 'string' && parsed.id.trim()) {
        pluginIds.push(parsed.id.trim());
      }
    } catch {
      // ignore malformed manifests
    }
  }

  return pluginIds;
}

function cleanupStaleBuiltInExtensions(): void {
  if (process.platform === 'win32' && app.isPackaged &&
      !existsSync(fsPath(join(homedir(), '.openclaw', 'extensions')))) return;
  for (const ext of listBundledOpenClawExtensionPluginIds()) {
    const extDir = join(homedir(), '.openclaw', 'extensions', ext);
    if (existsSync(fsPath(extDir))) {
      logger.info(`[plugin] Removing stale built-in extension copy: ${ext}`);
      try {
        safeRmSync(fsPath(extDir));
      } catch (err) {
        logger.warn(`[plugin] Failed to remove stale extension ${ext}:`, err);
      }
    }
  }
}

function readPluginPackageMetadata(pkgJsonPath: string): { name: string | null; version: string | null } {
  try {
    const raw = readFileSync(fsPath(pkgJsonPath), 'utf-8');
    const parsed = JSON.parse(raw) as { name?: string; version?: string };
    return {
      name: typeof parsed.name === 'string' ? parsed.name : null,
      version: typeof parsed.version === 'string' ? parsed.version : null,
    };
  } catch {
    return { name: null, version: null };
  }
}

function measureSync<T>(timings: Record<string, number>, key: string, fn: () => T): T {
  const startedAt = Date.now();
  try {
    return fn();
  } finally {
    timings[key] = Date.now() - startedAt;
  }
}

async function measureAsync<T>(timings: Record<string, number>, key: string, fn: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  try {
    return await fn();
  } finally {
    timings[key] = Date.now() - startedAt;
  }
}

function appVersionForCache(): string {
  try {
    return app.getVersion();
  } catch {
    return 'unknown';
  }
}

export function provisionConfiguredDingTalkDws(configuredChannels: readonly string[]): boolean {
  if (!configuredChannels.includes('dingtalk')) return true;
  const result = ensureDingTalkDwsInstalled({ probeAuth: false });
  if (!result.installed) {
    logger.warn(`[plugin] DingTalk workspace CLI: ${result.warning ?? 'installation_failed'}`);
  }
  return result.installed;
}

/**
 * Auto-upgrade all configured channel plugins before Gateway start.
 * - Packaged mode: uses bundled plugins from resources/ (includes deps)
 * - Dev mode: falls back to node_modules/ with pnpm-aware dep collection
 */
export async function ensureConfiguredPluginsUpgraded(configuredChannels: string[]): Promise<boolean> {
  let succeeded = true;
  for (const channelType of configuredChannels) {
    const pluginInfo = CHANNEL_PLUGIN_MAP[channelType];
    if (!pluginInfo) continue;
    try {
      const result = await ensurePluginInstalled(pluginInfo.dirName, buildCandidateSources(pluginInfo.dirName), channelType);
      if (!result.installed) {
        logger.warn(`[plugin] Failed to prepare ${channelType}: ${result.warning ?? 'installation_failed'}`);
        succeeded = false;
      }
    } catch (error) {
      logger.warn(`[plugin] Failed to prepare ${channelType}:`, error);
      succeeded = false;
    }
  }
  return succeeded;
}

/**
 * Remove channel plugin extensions from ~/.openclaw/extensions/ when their
 * corresponding channel is no longer configured.  This prevents the Gateway
 * from scanning residual plugin manifests that were installed by a previous
 * configuration but are no longer needed.
 */
function cleanupUnconfiguredChannelPlugins(configuredChannels: string[]): boolean {
  let succeeded = true;
  const configuredSet = new Set(configuredChannels);

  for (const [channelType, pluginInfo] of Object.entries(CHANNEL_PLUGIN_MAP)) {
    if (configuredSet.has(channelType)) continue;

    const { dirName } = pluginInfo;
    const targetDir = join(homedir(), '.openclaw', 'extensions', dirName);
    if (!existsSync(fsPath(targetDir))) continue;

    logger.info(`[plugin] Removing unconfigured channel plugin: ${channelType} (${dirName})`);
    try {
      safeRmSync(fsPath(targetDir));
    } catch (err) {
      logger.warn(`[plugin] Failed to remove unconfigured channel plugin ${channelType}:`, err);
      succeeded = false;
    }
  }
  return succeeded;
}

async function cleanupUnconfiguredChannelPluginInstallRecords(configuredChannels: string[]): Promise<void> {
  const configuredSet = new Set(configuredChannels);
  for (const [channelType, { dirName }] of Object.entries(CHANNEL_PLUGIN_MAP)) {
    if (configuredSet.has(channelType)) continue;
    // Metadata can outlive the directory (for example after an interrupted
    // 2026.6.10 → 2026.7.1 migration). OpenClaw validates tracked records even
    // when the channel is no longer configured, so reconcile this on every
    // launch rather than hiding it behind the directory-maintenance cache.
    await removeTrustedOfficialPluginInstallRecord(dirName);
  }
}

function resolveImageGenerationPrimary(config: unknown): string | null {
  if (!config || typeof config !== 'object') return null;
  const agents = (config as { agents?: unknown }).agents;
  if (!agents || typeof agents !== 'object') return null;
  const defaults = (agents as { defaults?: unknown }).defaults;
  if (!defaults || typeof defaults !== 'object') return null;
  const imageGenerationModel = readImageGenerationModelValue(defaults as Record<string, unknown>);
  if (typeof imageGenerationModel === 'string') return imageGenerationModel.trim() || null;
  if (imageGenerationModel && typeof imageGenerationModel === 'object') {
    const primary = (imageGenerationModel as { primary?: unknown }).primary;
    return typeof primary === 'string' && primary.trim() ? primary.trim() : null;
  }
  return null;
}

function withConfiguredImageGenerationPlugins(configuredChannels: string[], rawConfig: unknown): string[] {
  const next = [...configuredChannels];
  const primary = resolveImageGenerationPrimary(rawConfig);
  const provider = primary?.includes('/') ? primary.slice(0, primary.indexOf('/')).trim() : primary;
  if (provider === CLAWX_OPENAI_IMAGE_PROVIDER_KEY && !next.includes(CLAWX_OPENAI_IMAGE_PROVIDER_KEY)) {
    next.push(CLAWX_OPENAI_IMAGE_PROVIDER_KEY);
  }
  return next;
}

/** Disabled accounts still own plugin data and need a compatible schema. */
export function retainedChannelPluginsForMaintenance(active: string[], rawConfig: unknown): string[] {
  const retained = new Set(active);
  const channels = (rawConfig as { channels?: Record<string, unknown> } | null)?.channels;
  if (channels && typeof channels === 'object') {
    for (const [id, config] of Object.entries(channels)) {
      // Feishu deliberately keeps the starting-main maintenance policy.
      if (id !== 'feishu' && CHANNEL_PLUGIN_MAP[id] && config && typeof config === 'object'
        && !Array.isArray(config) && Object.keys(config).length > 0) retained.add(id);
    }
  }
  return [...retained];
}

function buildPluginSourceSignatures(configuredChannels: string[]): Record<string, unknown> {
  const signatures: Record<string, unknown> = {};
  for (const channelType of [...configuredChannels].sort()) {
    const pluginInfo = CHANNEL_PLUGIN_MAP[channelType];
    if (!pluginInfo) continue;
    const bundledSources = buildCandidateSources(pluginInfo.dirName);
    const bundledDir = bundledSources.find((dir) => existsSync(fsPath(join(dir, 'openclaw.plugin.json'))));
    const devPkgPath = join(process.cwd(), 'node_modules', ...pluginInfo.npmName.split('/'));
    const sourceDir = bundledDir || (!app.isPackaged ? devPkgPath : '');
    signatures[channelType] = sourceDir
      ? {
        sourceDir,
        packageMetadata: readPluginPackageMetadata(join(sourceDir, 'package.json')),
        manifest: pathSignature(join(sourceDir, 'openclaw.plugin.json')),
        packageJson: pathSignature(join(sourceDir, 'package.json')),
      }
      : 'missing';
  }
  return signatures;
}

export function buildPluginMaintenanceCacheKey(
  openclawDir: string,
  configuredChannels: string[],
  extensionsDir = join(homedir(), '.openclaw', 'extensions'),
): string {
  // Child directory mtimes don't change when a manifest is overwritten in place.
  // Including installed manifests also retires keys from before descriptor repair.
  const installedManifests: Record<string, string> = {};
  for (const channel of configuredChannels) {
    const plugin = CHANNEL_PLUGIN_MAP[channel];
    if (plugin) installedManifests[channel] = pathSignature(join(extensionsDir, plugin.dirName, 'openclaw.plugin.json'));
  }
  return buildPrelaunchMaintenanceCacheKey({
    task: 'plugin-maintenance',
    appVersion: appVersionForCache(),
    openclawDir,
    runtimePackage: readPluginPackageMetadata(join(openclawDir, 'package.json')),
    cwd: process.cwd(),
    configuredChannels: [...configuredChannels].sort(),
    extensionsDir: directoryChildrenSignature(extensionsDir),
    installedManifests,
    sourceSignatures: buildPluginSourceSignatures(configuredChannels),
  });
}

function buildSkillsSymlinkCleanupCacheKey(openclawDir: string): string {
  const workspaceSkillsDir = join(getOpenClawConfigDir(), 'workspace', 'skills');
  return buildPrelaunchMaintenanceCacheKey({
    task: 'skills-symlink-cleanup',
    appVersion: appVersionForCache(),
    openclawDir,
    skillsDir: getOpenClawSkillsDir(),
    skillsDirSignature: directoryChildrenSignature(getOpenClawSkillsDir()),
    workspaceSkillsDir,
    workspaceSkillsDirSignature: directoryChildrenSignature(workspaceSkillsDir),
  });
}

function buildRuntimeDepsCleanupCacheKey(openclawDir: string): string {
  const runtimeDepsDir = join(getOpenClawConfigDir(), 'plugin-runtime-deps');
  return buildPrelaunchMaintenanceCacheKey({
    task: 'runtime-deps-cleanup',
    appVersion: appVersionForCache(),
    openclawDir,
    currentOpenClawDir: getOpenClawResolvedDir(),
    runtimeDepsDir,
    runtimeDepsDirSignature: directoryChildrenSignature(runtimeDepsDir),
  });
}

/**
 * Ensure extension-specific packages are resolvable from shared dist/ chunks.
 *
 * OpenClaw's Rollup bundler creates shared chunks in dist/ (e.g.
 * sticker-cache-*.js) that eagerly `import "grammy"`.  ESM bare specifier
 * resolution walks from the importing file's directory upward:
 *   dist/node_modules/ → openclaw/node_modules/ → …
 * It does NOT search `dist/extensions/telegram/node_modules/`.
 *
 * NODE_PATH only works for CJS require(), NOT for ESM import statements.
 *
 * Fix: create symlinks in openclaw/node_modules/ pointing to packages in
 * dist/extensions/<ext>/node_modules/.  This makes the standard ESM
 * resolution algorithm find them.  Skip-if-exists avoids overwriting
 * openclaw's own deps (they take priority).
 */
let _extensionDepsLinked = false;

/**
 * Reset the extension-deps-linked cache so the next
 * ensureExtensionDepsResolvable() call re-scans and links.
 * Called before each Gateway launch to pick up newly installed extensions.
 */
export function resetExtensionDepsLinked(): void {
  _extensionDepsLinked = false;
}

function ensureExtensionDepsResolvable(openclawDir: string): void {
  if (_extensionDepsLinked) return;

  const extDir = join(openclawDir, 'dist', 'extensions');
  const topNM = join(openclawDir, 'node_modules');
  let linkedCount = 0;

  try {
    if (!existsSync(extDir)) return;

    for (const ext of readdirSync(extDir, { withFileTypes: true })) {
      if (!ext.isDirectory()) continue;
      const extNM = join(extDir, ext.name, 'node_modules');
      if (!existsSync(extNM)) continue;

      for (const pkg of readdirSync(extNM, { withFileTypes: true })) {
        if (pkg.name === '.bin') continue;

        if (pkg.name.startsWith('@')) {
          // Scoped package — iterate sub-entries
          const scopeDir = join(extNM, pkg.name);
          let scopeEntries;
          try { scopeEntries = readdirSync(scopeDir, { withFileTypes: true }); } catch { continue; }
          for (const sub of scopeEntries) {
            if (!sub.isDirectory()) continue;
            const dest = join(topNM, pkg.name, sub.name);
            if (existsSync(dest)) continue;
            try {
              mkdirSync(join(topNM, pkg.name), { recursive: true });
              symlinkSync(join(scopeDir, sub.name), dest);
              linkedCount++;
            } catch { /* skip on error — non-fatal */ }
          }
        } else {
          const dest = join(topNM, pkg.name);
          if (existsSync(dest)) continue;
          try {
            mkdirSync(topNM, { recursive: true });
            symlinkSync(join(extNM, pkg.name), dest);
            linkedCount++;
          } catch { /* skip on error — non-fatal */ }
        }
      }
    }
  } catch {
    // extensions dir may not exist or be unreadable — non-fatal
  }

  if (linkedCount > 0) {
    logger.info(`[extension-deps] Linked ${linkedCount} extension packages into ${topNM}`);
  }

  _extensionDepsLinked = true;
}

// ── Pre-launch sync ──────────────────────────────────────────────

export async function syncGatewayConfigBeforeLaunch(
  appSettings: Awaited<ReturnType<typeof getAllSettings>>,
  openclawDir: string,
): Promise<GatewayPrelaunchSyncSummary> {
  return withPrelaunchConfigMigration(() => synchronizePrelaunchConfig(appSettings, openclawDir));
}

async function synchronizePrelaunchConfig(
  appSettings: Awaited<ReturnType<typeof getAllSettings>>,
  openclawDir: string,
): Promise<GatewayPrelaunchSyncSummary> {
  const timingsMs: Record<string, number> = {};
  const maintenance: GatewayPrelaunchSyncSummary['maintenance'] = {};
  let configuredChannels: string[] = [];

  // Reset the extension-deps cache so that newly installed extensions
  // (e.g. user added a channel while the app was running) get their
  // node_modules linked on the next Gateway spawn.
  resetExtensionDepsLinked();

  await measureAsync(timingsMs, 'proxySyncMs', async () => {
    await syncProxyConfigToOpenClaw(appSettings, { preserveExistingWhenDisabled: true });
  });

  try {
    await measureAsync(timingsMs, 'sanitizeMs', sanitizeOpenClawConfig);
  } catch (err) {
    logger.warn('Failed to sanitize openclaw.json:', err);
  }

  try {
    await measureAsync(timingsMs, 'wechatStateCleanupMs', cleanupDanglingWeChatPluginState);
  } catch (err) {
    logger.warn('Failed to clean dangling WeChat plugin state before launch:', err);
  }

  // Remove stale copies of built-in extensions (Discord, Telegram) that
  // override OpenClaw's working built-in plugins and break channel loading.
  try {
    measureSync(timingsMs, 'staleBuiltinExtensionCleanupMs', cleanupStaleBuiltInExtensions);
  } catch (err) {
    logger.warn('Failed to clean stale built-in extensions:', err);
  }

  // Remove stray symlinks under ~/.openclaw/skills whose realpath resolves
  // inside ~/.agents/skills.  OpenClaw's hardened skill loader rejects these
  // on every launch (reason=symlink-escape) and the underlying skills are
  // still discovered via the agents-skills-personal source, so the symlinks
  // are pure log noise.  Transitional workaround for openclaw/openclaw#59219.
  try {
    const result = measureSync(timingsMs, 'skillsCleanupMs', () => runCachedPrelaunchMaintenanceTask(
      'skills-symlink-cleanup',
      () => buildSkillsSymlinkCleanupCacheKey(openclawDir),
      () => (cleanupAgentsSymlinkedSkills().failed ?? 0) === 0,
    ));
    maintenance['skills-symlink-cleanup'] = result;
  } catch (err) {
    logger.warn('Failed to clean .agents/skills-targeted skill symlinks:', err);
  }

  // Remove stale OpenClaw runtime-deps cache roots that point at an older
  // worktree/package.  Those symlink trees can make Gateway plugin setup spend
  // a long time in synchronous fs.open/copy calls before the RPC router is
  // responsive.
  try {
    const result = measureSync(timingsMs, 'runtimeDepsCleanupMs', () => runCachedPrelaunchMaintenanceTask(
      'runtime-deps-cleanup',
      () => buildRuntimeDepsCleanupCacheKey(openclawDir),
      () => (cleanupStalePluginRuntimeDeps().failed ?? 0) === 0,
    ));
    maintenance['runtime-deps-cleanup'] = result;
  } catch (err) {
    logger.warn('Failed to clean stale OpenClaw plugin runtime deps:', err);
  }

  // Auto-upgrade installed plugins before Gateway starts so that
  // the plugin manifest ID matches what sanitize wrote to the config.
  // Only install/upgrade plugins for channels that are actually configured
  // in openclaw.json — do NOT expand the list from plugins.allow.
  try {
    let maintainedPlugins: string[] = [];
    configuredChannels = await measureAsync(timingsMs, 'configuredChannelsMs', async () => {
      const rawCfg = await readOpenClawConfig();
      const active = withConfiguredImageGenerationPlugins(
        await listConfiguredChannelsFromConfig(rawCfg),
        rawCfg,
      );
      maintainedPlugins = retainedChannelPluginsForMaintenance(active, rawCfg);
      return active;
    });

    const result = await measureAsync(timingsMs, 'pluginMaintenanceMs', () => runCachedPrelaunchMaintenanceTaskAsync(
      'plugin-maintenance',
      () => buildPluginMaintenanceCacheKey(openclawDir, maintainedPlugins),
      async () => {
        const upgradeOk = await ensureConfiguredPluginsUpgraded(maintainedPlugins);
        const cleanupOk = cleanupUnconfiguredChannelPlugins(maintainedPlugins);
        return upgradeOk && cleanupOk;
      },
    ));
    maintenance['plugin-maintenance'] = result;
    if (result.reason === 'task-failed') throw new Error('Configured channel plugin maintenance failed; restart ClawX to retry from the retained upgrade snapshot.');

    if (configuredChannels.includes('feishu')) {
      await syncFeishuPluginRegistrationWithInstalledPlugin();
    }

    // This legacy directory can coexist with ClawX's remapped `dingtalk`
    // mirror and create a second Stream client. Remove it on upgrade before
    // Gateway starts, but only after the canonical official mirror exists.
    if (maintainedPlugins.includes('dingtalk')) {
      removeLegacyOfficialDingTalkExtension({ requireCanonicalMirror: true });
    } else {
      removeLegacyOfficialDingTalkExtension();
    }

    // Always refresh trusted install metadata through ClawX — this must not
    // be skipped when plugin-maintenance is cache-hit, otherwise official
    // external plugins like WhatsApp fail openKeyedStore at runtime.
    await measureAsync(timingsMs, 'trustedPluginInstallSyncMs', async () => {
      await cleanupUnconfiguredChannelPluginInstallRecords(maintainedPlugins);
      await repairTrustedOfficialPluginInstallRecords();
    });
  } catch (err) {
    logger.warn('Failed to auto-upgrade plugins:', err);
    throw err;
  }

  // Runs offline before Gateway start: with a Gateway up, the CLI would apply
  // the change through the running runtime and restart the channel.
  try {
    await measureAsync(timingsMs, 'pluginCapabilityConsentMs', async () => {
      const config = await readOpenClawConfig() as Record<string, unknown>;
      await ensureClawXPluginCapabilityConsent(config);
    });
  } catch (err) {
    logger.warn('[plugin] Failed to record capability consent for ClawX plugins:', err);
  }

  // Existing users do not pass through channels.saveConfig after an upgrade.
  // Provision dws independently of the plugin-maintenance cache and plugin
  // metadata repair so a failed attempt can be retried on the next launch.
  try {
    measureSync(timingsMs, 'dingtalkDwsMs', () => provisionConfiguredDingTalkDws(configuredChannels));
  } catch (err) {
    // dws powers optional office skills; its absence must not block chat.
    logger.warn('[plugin] Failed to provision DingTalk workspace CLI:', err);
  }

  // Batch gateway token, browser config, and session idle into one read+write cycle.
  try {
    await measureAsync(timingsMs, 'configFieldSyncMs', async () => {
      await batchSyncConfigFields(appSettings.gatewayToken);
    });
  } catch (err) {
    logger.warn('Failed to batch-sync config fields to openclaw.json:', err);
  }

  return {
    timingsMs,
    maintenance,
    configuredChannels,
  };
}

async function loadProviderEnv(): Promise<{ providerEnv: Record<string, string>; loadedProviderKeyCount: number }> {
  const providerEnv: Record<string, string> = {};
  const providerTypes = getKeyableProviderTypes();
  let loadedProviderKeyCount = 0;

  try {
    const defaultProviderId = await getDefaultProvider();
    if (defaultProviderId) {
      const defaultProvider = await getProvider(defaultProviderId);
      const defaultProviderType = defaultProvider?.type;
      const defaultProviderKey = await getApiKey(defaultProviderId);
      if (defaultProviderType && defaultProviderKey) {
        const envVar = getProviderEnvVar(defaultProviderType);
        if (envVar) {
          providerEnv[envVar] = defaultProviderKey;
          loadedProviderKeyCount++;
        }
      }
    }
  } catch (err) {
    logger.warn('Failed to load default provider key for environment injection:', err);
  }

  for (const providerType of providerTypes) {
    try {
      const key = await getApiKey(providerType);
      if (key) {
        const envVar = getProviderEnvVar(providerType);
        if (envVar) {
          providerEnv[envVar] = key;
          loadedProviderKeyCount++;
        }
      }
    } catch (err) {
      logger.warn(`Failed to load API key for ${providerType}:`, err);
    }
  }

  return { providerEnv, loadedProviderKeyCount };
}

async function resolveChannelStartupPolicy(): Promise<{
  skipChannels: boolean;
  channelStartupSummary: string;
}> {
  try {
    const rawCfg = await readOpenClawConfig();
    const configuredChannels = await listConfiguredChannelsFromConfig(rawCfg);
    if (configuredChannels.length === 0) {
      return {
        skipChannels: true,
        channelStartupSummary: 'skipped(no configured channels)',
      };
    }

    return {
      skipChannels: false,
      channelStartupSummary: `enabled(${configuredChannels.join(',')})`,
    };
  } catch (error) {
    logger.warn('Failed to determine configured channels for gateway launch:', error);
    return {
      skipChannels: false,
      channelStartupSummary: 'enabled(unknown)',
    };
  }
}

export async function prepareGatewayLaunchContext(
  port: number,
  prepareRuntime?: () => Promise<GatewayStartupPreparationResult | void>,
): Promise<GatewayLaunchContext> {
  const timingsMs: Record<string, number> = {};
  const totalStartedAt = Date.now();
  const openclawDir = getOpenClawDir();
  const entryScript = getOpenClawEntryPath();
  let cronMigrationManifest: string | undefined;
  let cronTimeoutManifest: string | undefined;

  if (!isOpenClawPresent()) {
    throw new Error(`OpenClaw package not found at: ${openclawDir}`);
  }

  await measureAsync(timingsMs, 'upgradeSnapshotMs', async () => {
    const snapshot = await ensureOpenClawUpgradeSnapshot();
    if (snapshot.status === 'created') {
      logger.info(`[upgrade] Created OpenClaw pre-migration snapshot (${snapshot.files.length} files): ${snapshot.snapshotDir}`);
    }
    const evidence = openCronSnapshot(snapshot.snapshotDir);
    try {
      const migration = await prepareCronInferenceMigration(snapshot.snapshotDir, evidence);
      cronMigrationManifest = migration.manifestPath;
      if (migration.eligible || migration.skipped) logger.info('[upgrade] Prepared scheduled-task account migration', {
        eligible: migration.eligible, unresolved: migration.skipped,
      });
    } catch (error) {
      logger.warn('[upgrade] Scheduled-task account migration needs inspection:', error);
    }
    if (process.platform !== 'win32') return;
    try {
      const migration = await prepareCronTimeoutMigration(snapshot.snapshotDir, evidence);
      cronTimeoutManifest = migration.manifestPath;
      if (migration.eligible) logger.info('[upgrade] Prepared scheduled worker timeout migration', { eligible: migration.eligible });
    } catch (error) {
      logger.warn('[upgrade] Scheduled worker timeout migration needs inspection:', error);
    }
  });

  await measureAsync(timingsMs, 'legacyUpdateCheckCleanupMs', async () => {
    try {
      const cleanup = await quarantineLegacyUpdateCheckState();
      if (cleanup.status === 'quarantined') {
        logger.info(
          `[upgrade] Quarantined conflicting legacy update-check state: ${cleanup.sourcePath} → ${cleanup.backupPath}`,
        );
      }
    } catch (error) {
      logger.warn('[upgrade] Failed to quarantine legacy update-check state:', error);
    }
  });

  const appSettings = await measureAsync(timingsMs, 'settingsMs', getAllSettings);
  const prelaunchSummary = await measureAsync(timingsMs, 'prelaunchSyncMs', async () => (
    await syncGatewayConfigBeforeLaunch(appSettings, openclawDir)
  ));

  // Extensions may need to project runtime credentials after offline migration.
  // The upgrade snapshot and config/plugin preparation must precede their writes;
  // environment and channel decisions below must see their completed projection.
  const prepared = prepareRuntime ? await measureAsync(timingsMs, 'runtimePreparationMs', prepareRuntime) : undefined;
  cronMigrationManifest = await writeCronInferenceLaunchManifest(
    join(getOpenClawConfigDir(), 'clawx'), cronMigrationManifest, prepared?.cronInferenceContinuity ?? [],
  );

  if (!existsSync(entryScript)) {
    throw new Error(`OpenClaw entry script not found at: ${entryScript}`);
  }

  const gatewayArgs = ['gateway', '--port', String(port), '--token', appSettings.gatewayToken, '--allow-unconfigured'];
  const mode = app.isPackaged ? 'packaged' : 'dev';

  const platform = process.platform;
  const arch = process.arch;
  const target = `${platform}-${arch}`;
  const binPath = app.isPackaged
    ? path.join(process.resourcesPath, 'bin')
    : path.join(process.cwd(), 'resources', 'bin', target);
  const binPathExists = existsSync(binPath);

  const { providerEnv, loadedProviderKeyCount } = await measureAsync(timingsMs, 'providerEnvMs', loadProviderEnv);
  const { skipChannels, channelStartupSummary } = await measureAsync(
    timingsMs,
    'channelStartupPolicyMs',
    resolveChannelStartupPolicy,
  );
  const uvEnv = await measureAsync(timingsMs, 'uvEnvMs', getUvMirrorEnv);
  const proxyEnv = buildProxyEnv(appSettings);
  const resolvedProxy = resolveProxySettings(appSettings);
  const proxySummary = appSettings.proxyEnabled
    ? `http=${resolvedProxy.httpProxy || '-'}, https=${resolvedProxy.httpsProxy || '-'}, all=${resolvedProxy.allProxy || '-'}`
    : 'disabled';

  const { NODE_OPTIONS: _nodeOptions, ...baseEnv } = process.env;
  const baseEnvRecord = withCuaConnectionFileEnv(
    baseEnv as Record<string, string | undefined>,
    platform,
    app.getPath('userData'),
  );
  const baseEnvWithBin = binPathExists
    ? prependPathEntry(baseEnvRecord, binPath).env
    : baseEnvRecord;
  const dwsBinDir = resolveDingTalkDwsBinDir();
  const baseEnvPatched = dwsBinDir
    ? prependPathEntry(baseEnvWithBin, dwsBinDir).env
    : baseEnvWithBin;
  const forkEnv: Record<string, string | undefined> = {
    // Runtime applies this managed launch's evidence after credentials are ready, before cron starts.
    ...withCronMigrationManifestEnv(stripSystemdSupervisorEnv(baseEnvPatched), cronMigrationManifest, cronTimeoutManifest),
    ...providerEnv,
    ...uvEnv,
    ...proxyEnv,
    OPENCLAW_GATEWAY_TOKEN: appSettings.gatewayToken,
    OPENCLAW_SKIP_CHANNELS: skipChannels ? '1' : '',
    OPENCLAW_NO_RESPAWN: '1',
    // Disable OpenClaw's interactive-shell env snapshot. When the Gateway runs
    // as an Electron utilityProcess, `process.execPath` is the Electron binary,
    // and OpenClaw captures the shell env by spawning `process.execPath -e
    // <script>` inside a sanitized login shell that strips ELECTRON_RUN_AS_NODE.
    // Electron then treats the script as an app path and pops up "Unable to find
    // Electron app at <cwd>/const safe = new Set(...)". Turning the snapshot off
    // avoids that broken spawn; exec tools fall back to the Gateway launch env.
    OPENCLAW_EXEC_SHELL_SNAPSHOT: '0',
    // Official DingTalk skills (`dws-cli`) expect the workspace CLI on PATH
    // and the OpenClaw channel marker. Client credentials are injected by the
    // remapped connector from the saved bot config.
    DWS_CHANNEL: 'openclaw',
  };

  // Ensure extension-specific packages (e.g. grammy from the telegram
  // extension) are resolvable by shared dist/ chunks via symlinks in
  // openclaw/node_modules/.  NODE_PATH does NOT work for ESM imports.
  measureSync(timingsMs, 'extensionDepsMs', () => ensureExtensionDepsResolvable(openclawDir));
  timingsMs.totalMs = Date.now() - totalStartedAt;

  logger.info('[metric] gateway.prelaunch', {
    ...prelaunchSummary.timingsMs,
    ...timingsMs,
    maintenance: prelaunchSummary.maintenance,
    configuredChannelCount: prelaunchSummary.configuredChannels.length,
  });

  return {
    appSettings,
    openclawDir,
    entryScript,
    gatewayArgs,
    forkEnv,
    mode,
    binPathExists,
    loadedProviderKeyCount,
    proxySummary,
    channelStartupSummary,
  };
}
