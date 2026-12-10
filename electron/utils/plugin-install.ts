/**
 * Shared OpenClaw Plugin Install Utilities
 *
 * Provides version-aware install/upgrade logic for bundled OpenClaw plugins
 * (DingTalk, WeCom, Feishu, WeChat, Discord, QQBot, WhatsApp).  Used both at app startup (to auto-upgrade
 * stale plugins) and when a user configures a channel.
 */
import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { existsSync, cpSync, copyFileSync, statSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, writeFileSync, readdirSync, realpathSync, symlinkSync, unlinkSync, type Dirent } from 'node:fs';
import { readdir, stat, copyFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { logger } from './logger';
import { getOpenClawResolvedDir } from './paths';
import {
  DINGTALK_OFFICIAL_NPM,
  DINGTALK_OFFICIAL_PLUGIN_ID,
  DINGTALK_PLUGIN_ID,
  ensureDingTalkWsDirectDependency,
  patchDingTalkChannelIdsInJs,
  remapDingTalkOfficialManifest,
  remapDingTalkOfficialPackageJson,
} from './dingtalk-plugin-compat';
import { QQBOT_LEGACY_PLUGIN_IDS, QQBOT_NPM, QQBOT_PLUGIN_ID } from './qqbot-plugin-compat';
import { ensureDingTalkDwsInstalled } from './dingtalk-dws';
import { safeRmSync } from './safe-fs';
import {
  upsertPluginInstallRecordsIntoSqlite,
  removePluginInstallRecordsFromSqlite,
  ensureOpenClawStateDirExists,
} from './plugin-install-index';
import { mutateOpenClawConfig } from '../gateway/config-delivery';

function normalizeFsPathForWindows(filePath: string): string {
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

function fsPath(filePath: string): string {
  return normalizeFsPathForWindows(filePath);
}

/**
 * Unicode-safe recursive directory copy.
 *
 * Node.js `cpSync` / `cp` crash on Windows when paths contain non-ASCII
 * characters such as Chinese (nodejs/node#54476).  On Windows we fall back
 * to a manual recursive walk using `copyFileSync` which is unaffected.
 */
export function cpSyncSafe(src: string, dest: string): void {
  if (process.platform !== 'win32') {
    cpSync(fsPath(src), fsPath(dest), { recursive: true, dereference: true });
    return;
  }
  // Windows: manual recursive copy with per-file copyFileSync
  _copyDirSyncRecursive(fsPath(src), fsPath(dest));
}

function _copyDirSyncRecursive(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  const entries = readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcChild = join(src, entry.name);
    const destChild = join(dest, entry.name);
    // Dereference symlinks: use statSync (follows links) instead of lstatSync
    const info = statSync(srcChild);
    if (info.isDirectory()) {
      _copyDirSyncRecursive(srcChild, destChild);
    } else {
      copyFileSync(srcChild, destChild);
    }
  }
}

const PLUGIN_STAGING_DIR = '.clawx-plugin-staging';
const WINDOWS_RENAME_DELAYS_MS = [100, 250, 500, 1000, 2000];

async function renamePluginDirectory(source: string, destination: string): Promise<void> {
  const from = fsPath(source);
  const to = fsPath(destination);
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = asErrnoException(error)?.code;
      const delay = WINDOWS_RENAME_DELAYS_MS[attempt];
      if (process.platform !== 'win32' || delay === undefined
        || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw error;
      // A read handle on a newly written child can pin the whole directory.
      // Recopying it here would restart the same watcher/scanner activity.
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * Replace the plugin mirror at `targetDir` without ever leaving a partial
 * copy in `extensions/`. `populate` fills a staging directory next to
 * `extensions/` (same volume, outside plugin discovery); it is swapped in
 * only once it holds a manifest, and the previous mirror is restored if the
 * swap fails.
 */
export async function replacePluginMirror(targetDir: string, populate: (stagedDir: string) => void,
  retainPrevious = false): Promise<{ commit: () => void; rollback: () => Promise<void> } | undefined> {
  const extensionsRoot = path.dirname(targetDir);
  const stagingDir = join(
    path.dirname(extensionsRoot),
    PLUGIN_STAGING_DIR,
    `${path.basename(targetDir)}-${randomUUID()}`,
  );
  const stagedDir = join(stagingDir, 'next');
  const previousDir = join(stagingDir, 'previous');
  let movedPrevious = false;
  let previousRestored = true;
  let published = false;
  const cleanup = () => {
    try { safeRmSync(fsPath(stagingDir)); }
    catch (error) { logger.warn(`[plugin] Failed to remove plugin staging directory ${stagingDir}:`, error); }
  };
  try {
    mkdirSync(fsPath(stagingDir), { recursive: true });
    populate(stagedDir);
    if (!existsSync(fsPath(join(stagedDir, 'openclaw.plugin.json')))) {
      throw new Error(`Staged plugin mirror has no openclaw.plugin.json: ${stagedDir}`);
    }
    mkdirSync(fsPath(extensionsRoot), { recursive: true });
    try {
      await renamePluginDirectory(targetDir, previousDir);
      movedPrevious = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    try {
      await renamePluginDirectory(stagedDir, targetDir);
      published = true;
    } catch (error) {
      if (movedPrevious) {
        try {
          await renamePluginDirectory(previousDir, targetDir);
        } catch (restoreError) {
          previousRestored = false;
          throw new AggregateError([error, restoreError], `Plugin recovery required: ${previousDir}`, { cause: restoreError });
        }
      }
      throw error;
    }
    if (retainPrevious) return {
      commit: cleanup,
      rollback: async () => {
        // Keep the rejected payload outside discovery until the old mirror is
        // back. If restoration fails, retain both copies for offline recovery.
        await renamePluginDirectory(targetDir, stagedDir);
        if (movedPrevious) await renamePluginDirectory(previousDir, targetDir);
        cleanup();
      },
    };
  } finally {
    if (!previousRestored) {
      logger.warn(`[plugin] Retained previous plugin mirror for recovery: ${previousDir}`);
    } else if (!retainPrevious || !published) cleanup();
  }
}

/**
 * Async variant of `cpSyncSafe` for use with fs/promises.
 */
export async function cpAsyncSafe(src: string, dest: string): Promise<void> {
  if (process.platform !== 'win32') {
    const { cp } = await import('node:fs/promises');
    await cp(fsPath(src), fsPath(dest), { recursive: true, dereference: true });
    return;
  }
  // Windows: manual recursive copy with per-file copyFile
  await _copyDirAsyncRecursive(fsPath(src), fsPath(dest));
}

async function _copyDirAsyncRecursive(src: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true });
  const entries = await readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcChild = join(src, entry.name);
    const destChild = join(dest, entry.name);
    const info = await stat(srcChild);
    if (info.isDirectory()) {
      await _copyDirAsyncRecursive(srcChild, destChild);
    } else {
      await copyFile(srcChild, destChild);
    }
  }
}

function asErrnoException(error: unknown): NodeJS.ErrnoException | null {
  if (error && typeof error === 'object') {
    return error as NodeJS.ErrnoException;
  }
  return null;
}

function toErrorDiagnostic(error: unknown): { code?: string; name?: string; message: string } {
  const errno = asErrnoException(error);
  if (!errno) {
    return { message: String(error) };
  }

  return {
    code: typeof errno.code === 'string' ? errno.code : undefined,
    name: errno.name,
    message: errno.message || String(error),
  };
}

// ── Known plugin-ID corrections ─────────────────────────────────────────────
// Some npm packages ship with an openclaw.plugin.json whose "id" field
// doesn't match the ID the plugin code actually exports.  After copying we
// patch both the manifest AND the compiled JS so the Gateway accepts them.
const MANIFEST_ID_FIXES: Record<string, string> = {
  'wecom-openclaw-plugin': 'wecom',
  'dingtalk-connector': 'dingtalk',
};

function resolveHostPackageDir(packageName: string): string | null {
  const roots = [app.getAppPath(), process.cwd()];
  for (const root of roots) {
    try {
      const require = createRequire(path.join(root, 'package.json'));
      return path.dirname(require.resolve(`${packageName}/package.json`));
    } catch {
      // Try the next root. A packaged app resolves from app.asar; dev resolves
      // from the repository working directory.
    }
  }
  return null;
}

/**
 * The flattened DingTalk mirror already contains `ws` as a transitive copy.
 * Older mirrors that skipped it can still be repaired from ClawX's own `ws`
 * dependency. Returns the installed version only when the package is readable.
 */
function ensureDingTalkWsPackage(targetDir: string): string | null {
  const manifestPath = join(targetDir, 'node_modules', 'ws', 'package.json');
  if (!existsSync(fsPath(manifestPath))) {
    const hostDir = resolveHostPackageDir('ws');
    if (!hostDir) {
      logger.warn(`[plugin] DingTalk mirror is missing ws and no host copy was found at ${targetDir}`);
      return null;
    }
    try {
      mkdirSync(fsPath(join(targetDir, 'node_modules')), { recursive: true });
      cpSyncSafe(hostDir, join(targetDir, 'node_modules', 'ws'));
      logger.info(`[plugin] Copied ws into the DingTalk plugin mirror at ${targetDir}`);
    } catch (error) {
      logger.warn(`[plugin] Failed to copy ws into the DingTalk plugin mirror at ${targetDir}:`, error);
      return null;
    }
  }
  if (!existsSync(fsPath(manifestPath))) return null;
  return readPluginVersion(manifestPath);
}

/**
 * After a plugin has been copied to ~/.openclaw/extensions/<dir>, fix any
 * known manifest-ID mismatches so the Gateway can load the plugin.
 * Also keeps package.json npm metadata usable by OpenClaw's repair planner.
 */
export function fixupPluginManifest(targetDir: string, pluginDirName = path.basename(targetDir)): void {
  // 1. Fix openclaw.plugin.json id
  const manifestPath = join(targetDir, 'openclaw.plugin.json');
  let updatedManifest: string | undefined;
  try {
    const raw = readFileSync(fsPath(manifestPath), 'utf-8');
    const manifest = JSON.parse(raw);
    const oldId = manifest.id as string | undefined;
    let modified = false;
    if (oldId && MANIFEST_ID_FIXES[oldId]) {
      const newId = MANIFEST_ID_FIXES[oldId];
      manifest.id = newId;
      modified = true;
      logger.info(`[plugin] Fixed manifest ID: ${oldId} → ${newId}`);
    }

    if (remapDingTalkOfficialManifest(manifest)) {
      modified = true;
      logger.info('[plugin] Remapped official DingTalk connector onto dingtalk channel identity');
    }

    // OpenClaw 2026.7.1 treats configured channel plugins without a static
    // channelConfigs descriptor as stale/missing and invokes its npm repair
    // flow. The WeCom package has no descriptor upstream, so provide a
    // permissive schema that preserves ClawX's existing channel config fields.
    if (manifest.id === 'wecom' && !manifest.channelConfigs?.wecom) {
      manifest.channelConfigs = {
        ...(manifest.channelConfigs ?? {}),
        wecom: {
          schema: {
            type: 'object',
            additionalProperties: true,
          },
        },
      };
      modified = true;
      logger.info('[plugin] Added WeCom channelConfigs compatibility descriptor');
    }

    // Add a default to the installed channel descriptor after ID remapping.
    // Operator limits live in openclaw.json; a connector's own declaration wins.
    const definition = TRUSTED_OFFICIAL_EXTENSION_PLUGINS[pluginDirName];
    const descriptor = manifest.channelConfigs?.[manifest.id];
    if (definition?.outboundMediaMaxMb && manifest.id === (definition.pluginId ?? pluginDirName)
      && descriptor && typeof descriptor === 'object' && !Array.isArray(descriptor)
      && !Object.hasOwn(descriptor, 'outboundMediaMaxMb')) {
      const packageName = readPluginName(join(targetDir, 'package.json'));
      if (packageName === definition.npmName || (manifest.id === 'wecom' && packageName === '@wecom/wecom')) {
        descriptor.outboundMediaMaxMb = definition.outboundMediaMaxMb;
        modified = true;
      }
    }

    if (modified) {
      updatedManifest = JSON.stringify(manifest, null, 2) + '\n';
    }
  } catch {
    // manifest may not exist yet — ignore
  }
  // Let install/prelaunch retry if the updated descriptor could not be saved.
  if (updatedManifest !== undefined) writeFileSync(fsPath(manifestPath), updatedManifest, 'utf-8');

  // 2. Keep package.json package-manager metadata valid
  const pkgPath = join(targetDir, 'package.json');
  try {
    const raw = readFileSync(fsPath(pkgPath), 'utf-8');
    const pkg = JSON.parse(raw);
    let modified = false;

    // Keep the real upstream npm package name/spec even though ClawX patches
    // the effective plugin id. Rewriting these to the non-existent
    // `@wecom/wecom` package makes OpenClaw's repair planner fail before the
    // Gateway starts. Restore metadata previously rewritten by older ClawX
    // compatibility code.
    if (pkg.name === '@wecom/wecom') {
      pkg.name = '@wecom/wecom-openclaw-plugin';
      modified = true;
    }
    const install = pkg.openclaw?.install;
    if (install?.npmSpec === '@wecom/wecom') {
      install.npmSpec = '@wecom/wecom-openclaw-plugin';
      modified = true;
    }

    if (remapDingTalkOfficialPackageJson(pkg)) {
      modified = true;
      logger.info(`[plugin] Remapped official DingTalk package channel id in ${targetDir}`);
    }

    if (pkg.name === DINGTALK_OFFICIAL_NPM) {
      const wsVersion = ensureDingTalkWsPackage(targetDir);
      if (wsVersion && ensureDingTalkWsDirectDependency(pkg, wsVersion)) {
        modified = true;
        logger.info(`[plugin] Declared ws ${wsVersion} as a direct DingTalk runtime dependency`);
      }
    }

    if (modified) {
      writeFileSync(fsPath(pkgPath), JSON.stringify(pkg, null, 2) + '\n', 'utf-8');
      logger.info(`[plugin] Restored package.json npm metadata in ${targetDir}`);
    }
  } catch {
    // ignore
  }

  // 3. Fix hardcoded plugin IDs in compiled JS entry files.
  //    The Gateway validates that the JS export's `id` matches the manifest.
  patchPluginEntryIds(targetDir);
  patchDingTalkCompiledChannelIds(targetDir);

  // 4. Keep the WeCom business tool usable from account-less desktop Chat
  // sessions when there is exactly one configured account. Upstream 2026.8.17
  // treats any non-empty `accounts` map as ambiguous, but ClawX always writes
  // even its sole default account into that map.
  patchWeComCliSingleAccountFallback(targetDir);
}

function patchWeComCliSingleAccountFallback(targetDir: string): void {
  const toolPath = join(targetDir, 'dist', 'src', 'cli', 'tool.js');
  if (!existsSync(fsPath(toolPath))) return;

  try {
    const content = readFileSync(fsPath(toolPath), 'utf-8');
    const next = content
      .replace(
        'import { hasMultiAccounts, resolveWeComAccountMulti } from "../accounts.js";',
        'import { listWeComAccountIds, resolveWeComAccountMulti } from "../accounts.js";',
      )
      .replace(
        '    const multi = hasMultiAccounts(cfg);\n    const id = accountId?.trim();\n    if (!id && multi) {',
        '    const configuredAccountIds = listWeComAccountIds(cfg);\n    const id = accountId?.trim();\n    if (!id && configuredAccountIds.length > 1) {',
      );

    if (next !== content) {
      writeFileSync(fsPath(toolPath), next, 'utf-8');
      logger.info('[plugin] Patched WeCom desktop single-account tool fallback');
    }
  } catch (error) {
    logger.warn('[plugin] Failed to patch WeCom desktop single-account tool fallback:', error);
  }
}

/**
 * Patch the compiled JS entry files so the hardcoded `id` field in the
 * plugin export matches the manifest.  Without this, the Gateway rejects
 * the plugin with "plugin id mismatch".
 */
function patchPluginEntryIds(targetDir: string): void {
  const pkgPath = join(targetDir, 'package.json');
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(readFileSync(fsPath(pkgPath), 'utf-8'));
  } catch {
    return;
  }

  const entryFiles = [pkg.main, pkg.module].filter(Boolean) as string[];

  for (const entry of entryFiles) {
    const entryPath = join(targetDir, entry);
    if (!existsSync(fsPath(entryPath))) continue;

    let content: string;
    try {
      content = readFileSync(fsPath(entryPath), 'utf-8');
    } catch {
      continue;
    }

    let patched = false;
    for (const [wrongId, correctId] of Object.entries(MANIFEST_ID_FIXES)) {
      // Match patterns like:  id: "wecom-openclaw-plugin"  or  id: 'wecom-openclaw-plugin'
      const escapedWrongId = wrongId.replace(/-/g, '\\-');
      const pattern = new RegExp(`(\\bid\\s*:\\s*)(["'])${escapedWrongId}\\2`, 'g');
      const replaced = content.replace(pattern, `$1$2${correctId}$2`);
      if (replaced !== content) {
        content = replaced;
        patched = true;
        logger.info(`[plugin] Patched plugin ID in ${entry}: "${wrongId}" → "${correctId}"`);
      }
    }

    if (patched) {
      writeFileSync(fsPath(entryPath), content, 'utf-8');
    }
  }
}

function patchDingTalkCompiledChannelIds(targetDir: string): void {
  const pkgPath = join(targetDir, 'package.json');
  let pkgName: string | undefined;
  try {
    pkgName = (JSON.parse(readFileSync(fsPath(pkgPath), 'utf-8')) as { name?: string }).name;
  } catch {
    return;
  }
  if (pkgName !== DINGTALK_OFFICIAL_NPM) return;

  const distDir = join(targetDir, 'dist');
  const files = collectJsFiles(distDir);
  const pkg = (() => {
    try {
      return JSON.parse(readFileSync(fsPath(pkgPath), 'utf-8')) as { main?: string; module?: string };
    } catch {
      return {};
    }
  })();
  for (const entry of [pkg.main, pkg.module].filter(Boolean) as string[]) {
    files.push(join(targetDir, entry));
  }

  const seen = new Set<string>();
  for (const filePath of files) {
    const normalized = fsPath(filePath);
    if (seen.has(normalized) || !existsSync(normalized)) continue;
    seen.add(normalized);
    let content: string;
    try {
      content = readFileSync(normalized, 'utf-8');
    } catch {
      continue;
    }
    const { content: next, patched } = patchDingTalkChannelIdsInJs(content);
    if (patched) {
      writeFileSync(normalized, next, 'utf-8');
      logger.info(`[plugin] Remapped DingTalk channel id in ${filePath}`);
    }
  }
}

function collectJsFiles(rootDir: string): string[] {
  if (!existsSync(fsPath(rootDir))) return [];
  const files: string[] = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let entries: Dirent[];
    try {
      entries = readdirSync(fsPath(current), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const child = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(child);
        continue;
      }
      if (entry.isFile() && /\.(js|mjs|cjs)$/.test(entry.name)) {
        files.push(child);
      }
    }
  }
  return files;
}

// ── Plugin npm name mapping ──────────────────────────────────────────────────

const PLUGIN_NPM_NAMES: Record<string, string> = {
  dingtalk: DINGTALK_OFFICIAL_NPM,
  wecom: '@wecom/wecom-openclaw-plugin',
  'feishu-openclaw-plugin': '@openclaw/feishu',
  discord: '@openclaw/discord',
  qqbot: QQBOT_NPM,
  whatsapp: '@openclaw/whatsapp',

  'openclaw-weixin': '@tencent-weixin/openclaw-weixin',
};

/**
 * Channel plugins whose ClawX-managed mirrors need synchronized install
 * metadata. OpenClaw 2026.6+ reads these records from SQLite for trust checks;
 * OpenClaw 2026.7.1 also uses them to decide whether startup migrations should
 * update an installed plugin.
 */
type TrustedOfficialExtensionPlugin = {
  npmName: string;
  /** Default outbound attachment budget advertised by the managed mirror, in MiB. */
  outboundMediaMaxMb?: number;
  /** Effective manifest/config id when it differs from the mirror directory. */
  pluginId?: string;
  /** Path records keep OpenClaw from replacing a ClawX-patched mirror. */
  recordSource?: 'npm' | 'path';
  legacyPluginIds?: string[];
};

const TRUSTED_OFFICIAL_EXTENSION_PLUGINS: Record<string, TrustedOfficialExtensionPlugin> = {
  dingtalk: {
    npmName: DINGTALK_OFFICIAL_NPM,
    outboundMediaMaxMb: 20,
    pluginId: DINGTALK_PLUGIN_ID,
    recordSource: 'path',
    legacyPluginIds: [DINGTALK_OFFICIAL_PLUGIN_ID],
  },
  // WeCom intentionally runs under ClawX's legacy-compatible `wecom` id even
  // though the upstream package manifest still declares
  // `wecom-openclaw-plugin`. Keep it path-owned so startup migration does not
  // replace the compatibility-patched mirror with the raw npm package.
  wecom: {
    npmName: '@wecom/wecom-openclaw-plugin',
    outboundMediaMaxMb: 20,
    recordSource: 'path',
    legacyPluginIds: ['wecom-openclaw-plugin'],
  },
  // OpenClaw 2026.10.5 ships the official successor @openclaw/feishu under the
  // `feishu` plugin id. It publishes a valid runtimeExtensions entry, so the
  // ClawX mirror can stay the canonical path-owned payload without the legacy
  // @larksuite/openclaw-lark main-entry workaround.
  'feishu-openclaw-plugin': {
    npmName: '@openclaw/feishu',
    outboundMediaMaxMb: 30,
    pluginId: 'feishu',
    recordSource: 'path',
    legacyPluginIds: ['openclaw-lark', 'feishu-openclaw-plugin'],
  },
  whatsapp: { npmName: '@openclaw/whatsapp' },
  discord: { npmName: '@openclaw/discord' },
  // OpenClaw 2026.10.5 resolves the `qqbot` channel to Tencent QQBot 2.0 and
  // lists @openclaw/qqbot as its legacy npm name. A path record under the new
  // `openclaw-qqbot` id keeps startup migration from reinstalling it from npm.
  qqbot: {
    npmName: QQBOT_NPM,
    pluginId: QQBOT_PLUGIN_ID,
    recordSource: 'path',
    legacyPluginIds: [...QQBOT_LEGACY_PLUGIN_IDS],
  },
  // Weixin delegates upload admission to the CDN. Use OpenClaw's document
  // budget here, rather than interpreting the inbound cache limit as a send limit.
  'openclaw-weixin': { npmName: '@tencent-weixin/openclaw-weixin', outboundMediaMaxMb: 100 },
  'clawx-openai-image': {
    npmName: 'clawx-openai-image-plugin',
    recordSource: 'path',
  },
};

type TrustedOfficialPluginInstallRecord = Record<string, unknown> & {
  source: 'npm' | 'path';
  spec: string;
  installPath: string;
  version: string;
  installedAt: string;
};

/** Store plain paths for OpenClaw install-record matching (no Windows \\?\ prefix). */
function normalizePluginInstallPathForRecord(targetDir: string): string | null {
  try {
    const resolved = realpathSync(targetDir);
    return path.normalize(resolved);
  } catch {
    return path.normalize(targetDir);
  }
}

function buildTrustedOfficialPluginInstallRecord(
  pluginDirName: string,
  targetDir: string,
): { pluginId: string; record: TrustedOfficialPluginInstallRecord } | null {
  const definition = TRUSTED_OFFICIAL_EXTENSION_PLUGINS[pluginDirName];
  if (!definition) return null;

  const version = readPluginVersion(join(targetDir, 'package.json'));
  const installPath = normalizePluginInstallPathForRecord(targetDir);
  if (!version || !installPath) return null;

  const pluginId = definition.pluginId ?? pluginDirName;
  // An old mirror may survive a failed copy. Never label it with the new
  // package/id merely because this ClawX build knows the successor's name.
  try {
    const manifest = JSON.parse(readFileSync(fsPath(join(targetDir, 'openclaw.plugin.json')), 'utf8'));
    if (manifest.id !== pluginId || readPluginName(join(targetDir, 'package.json')) !== definition.npmName) return null;
  } catch { return null; }
  const installedAt = new Date().toISOString();
  if (definition.recordSource === 'path') {
    return {
      pluginId,
      record: {
        source: 'path',
        spec: targetDir,
        sourcePath: targetDir,
        installPath,
        version,
        installedAt,
      },
    };
  }

  return {
    pluginId,
    record: {
      source: 'npm',
      spec: definition.npmName,
      installPath,
      version,
      resolvedName: definition.npmName,
      resolvedVersion: version,
      resolvedSpec: `${definition.npmName}@${version}`,
      installedAt,
    },
  };
}

function pluginInstallRecordIds(pluginDirName: string): string[] {
  const definition = TRUSTED_OFFICIAL_EXTENSION_PLUGINS[pluginDirName];
  return [...new Set([
    pluginDirName,
    definition?.pluginId,
    ...(definition?.legacyPluginIds ?? []),
  ].filter((value): value is string => Boolean(value)))];
}

async function removeLegacyPluginInstallMetadataFromConfig(pluginIds: string[]): Promise<boolean> {
  const removedIds = new Set<string>();
  const changed = await mutateOpenClawConfig((config) => {
    removedIds.clear();
    const plugins = config.plugins;
    if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) return;
    const pluginsRecord = plugins as Record<string, unknown>;
    const installs = pluginsRecord.installs;
    if (!installs || typeof installs !== 'object' || Array.isArray(installs)) return;

    const installsRecord = installs as Record<string, unknown>;
    for (const pluginId of pluginIds) {
      if (!Object.hasOwn(installsRecord, pluginId)) continue;
      delete installsRecord[pluginId];
      removedIds.add(pluginId);
    }
    if (removedIds.size > 0 && Object.keys(installsRecord).length === 0) {
      delete pluginsRecord.installs;
    }
  });
  if (removedIds.size > 0) {
    logger.info(`[plugin] Removed legacy config install metadata for: ${[...removedIds].join(', ')}`);
  }
  return changed;
}

function canonicalComparablePath(filePath: string): string {
  let resolved: string;
  try {
    resolved = realpathSync(fsPath(filePath));
  } catch {
    resolved = path.resolve(filePath);
  }
  const withoutLongPathPrefix = resolved.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/i, '');
  return process.platform === 'win32' ? withoutLongPathPrefix.toLowerCase() : withoutLongPathPrefix;
}

function resolveSymlinkTarget(linkPath: string, target: string): string {
  return path.isAbsolute(target) ? target : path.resolve(path.dirname(linkPath), target);
}

function openClawPeerLinkPointsTo(linkPath: string, openclawDir: string): boolean {
  try {
    const stat = lstatSync(fsPath(linkPath));
    if (stat.isSymbolicLink()) {
      const target = readlinkSync(fsPath(linkPath));
      const resolvedTarget = resolveSymlinkTarget(linkPath, target);
      return canonicalComparablePath(resolvedTarget) === canonicalComparablePath(openclawDir);
    }
    if (stat.isDirectory()) {
      try {
        const packageJson = JSON.parse(readFileSync(fsPath(join(linkPath, 'package.json')), 'utf-8')) as { name?: unknown };
        if (packageJson.name === 'openclaw') {
          return canonicalComparablePath(linkPath) === canonicalComparablePath(openclawDir);
        }
      } catch {
        return false;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Materialized mirrors live outside the bundled OpenClaw package tree, so
 * Node's normal package lookup cannot resolve their declared `openclaw` peer.
 * OpenClaw 2026.7.1 also audits this exact link before reporting Gateway ready.
 */
export function repairPluginOpenClawPeerLink(
  targetDir: string,
  openclawDir = getOpenClawResolvedDir(),
): boolean {
  let packageJson: Record<string, unknown>;
  try {
    packageJson = JSON.parse(readFileSync(fsPath(join(targetDir, 'package.json')), 'utf-8')) as Record<string, unknown>;
  } catch {
    return false;
  }

  const peerDependencies = packageJson.peerDependencies;
  if (
    !peerDependencies
    || typeof peerDependencies !== 'object'
    || Array.isArray(peerDependencies)
    || typeof (peerDependencies as Record<string, unknown>).openclaw !== 'string'
  ) {
    return true;
  }

  if (!existsSync(fsPath(join(openclawDir, 'package.json')))) {
    logger.warn(`[plugin] Cannot link OpenClaw peer for ${targetDir}: runtime package missing at ${openclawDir}`);
    return false;
  }

  const nodeModulesDir = join(targetDir, 'node_modules');
  const linkPath = join(nodeModulesDir, 'openclaw');
  try {
    mkdirSync(fsPath(nodeModulesDir), { recursive: true });
    const nodeModulesStat = lstatSync(fsPath(nodeModulesDir));
    if (!nodeModulesStat.isDirectory() || nodeModulesStat.isSymbolicLink()) {
      logger.warn(`[plugin] Cannot link OpenClaw peer because ${nodeModulesDir} is not a real directory`);
      return false;
    }

    if (openClawPeerLinkPointsTo(linkPath, openclawDir)) {
      return true;
    }

    let existing: ReturnType<typeof lstatSync> | null = null;
    try {
      existing = lstatSync(fsPath(linkPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (existing) {
      if (existing.isSymbolicLink()) {
        unlinkSync(fsPath(linkPath));
      } else if (existing.isDirectory()) {
        let existingPackageName: unknown;
        try {
          existingPackageName = JSON.parse(
            readFileSync(fsPath(join(linkPath, 'package.json')), 'utf-8'),
          ).name;
        } catch {
          existingPackageName = null;
        }
        if (existingPackageName !== 'openclaw') {
          logger.warn(`[plugin] Cannot replace non-OpenClaw peer directory at ${linkPath}`);
          return false;
        }
        safeRmSync(fsPath(linkPath));
      } else {
        logger.warn(`[plugin] Cannot replace non-directory OpenClaw peer at ${linkPath}`);
        return false;
      }
    }

    const junctionTarget = path.resolve(openclawDir);
    symlinkSync(fsPath(junctionTarget), fsPath(linkPath), 'junction');
    if (!openClawPeerLinkPointsTo(linkPath, openclawDir)) {
      logger.warn(`[plugin] OpenClaw peer link audit failed after creating ${linkPath}`);
      return false;
    }
    logger.info(`[plugin] Linked OpenClaw peer: ${linkPath} → ${openclawDir}`);
    return true;
  } catch (error) {
    logger.warn(`[plugin] Failed to link OpenClaw peer for ${targetDir}:`, error);
    return false;
  }
}

/**
 * Persist a ClawX-mirrored plugin install record in OpenClaw's canonical SQLite
 * index. OpenClaw 2026.7.1 treats config-level plugins.installs as legacy
 * migration input, so remove that transient copy instead of recreating it.
 * Safe to call repeatedly; no-ops when metadata is already current.
 */
export async function syncTrustedOfficialPluginInstallRecord(
  pluginDirName: string,
  targetDir: string,
): Promise<boolean> {
  const expected = buildTrustedOfficialPluginInstallRecord(pluginDirName, targetDir);
  if (!expected) return false;

  if (!existsSync(fsPath(join(targetDir, 'openclaw.plugin.json')))) {
    return false;
  }

  // Repair this even when install metadata already matches. A copied plugin's
  // node_modules intentionally excludes host peers, and OpenClaw's migration
  // smoke check runs before the Gateway can supply any runtime fallback.
  repairPluginOpenClawPeerLink(targetDir);

  const recordIds = pluginInstallRecordIds(pluginDirName);
  const staleRecordIds = recordIds.filter((pluginId) => pluginId !== expected.pluginId);
  // Upsert and alias removal share one SQLite transaction. On failure the
  // caller can restore the previous payload without losing its index row.
  const sqliteChanged = upsertPluginInstallRecordsIntoSqlite({
    [expected.pluginId]: expected.record,
  }, { removeIds: staleRecordIds, throwOnError: true });
  let jsonChanged = false;
  try {
    ensureOpenClawStateDirExists();
    jsonChanged = await removeLegacyPluginInstallMetadataFromConfig(recordIds);
  } catch (error) {
    // Keep the canonical SQLite repair available even if legacy config cleanup
    // cannot be completed in this pass.
    logger.warn(`[plugin] Failed to remove legacy install metadata for ${pluginDirName}:`, error);
  }

  // Remove aliases left by older ClawX/OpenClaw ownership conventions, but do
  // not delete the canonical id first: upsert can replace npm/path ownership
  // atomically without creating a missing-record window.
  const removedLegacyRecord = removePluginInstallRecordsFromSqlite(staleRecordIds);
  return jsonChanged || removedLegacyRecord || sqliteChanged;
}

/**
 * Remove metadata for a ClawX mirror that is no longer configured. This must
 * run even when its extension directory is already missing: stale records are
 * themselves enough to fail OpenClaw's post-core payload smoke check.
 */
export async function removeTrustedOfficialPluginInstallRecord(pluginDirName: string): Promise<boolean> {
  const recordIds = pluginInstallRecordIds(pluginDirName);
  if (recordIds.length === 0) return false;

  let jsonChanged = false;
  try {
    jsonChanged = await removeLegacyPluginInstallMetadataFromConfig(recordIds);
  } catch (error) {
    logger.warn(`[plugin] Failed to remove stale config install metadata for ${pluginDirName}:`, error);
  }
  const sqliteChanged = removePluginInstallRecordsFromSqlite(recordIds);
  return jsonChanged || sqliteChanged;
}

export interface ClawXPathOwnedPluginMirror {
  pluginDirName: string;
  pluginId: string;
  targetDir: string;
}

/** Mirrors recorded as path installs, which OpenClaw never treats as trusted official installs. */
export function listClawXPathOwnedPluginMirrors(): ClawXPathOwnedPluginMirror[] {
  return Object.entries(TRUSTED_OFFICIAL_EXTENSION_PLUGINS)
    .filter(([, definition]) => definition.recordSource === 'path')
    .map(([pluginDirName, definition]) => ({
      pluginDirName,
      pluginId: definition.pluginId ?? pluginDirName,
      targetDir: join(homedir(), '.openclaw', 'extensions', pluginDirName),
    }));
}

/** Repair managed install metadata and host peer links for all mirrors on disk. */
export async function repairTrustedOfficialPluginInstallRecords(): Promise<void> {
  for (const pluginDirName of Object.keys(TRUSTED_OFFICIAL_EXTENSION_PLUGINS)) {
    const targetDir = join(homedir(), '.openclaw', 'extensions', pluginDirName);
    if (!existsSync(fsPath(join(targetDir, 'openclaw.plugin.json')))) {
      continue;
    }
    await syncTrustedOfficialPluginInstallRecord(pluginDirName, targetDir);
  }
}

export function resolvePluginNpmPackagePath(npmName: string): string | null {
  const candidateRoots = app.isPackaged
    ? [app.getAppPath(), process.resourcesPath]
    : [app.getAppPath(), process.cwd(), join(app.getAppPath(), '..')];

  for (const root of candidateRoots) {
    const npmPkgPath = join(root, 'node_modules', ...npmName.split('/'));
    if (existsSync(fsPath(join(npmPkgPath, 'openclaw.plugin.json')))) {
      return npmPkgPath;
    }
  }

  return null;
}

function readPluginVersion(pkgJsonPath: string): string | null {
  try {
    const raw = readFileSync(fsPath(pkgJsonPath), 'utf-8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? null;
  } catch {
    return null;
  }
}

function readPluginName(pkgJsonPath: string): string | null {
  try {
    const raw = readFileSync(fsPath(pkgJsonPath), 'utf-8');
    const parsed = JSON.parse(raw) as { name?: string };
    return parsed.name ?? null;
  } catch {
    return null;
  }
}

export function removeLegacyOfficialDingTalkExtension(options: { requireCanonicalMirror?: boolean } = {}): void {
  const extensionsDir = join(homedir(), '.openclaw', 'extensions');
  const leftover = join(extensionsDir, DINGTALK_OFFICIAL_PLUGIN_ID);
  if (!existsSync(fsPath(leftover))) return;

  if (options.requireCanonicalMirror) {
    const canonicalPackage = join(extensionsDir, DINGTALK_PLUGIN_ID, 'package.json');
    if (readPluginName(canonicalPackage) !== DINGTALK_OFFICIAL_NPM) {
      logger.warn('[plugin] Keeping dingtalk-connector extension until the canonical official mirror is installed');
      return;
    }
  }

  try {
    safeRmSync(fsPath(leftover));
    logger.info('[plugin] Removed leftover official DingTalk extension at ~/.openclaw/extensions/dingtalk-connector');
  } catch (error) {
    logger.warn('[plugin] Failed to remove leftover dingtalk-connector extension:', error);
  }
}

// ── pnpm-aware node_modules copy helpers ─────────────────────────────────────

/** Walk up from a path until we find a parent named node_modules. */
function findParentNodeModules(startPath: string): string | null {
  let dir = startPath;
  while (dir !== path.dirname(dir)) {
    if (path.basename(dir) === 'node_modules') return dir;
    dir = path.dirname(dir);
  }
  return null;
}

/** List packages inside a node_modules dir (handles @scoped packages). */
function listPackagesInDir(nodeModulesDir: string): Array<{ name: string; fullPath: string }> {
  const result: Array<{ name: string; fullPath: string }> = [];
  if (!existsSync(fsPath(nodeModulesDir))) return result;
  const SKIP = new Set(['.bin', '.package-lock.json', '.modules.yaml', '.pnpm']);
  for (const entry of readdirSync(fsPath(nodeModulesDir), { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (SKIP.has(entry.name)) continue;
    const entryPath = join(nodeModulesDir, entry.name);
    if (entry.name.startsWith('@')) {
      try {
        for (const sub of readdirSync(fsPath(entryPath))) {
          result.push({ name: `${entry.name}/${sub}`, fullPath: join(entryPath, sub) });
        }
      } catch { /* ignore */ }
    } else {
      result.push({ name: entry.name, fullPath: entryPath });
    }
  }
  return result;
}

/**
 * Copy a plugin from a pnpm node_modules location, including its
 * transitive runtime dependencies (replicates bundle-openclaw-plugins.mjs
 * logic).
 */
export function copyPluginFromNodeModules(npmPkgPath: string, targetDir: string, npmName: string): void {
  let realPath: string;
  try {
    realPath = realpathSync(fsPath(npmPkgPath));
  } catch {
    throw new Error(`Cannot resolve real path for ${npmPkgPath}`);
  }

  // 1. Copy plugin package itself
  safeRmSync(fsPath(targetDir));
  mkdirSync(fsPath(targetDir), { recursive: true });
  cpSyncSafe(realPath, targetDir);

  // 2. Collect transitive deps from pnpm virtual store
  const rootVirtualNM = findParentNodeModules(realPath);
  if (!rootVirtualNM) {
    logger.warn(`[plugin] Cannot find virtual store node_modules for ${npmName}, plugin may lack deps`);
    return;
  }

  // Read peer deps to skip (they're provided by the host gateway)
  const SKIP_PACKAGES = new Set(['typescript', '@playwright/test']);
  try {
    const pluginPkg = JSON.parse(readFileSync(fsPath(join(targetDir, 'package.json')), 'utf-8'));
    // A peer that is also a runtime dependency must still ship with the plugin.
    const runtimeDeps = new Set(Object.keys(pluginPkg.dependencies || {}));
    for (const peer of Object.keys(pluginPkg.peerDependencies || {})) {
      if (!runtimeDeps.has(peer)) SKIP_PACKAGES.add(peer);
    }
  } catch { /* ignore */ }

  const collected = new Map<string, string>(); // realPath → packageName
  const queue: Array<{ nodeModulesDir: string; skipPkg: string }> = [
    { nodeModulesDir: rootVirtualNM, skipPkg: npmName },
  ];

  while (queue.length > 0) {
    const { nodeModulesDir, skipPkg } = queue.shift()!;
    for (const { name, fullPath } of listPackagesInDir(nodeModulesDir)) {
      if (name === skipPkg) continue;
      if (SKIP_PACKAGES.has(name) || name.startsWith('@types/')) continue;
      let depRealPath: string;
      try {
        depRealPath = realpathSync(fsPath(fullPath));
      } catch { continue; }
      if (collected.has(depRealPath)) continue;
      collected.set(depRealPath, name);
      const depVirtualNM = findParentNodeModules(depRealPath);
      if (depVirtualNM && depVirtualNM !== nodeModulesDir) {
        queue.push({ nodeModulesDir: depVirtualNM, skipPkg: name });
      }
    }
  }

  // 3. Copy flattened deps into targetDir/node_modules/
  const outputNM = join(targetDir, 'node_modules');
  mkdirSync(fsPath(outputNM), { recursive: true });
  const copiedNames = new Set<string>();
  for (const [depRealPath, pkgName] of collected) {
    if (copiedNames.has(pkgName)) continue;
    copiedNames.add(pkgName);
    const dest = join(outputNM, pkgName);
    try {
      mkdirSync(fsPath(path.dirname(dest)), { recursive: true });
      cpSyncSafe(depRealPath, dest);
    } catch { /* skip individual dep failures */ }
  }

  logger.info(`[plugin] Copied ${copiedNames.size} deps for ${npmName}`);
}

// ── Core install / upgrade logic ─────────────────────────────────────────────

export type PluginInstallResult = {
  installed: boolean;
  warning?: string;
  peerLinkOk?: boolean;
};

const pendingPluginInstalls = new Map<string, Promise<PluginInstallResult>>();

export async function ensurePluginInstalled(
  pluginDirName: string,
  candidateSources: string[],
  pluginLabel: string,
): Promise<PluginInstallResult> {
  const targetDir = join(homedir(), '.openclaw', 'extensions', pluginDirName);
  // Startup and channel save may request the same target while a rename or
  // metadata commit is pending. Recheck the installed version after it settles.
  const previous = pendingPluginInstalls.get(targetDir);
  const install = () => installPluginMirror(targetDir, pluginDirName, candidateSources, pluginLabel);
  const pending = previous ? previous.then(install, install) : install();
  pendingPluginInstalls.set(targetDir, pending);
  try {
    return await pending;
  } finally {
    if (pendingPluginInstalls.get(targetDir) === pending) pendingPluginInstalls.delete(targetDir);
  }
}

async function installPluginMirror(
  targetDir: string, pluginDirName: string, candidateSources: string[], pluginLabel: string,
): Promise<PluginInstallResult> {
  const targetManifest = join(targetDir, 'openclaw.plugin.json');
  const targetPkgJson = join(targetDir, 'package.json');

  const sourceDir = candidateSources.find((dir) => existsSync(fsPath(join(dir, 'openclaw.plugin.json'))));

  async function finalizeInstalledMirror(): Promise<{ installed: true; peerLinkOk: boolean }> {
    // Compatibility fixups must also run for an already-installed plugin whose
    // upstream version is unchanged. This lets a ClawX patch repair existing
    // 2026.8.17 mirrors instead of waiting for another upstream version bump.
    fixupPluginManifest(targetDir);
    await syncTrustedOfficialPluginInstallRecord(pluginDirName, targetDir);
    return { installed: true, peerLinkOk: repairPluginOpenClawPeerLink(targetDir) };
  }

  async function publish(populate: (stagedDir: string) => void): Promise<PluginInstallResult> {
    const transaction = (await replacePluginMirror(targetDir, (stagedDir) => {
      populate(stagedDir);
      fixupPluginManifest(stagedDir, pluginDirName);
      if (TRUSTED_OFFICIAL_EXTENSION_PLUGINS[pluginDirName]
        && !buildTrustedOfficialPluginInstallRecord(pluginDirName, stagedDir)) {
        throw new Error(`Invalid bundled ${pluginLabel} identity`);
      }
    }, true))!;
    try {
      const result = await finalizeInstalledMirror();
      transaction.commit();
      return result;
    } catch (error) {
      try { await transaction.rollback(); }
      catch (restoreError) { throw new AggregateError([error, restoreError], `Plugin recovery required: ${targetDir}`, { cause: restoreError }); }
      throw error;
    }
  }

  // If already installed, check whether an upgrade is available
  if (existsSync(fsPath(targetManifest))) {
    if (!sourceDir) {
      return await finalizeInstalledMirror(); // no bundled source to compare, keep existing
    }
    const installedVersion = readPluginVersion(targetPkgJson);
    const sourceVersion = readPluginVersion(join(sourceDir, 'package.json'));
    const installedName = readPluginName(targetPkgJson);
    const sourceName = readPluginName(join(sourceDir, 'package.json'));
    const packageOwnerChanged = Boolean(sourceName && sourceName !== installedName);
    if (!packageOwnerChanged && (!sourceVersion || !installedVersion || sourceVersion === installedVersion)) {
      return await finalizeInstalledMirror(); // same version or unable to compare
    }
    // Version differs — fall through to overwrite install
    logger.info(
      `[plugin] Upgrading ${pluginLabel} plugin: ${installedVersion} → ${sourceVersion}`,
    );
  }

  // Fresh install or upgrade — try bundled/build sources first
  if (sourceDir) {
    const extensionsRoot = join(homedir(), '.openclaw', 'extensions');
    const attempts: Array<{ attempt: number; code?: string; name?: string; message: string }> = [];
    const maxAttempts = process.platform === 'win32' ? 2 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        mkdirSync(fsPath(extensionsRoot), { recursive: true });
        const installed = await publish((stagedDir) => cpSyncSafe(sourceDir, stagedDir));
        logger.info(`Installed ${pluginLabel} plugin from bundled mirror: ${sourceDir}`);
        return installed;
      } catch (error) {
        const diagnostic = toErrorDiagnostic(error);
        attempts.push({ attempt, ...diagnostic });
        // Renames already retried the prepared payload. A failed rollback
        // also needs its recovery directory to survive this request.
        if (asErrnoException(error)?.syscall === 'rename' || error instanceof AggregateError) break;
      }
    }

    logger.warn(
      `[plugin] Bundled mirror install failed for ${pluginLabel}`,
      {
        pluginDirName,
        pluginLabel,
        sourceDir,
        targetDir,
        platform: process.platform,
        attempts,
      },
    );

    return { installed: false, warning: `Failed to install bundled ${pluginLabel} plugin mirror` };
  }

  // Dev mode fallback: copy from node_modules with pnpm-aware dep resolution
  if (!app.isPackaged) {
    const npmName = PLUGIN_NPM_NAMES[pluginDirName];
    if (npmName) {
      const npmPkgPath = resolvePluginNpmPackagePath(npmName);
      if (npmPkgPath && existsSync(fsPath(join(npmPkgPath, 'openclaw.plugin.json')))) {
        const installedVersion = existsSync(fsPath(targetPkgJson)) ? readPluginVersion(targetPkgJson) : null;
        const sourceVersion = readPluginVersion(join(npmPkgPath, 'package.json'));
        if (sourceVersion && (!installedVersion || sourceVersion !== installedVersion)) {
          logger.info(
            `[plugin] ${installedVersion ? 'Upgrading' : 'Installing'} ${pluginLabel} plugin` +
            `${installedVersion ? `: ${installedVersion} → ${sourceVersion}` : `: ${sourceVersion}`} (dev/node_modules)`,
          );
          try {
            mkdirSync(fsPath(join(homedir(), '.openclaw', 'extensions')), { recursive: true });
            return await publish((stagedDir) => copyPluginFromNodeModules(npmPkgPath, stagedDir, npmName));
          } catch (err) {
            logger.warn(
              `[plugin] Failed to install ${pluginLabel} plugin from node_modules`,
              {
                pluginDirName,
                pluginLabel,
                npmName,
                npmPkgPath,
                targetDir,
                platform: process.platform,
                ...toErrorDiagnostic(err),
              },
            );
          }
        } else if (existsSync(fsPath(targetManifest))) {
          return await finalizeInstalledMirror(); // same version, already installed
        }
      }
    }
  }

  return {
    installed: false,
    warning: `Bundled ${pluginLabel} plugin mirror not found. Checked: ${candidateSources.join(' | ')}`,
  };
}

// ── Candidate source path builder ────────────────────────────────────────────

export function buildCandidateSources(pluginDirName: string): string[] {
  return app.isPackaged
    ? [
      join(process.resourcesPath, 'openclaw-plugins', pluginDirName),
      join(process.resourcesPath, 'resources', 'openclaw-plugins', pluginDirName),
      join(process.resourcesPath, 'app.asar.unpacked', 'build', 'openclaw-plugins', pluginDirName),
      join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'openclaw-plugins', pluginDirName),
      join(process.resourcesPath, 'app.asar.unpacked', 'openclaw-plugins', pluginDirName),
    ]
    : [
      join(app.getAppPath(), 'build', 'openclaw-plugins', pluginDirName),
      join(app.getAppPath(), 'resources', 'openclaw-plugins', pluginDirName),
      join(process.cwd(), 'build', 'openclaw-plugins', pluginDirName),
      join(process.cwd(), 'resources', 'openclaw-plugins', pluginDirName),
      join(__dirname, '../../build/openclaw-plugins', pluginDirName),
      join(__dirname, '../../resources/openclaw-plugins', pluginDirName),
    ];
}

// ── Per-channel plugin helpers ───────────────────────────────────────────────

export async function ensureDingTalkPluginInstalled(): Promise<PluginInstallResult> {
  const result = await ensurePluginInstalled('dingtalk', buildCandidateSources('dingtalk'), 'DingTalk');
  if (result.installed) {
    const dws = ensureDingTalkDwsInstalled();
    removeLegacyOfficialDingTalkExtension({ requireCanonicalMirror: true });
    if (dws.warning) {
      return { ...result, warning: dws.warning };
    }
  }
  return result;
}

export function ensureWeComPluginInstalled(): Promise<PluginInstallResult> {
  return ensurePluginInstalled('wecom', buildCandidateSources('wecom'), 'WeCom');
}

export function ensureFeishuPluginInstalled(): Promise<PluginInstallResult> {
  return ensurePluginInstalled(
    'feishu-openclaw-plugin',
    buildCandidateSources('feishu-openclaw-plugin'),
    'Feishu',
  );
}

export function ensureWeChatPluginInstalled(): Promise<PluginInstallResult> {
  return ensurePluginInstalled('openclaw-weixin', buildCandidateSources('openclaw-weixin'), 'WeChat');
}

export function ensureDiscordPluginInstalled(): Promise<PluginInstallResult> {
  return ensurePluginInstalled('discord', buildCandidateSources('discord'), 'Discord');
}

export function ensureQQBotPluginInstalled(): Promise<PluginInstallResult> {
  return ensurePluginInstalled('qqbot', buildCandidateSources('qqbot'), 'QQBot');
}

export function ensureWhatsAppPluginInstalled(): Promise<PluginInstallResult> {
  return ensurePluginInstalled('whatsapp', buildCandidateSources('whatsapp'), 'WhatsApp');
}

export function ensureClawXOpenAiImagePluginInstalled(): Promise<PluginInstallResult> {
  return ensurePluginInstalled(
    'clawx-openai-image',
    buildCandidateSources('clawx-openai-image'),
    'ClawX OpenAI Image',
  );
}

// ── Bulk startup installer ───────────────────────────────────────────────────

/**
 * All bundled plugins, in the same order as after-pack.cjs BUNDLED_PLUGINS.
 */
const ALL_BUNDLED_PLUGINS = [
  { fn: ensureDingTalkPluginInstalled, label: 'DingTalk' },
  { fn: ensureWeComPluginInstalled, label: 'WeCom' },

  { fn: ensureFeishuPluginInstalled, label: 'Feishu' },
  { fn: ensureWeChatPluginInstalled, label: 'WeChat' },
  { fn: ensureDiscordPluginInstalled, label: 'Discord' },
  { fn: ensureQQBotPluginInstalled, label: 'QQBot' },
  { fn: ensureWhatsAppPluginInstalled, label: 'WhatsApp' },
  { fn: ensureClawXOpenAiImagePluginInstalled, label: 'ClawX OpenAI Image' },
] as const;

/**
 * Ensure all bundled OpenClaw plugins are installed/upgraded in
 * `~/.openclaw/extensions/`.  Designed to be called once at app startup
 * as a fire-and-forget task — errors are logged but never thrown.
 */
export async function ensureAllBundledPluginsInstalled(): Promise<void> {
  for (const { fn, label } of ALL_BUNDLED_PLUGINS) {
    try {
      const result = await fn();
      if (result.warning) {
        logger.warn(`[plugin] ${label}: ${result.warning}`);
      }
    } catch (error) {
      logger.warn(`[plugin] Failed to install/upgrade ${label} plugin:`, error);
    }
  }
  await repairTrustedOfficialPluginInstallRecords();
}
