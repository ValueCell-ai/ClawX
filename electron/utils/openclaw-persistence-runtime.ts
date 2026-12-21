/**
 * The bundled runtime owns persistence contracts. Resolve from extraResources in
 * packaged builds, never from the asar's dependencies. Private schema helpers
 * are isolated here and checked by real-runtime tests whenever OpenClaw changes.
 */
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import * as paths from './paths';

function loadSchemaHelper<T>(name: string, filePattern = /^openclaw-agent-db-schema-helpers-.*\.mjs$/): T {
  const root = typeof paths.getOpenClawResolvedDir === 'function'
    ? paths.getOpenClawResolvedDir()
    : join(process.cwd(), 'node_modules/openclaw');
  const requireRuntime = createRequire(join(root, 'package.json'));
  const candidates = readdirSync(join(root, 'dist'))
    .filter(file => filePattern.test(file));
  for (const file of candidates) {
    const entry = join(root, 'dist', file);
    let release: (() => void) | undefined;
    if (process.platform === 'win32' && process.resourcesPath &&
        root === join(process.resourcesPath, 'openclaw') && !requireRuntime.cache[entry]) {
      try {
        release = requireRuntime('./gateway-cache-runtime.mjs').install(false);
      } catch {
        // An older or incomplete package still uses the original module path.
      }
    }
    let module: Record<string, unknown>;
    try {
      module = requireRuntime(entry) as Record<string, unknown>;
    } finally {
      release?.();
    }
    const fn = Object.values(module).find(value => typeof value === 'function' && value.name === name);
    if (fn) return fn as T;
  }
  throw new Error(`Bundled OpenClaw persistence contract missing: ${name}`);
}

/** Public SDK initializer; only called for a fresh, unpublished database. */
export function initializeBundledAgentDatabase(db: DatabaseSync, pathname: string, agentId: string): void {
  const root = typeof paths.getOpenClawResolvedDir === 'function'
    ? paths.getOpenClawResolvedDir()
    : join(process.cwd(), 'node_modules/openclaw');
  const requireRuntime = createRequire(join(root, 'package.json'));
  const sdk = requireRuntime('openclaw/plugin-sdk/sqlite-runtime') as {
    ensureOpenClawAgentDatabaseSchema: (db: DatabaseSync, options: Record<string, unknown>) => void;
  };
  sdk.ensureOpenClawAgentDatabaseSchema(db, {
    agentId, path: pathname, register: false,
    env: { ...process.env, OPENCLAW_STATE_DIR: resolve(pathname, '../../../..') },
  });
}

export function getBundledAgentSchema(version: number): string {
  return loadSchemaHelper<(version: number) => string>('getOpenClawAgentMigrationSchema')(version);
}

/** Structural validation only: does not relabel, migrate, or repair indexes. */
export function assertBundledAgentStructure(db: DatabaseSync, pathname: string, version: number): void {
  loadSchemaHelper<(db: DatabaseSync, pathname: string, schema: string) => void>(
    'assertOpenClawAgentSchemaContains',
  )(db, pathname, getBundledAgentSchema(version));
}

/** Read-only runtime schema admission, including the runtime's additive compatibility. */
export function assertBundledStateStructure(db: DatabaseSync, pathname: string): void {
  loadSchemaHelper<(db: DatabaseSync, pathname: string) => void>(
    'assertCurrentStateRuntimeSchema', /^openclaw-state-db-fast-path-.*\.mjs$/,
  )(db, pathname);
}

export function getBundledStateSchema(): string {
  return loadSchemaHelper<(options: Record<string, boolean>) => string>(
    'getOpenClawStateRuntimeSchema', /^openclaw-state-db-fast-path-.*\.mjs$/,
  )({ includeVersionLazyAdditiveTables: true, includeAgentDeletionJournal: true });
}

/** Reconcile native credential lifetimes against raw storage inside the writer transaction. */
export function prepareBundledAuthProfileAuthorizationWrite(
  existing: unknown,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  return loadSchemaHelper<(existing: unknown, incoming: Record<string, unknown>) => Record<string, unknown>>(
    'prepareAuthProfileAuthorizationWrite', /^authorization-lifetime-.*\.mjs$/,
  )(existing, incoming);
}
