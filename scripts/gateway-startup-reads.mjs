import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { locateChunk, resolveExport } from './gateway-layout.mjs';

const active = 'globalThis[Symbol.for("clawx.gateway.startup-cache.v1")]';
const preview = 'Symbol.for("clawx.gateway.config-preview.v1")';

// Transform only the packaged generation, before collecting the archive. Validate
// every anchor before writing. A repeated build must recognize the whole edit.
function transform(path, patches) {
  const before = readFileSync(path, 'utf8');
  const newline = before.includes('\r\n') ? '\r\n' : '\n';
  let source = before.replaceAll('\r\n', '\n');
  for (const [anchor, replacement] of patches) {
    if (source.includes(replacement)) continue;
    if (source.split(anchor).length !== 2) throw new Error('Unexpected Gateway startup read in ' + path + ': ' + anchor);
    source = source.replace(anchor, () => replacement);
  }
  const after = source.replaceAll('\n', newline);
  return () => { if (after !== before) writeFileSync(path, after); };
}

// Only the initial recovery preview needs state without the write basis.
// Applying a repair obtains a fresh observation and rereads the full snapshot.
function previewRead(file, reader) {
  return `if (clawxPreview && !captured.context.maintenanceScope) {
						let state;
						try {
							const { ${reader}: readSnapshot } = await import("./${file}");
							guard.assertCurrent();
							const inspect = () => readSnapshot(({ db }) => readConfigHealthStateInDatabase(db), {
								path: databasePath,
								env: captured.context.environment
							});
							state = await (captured.context.runInCapturedSchemaScope
								? captured.context.runInCapturedSchemaScope(inspect) : inspect());
						} catch (error) {
							if (error instanceof OpenClawStateOwnershipError) throw error;
							// Missing or unsupported snapshots still use the full worker path.
						}
						guard.assertCurrent();
						if (state) return { state, basis: null };
					}
					`;
}

export function applyGatewayStartupReads(root) {
  const dist = join(root, 'dist');
  const cli = locateChunk(dist, 'pre-bootstrap', s => s.includes('async function readGuardedGatewayRunConfig('));
  const io = locateChunk(dist, 'io.factory', s => s.includes('function captureConfigHealthStateStore('));
  const read = locateChunk(dist, 'openclaw-state-db-readonly',
    s => s.includes('function withExistingOpenClawStateDatabaseArtifactPreservingReadOnlyAsync('));
  const reader = resolveExport(readFileSync(join(dist, read), 'utf8'),
    'withExistingOpenClawStateDatabaseArtifactPreservingReadOnlyAsync');

  const ioSource = readFileSync(join(dist, io), 'utf8');
  for (const check of ['readConfigHealthStateInDatabase(db)', 'withArtifactPreservingStateReads(async () =>',
    '...context.options,', 'const applyHealth = ', 'planSuspiciousConfigRead(params, true), applyHealth, appendAudit)',
    'currentPlan.apply(assertCurrentPlan)', 'error instanceof OpenClawStateOwnershipError']) {
    if (!ioSource.includes(check)) throw new Error('Unexpected config recovery contract: ' + check);
  }
  const start = 'const reply = await executeExistingOpenClawStateRead({\n\t\t\t\t\t\tpath: databasePath,';
  const create = 'const plan = await prepareSuspiciousConfigRead({';
  const plan = 'const plan = await runConfigRecoveryAsync(planSuspiciousConfigRead(params, true), health, appendAudit);';
  const select = 'configPath: current.path,\n\t\t\tenv: cloneEnvWithPlatformSemantics(process.env),';
  const changes = [
    transform(join(dist, cli), [
      [select, select + '\n\t\t\t[' + preview + ']: Boolean(process.parentPort && ' + active + '),'],
    ]),
    transform(join(dist, io), [
      [create, create + '\n\t\t\t[' + preview + ']: context.options[' + preview + '],'],
      [plan, `const previewHealth = params[${preview}] ? {
			read: () => health.read(true),
			isCurrent: () => health.isCurrent()
		} : health;
		const plan = await runConfigRecoveryAsync(planSuspiciousConfigRead(params, true), previewHealth, appendAudit);`],
      ['async read() {\n\t\t\t\tconst guard = createOperationGuard();',
        'async read(clawxPreview = false) {\n\t\t\t\tconst guard = createOperationGuard();'],
      [start, previewRead(read, reader) + start],
    ]),
  ];

  // The host already supplies a validated OS identity over a private thread
  // message. The default 35ms budget expires while the main thread imports
  // its server. Keep the same sender, validation and local OS fallback.
  const identity = join(dist, 'clawx-windows-gateway-boot-identity.mjs');
  if (existsSync(identity)) {
    const line = 'const timeoutMs = 35;';
    changes.push(transform(identity, [
      [line, 'const timeoutMs = !workerThreads.isMainThread && ' + active + ' ? 225 : 35;'],
      ['function canQueryGateway() {', `function isClawxBootIdentityOwner() {
	return (process.parentPort && process.argv[2] === "gateway") ||
		(process.argv[2] === "acp" && typeof process.send === "function" && process.env.OPENCLAW_EMBEDDED_IN === "ClawX");
}

function canQueryGateway() {`],
      ['if (bootQueryStarted || !workerThreads.isMainThread || !canQueryGateway() || !process.parentPort || process.argv[2] !== "gateway") return;',
        'if (bootQueryStarted || !workerThreads.isMainThread || !canQueryGateway() || !isClawxBootIdentityOwner()) return;'],
      ['if (!workerThreads.isMainThread || !canQueryGateway() || !process.parentPort || process.argv[2] !== "gateway") return;',
        'if (!workerThreads.isMainThread || !canQueryGateway() || !isClawxBootIdentityOwner()) return;'],
    ]));
  }
  for (const write of changes) write();
}
