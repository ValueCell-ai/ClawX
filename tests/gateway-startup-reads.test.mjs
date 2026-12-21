import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { applyGatewayStartupReads } from '../scripts/gateway-startup-reads.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'clawx-preview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  mkdirSync(dist);
  const cli = 'pre-bootstrap-Change01.mjs';
  const io = 'io.factory-Change02.mjs';
  const boot = 'clawx-windows-gateway-boot-identity.mjs';
  const write = (file, source) => writeFileSync(join(dist, file), source.replaceAll('\n', '\r\n'));
  const read = file => readFileSync(join(dist, file), 'utf8');
  const load = file => import(pathToFileURL(join(dist, file)).href);
  write(boot, `
    const timeoutMs = 35;
    function canQueryGateway() { return true; }
    function prepare() {
      if (bootQueryStarted || !workerThreads.isMainThread || !canQueryGateway() || !process.parentPort || process.argv[2] !== "gateway") return;
    }
    function respond() {
      if (!workerThreads.isMainThread || !canQueryGateway() || !process.parentPort || process.argv[2] !== "gateway") return;
    }
  `);
  write(cli, `export async function readGuardedGatewayRunConfig(process) {
    const current = {path:'config'};
    const cloneEnvWithPlatformSemantics = x => x;
    return {
      configPath: current.path,
			env: cloneEnvWithPlatformSemantics(process.env),
    };
  }`);
  write('openclaw-state-db-readonly-Change03.mjs', `
    async function withExistingOpenClawStateDatabaseArtifactPreservingReadOnlyAsync(operation, {env}) {
      env.calls.push('snapshot');
      if (env.fail) throw env.fail;
      if (env.absent) return;
      return operation({db: {saved:true}});
    }
    export { withExistingOpenClawStateDatabaseArtifactPreservingReadOnlyAsync as nextAlias };
  `);
  write(io, `
    export class OpenClawStateOwnershipError extends Error {}
    export function captureConfigHealthStateStore(env) {
      const databasePath = 'db';
      const captured = {context: {environment:env, maintenanceScope:env.maintenance,
        runInCapturedSchemaScope: fn => fn()}};
      const createOperationGuard = () => ({assertCurrent(){ if(env.stale) throw Error('stale'); }});
      const readConfigHealthStateInDatabase = db => db;
      const executeExistingOpenClawStateRead = async () => {env.calls.push('worker');return {basis:1};};
      return {
        isCurrent: () => true,
        captureContinuation: () => captureConfigHealthStateStore(env),
        async read() {
				const guard = createOperationGuard();
          const reply = await executeExistingOpenClawStateRead({
						path: databasePath,
          });
          return reply;
        },
      };
    }
    const planSuspiciousConfigRead = () => null;
    const runConfigRecoveryAsync = async (_, store) => store.read();
    async function prepareSuspiciousConfigRead(params) {
      const health = captureConfigHealthStateStore(params.env), appendAudit = null;
      const plan = await runConfigRecoveryAsync(planSuspiciousConfigRead(params, true), health, appendAudit);
      return {plan, recheck: async () => {
        const applyHealth = health.captureContinuation();
        const currentPlan = await runConfigRecoveryAsync(planSuspiciousConfigRead(params, true), applyHealth, appendAudit);
        return currentPlan;
      }};
    }
    const withArtifactPreservingStateReads = fn => fn();
    export async function run(context) {
      return withArtifactPreservingStateReads(async () => {
        const plan = await prepareSuspiciousConfigRead({
          env: context.env,
        });
        return plan;
      });
    }
    function contract(currentPlan, assertCurrentPlan, error, db, context) {
      if (error instanceof OpenClawStateOwnershipError) throw error;
      currentPlan.apply(assertCurrentPlan);
      return { ...context.options, health: readConfigHealthStateInDatabase(db) };
    }
  `);
  return { root, cli, io, boot, read, write, load };
}

test('packaged config preview only uses a fresh snapshot, repairs always reread the write basis', async t => {
  const { root, cli, io, boot, read, load } = fixture(t);
  applyGatewayStartupReads(root);
  const first = [cli, io, boot].map(read);
  applyGatewayStartupReads(root);
  assert.deepEqual([cli, io, boot].map(read), first);
  assert.doesNotMatch(first.join(''), /(?<!\r)\n/);
  assert.match(read(boot), /!workerThreads.isMainThread.*225 : 35/);
  const { readGuardedGatewayRunConfig } = await load(cli);
  const { run, OpenClawStateOwnershipError } = await load(io);
  const symbol = Symbol.for('clawx.gateway.startup-cache.v1');
  const options = await readGuardedGatewayRunConfig({parentPort:{}});
  assert.equal((await run({options,env:{calls:[]}})).plan.basis, 1);
  globalThis[symbol] = () => {};
  t.after(() => { delete globalThis[symbol]; });
  const managed = await readGuardedGatewayRunConfig({parentPort:{}});
  const env = {calls:[]};
  const preview = await run({options:managed,env});
  assert.deepEqual(preview.plan, {state:{saved:true},basis:null});
  assert.deepEqual(env.calls, ['snapshot']);
  assert.deepEqual(await preview.recheck(), {basis:1});
  assert.deepEqual(env.calls, ['snapshot','worker']);
  for (const item of [{absent:true}, {maintenance:{}}, {fail: Error('not supported')}]) {
    const state = {calls:[],...item};
    assert.equal((await run({options:managed,env:state})).plan.basis, 1);
    assert.equal(state.calls.at(-1), 'worker');
  }
  assert.equal((await run({options:await readGuardedGatewayRunConfig({}),env:{calls:[]}})).plan.basis, 1);
  await assert.rejects(run({options:managed,env:{calls:[],stale:true}}), /stale/);
  await assert.rejects(run({options:managed,env:{calls:[],fail:new OpenClawStateOwnershipError()}}),
    OpenClawStateOwnershipError);
});

test('incompatible preview contract fails before editing the runtime', t => {
  const { root, cli, io, read, write } = fixture(t);
  write(io, read(io).replace('currentPlan.apply', 'otherPlan.apply'));
  const before = read(cli);
  assert.throws(() => applyGatewayStartupReads(root), /recovery contract/);
  assert.equal(read(cli), before);
});
