import { logger } from '../utils/logger';
import { LifecycleSupersededError } from './lifecycle-controller';
import { GatewayStartupMigrationRequiredError, GatewayStartupPreparationError } from './startup-preparation';
import {
  connectGatewayWithStartupRetry,
  getGatewayStartupFailureReason,
  getGatewayStartupRecoveryAction,
} from './startup-recovery';

const MAX_DOCTOR_REPAIRS = 2;

type PostStartStatus = { state: string; connectedAt?: number; gatewayReady?: boolean };

/** Return whether startup connected. A still-migrating Gateway syncs auth on admission. */
export async function startGatewayAndSyncAuth(
  gateway: {
    start(): Promise<void>;
    getStatus(): PostStartStatus;
    on(event: 'status', listener: (status: PostStartStatus) => void): unknown;
    off(event: 'status', listener: (status: PostStartStatus) => void): unknown;
  },
  syncAuth: () => Promise<void>,
): Promise<boolean> {
  await gateway.start();
  const status = gateway.getStatus();
  if (status.state !== 'running') return false;
  // Auth synchronization discovers the live roster and writes per-Agent credentials.
  // A paired desktop can authenticate while its Agent databases are still pending.
  if (status.gatewayReady === false) {
    const connectedAt = status.connectedAt;
    const onStatus = (next: PostStartStatus) => {
      const sameConnection = next.state === 'running' && next.connectedAt === connectedAt;
      if (sameConnection && next.gatewayReady === false) return;
      gateway.off('status', onStatus);
      if (sameConnection && next.gatewayReady === true) {
        void syncAuth().catch((error) => logger.warn('Post-start Gateway provider auth sync failed:', error));
      }
    };
    gateway.on('status', onStatus);
    return true;
  }
  await syncAuth();
  return true;
}

export interface ExistingGatewayInfo {
  port: number;
  externalToken?: string;
}

type StartupHooks = {
  port: number;
  ownedPid?: never; // Removed: pid is now read dynamically in findExistingGateway to avoid stale-snapshot bug
  shouldWaitForPortFree: boolean;
  maxStartAttempts?: number;
  /** Returns true when the manager still owns a living Gateway process (e.g. after a code-1012 in-process restart). */
  hasOwnedProcess: () => boolean;
  resetStartupStderrLines: () => void;
  getStartupStderrLines: () => string[];
  getProcessExitCode: () => number | null;
  assertLifecycle: (phase: string) => void;
  findExistingGateway: (port: number) => Promise<ExistingGatewayInfo | null>;
  connect: (port: number, externalToken?: string) => Promise<void>;
  onConnectedToExistingGateway: () => void;
  waitForPortFree: (port: number) => Promise<void>;
  startProcess: () => Promise<void>;
  waitForReady: (port: number) => Promise<void>;
  terminateStaleOwnedProcess: () => Promise<void>;
  onConnectedToManagedGateway: () => void;
  runDoctorRepair: () => Promise<boolean>;
  onDoctorRepairSuccess: () => void;
  delay: (ms: number) => Promise<void>;
  waitForConnectRetry?: (ms: number) => Promise<void>;
};

async function connectWithStartupRetry(
  hooks: StartupHooks,
  port: number,
  externalToken?: string,
): Promise<void> {
  await connectGatewayWithStartupRetry({
    connect: hooks.connect,
    port,
    externalToken,
    delay: hooks.waitForConnectRetry ?? hooks.delay,
    beforeAttempt: () => hooks.assertLifecycle('start/connect-retry'),
    logWarn: (message) => logger.warn(message),
    logInfo: (message) => logger.info(message),
  });
}

export async function runGatewayStartupSequence(hooks: StartupHooks): Promise<void> {
  let doctorRepairs = 0;
  let lastRepairedReason: string | undefined;
  let startAttempts = 0;
  const maxStartAttempts = hooks.maxStartAttempts ?? 3;

  while (true) {
    startAttempts++;
    hooks.assertLifecycle('start');
    hooks.resetStartupStderrLines();

    try {
      logger.debug('Checking for existing Gateway...');
      const existing = await hooks.findExistingGateway(hooks.port);
      hooks.assertLifecycle('start/find-existing');
      if (existing) {
        logger.debug(`Found existing Gateway on port ${existing.port}`);
        await connectWithStartupRetry(hooks, existing.port, existing.externalToken);
        hooks.assertLifecycle('start/connect-existing');
        hooks.onConnectedToExistingGateway();
        return;
      }

      // When the Gateway did an in-process restart (WS close 1012), the
      // UtilityProcess is still alive but its WS server may be mid-rebuild,
      // so findExistingGateway's quick probe returns null.  Rather than
      // waiting for the port to free (it never will — the process holds it)
      // and then spawning a duplicate, wait for the existing process to
      // become ready and reconnect to it.
      if (hooks.hasOwnedProcess()) {
        logger.info('Owned Gateway process still alive (likely in-process restart); waiting for it to become ready');
        try {
          await hooks.waitForReady(hooks.port);
        } catch (error) {
          if (error instanceof LifecycleSupersededError) throw error;
          hooks.assertLifecycle('start/wait-ready-owned-failure');
          logger.warn('Owned Gateway process did not recover after an in-process restart; terminating the stale process');
          await hooks.terminateStaleOwnedProcess();
          throw new Error('Gateway process exited before becoming ready after an in-process restart', { cause: error });
        }
        hooks.assertLifecycle('start/wait-ready-owned');
        await connectWithStartupRetry(hooks, hooks.port);
        hooks.assertLifecycle('start/connect-owned');
        hooks.onConnectedToExistingGateway();
        return;
      }

      logger.debug('No existing Gateway found, starting new process...');

      if (hooks.shouldWaitForPortFree) {
        await hooks.waitForPortFree(hooks.port);
        hooks.assertLifecycle('start/wait-port');
      }

      await hooks.startProcess();
      hooks.assertLifecycle('start/start-process');

      await hooks.waitForReady(hooks.port);
      hooks.assertLifecycle('start/wait-ready');

      await connectWithStartupRetry(hooks, hooks.port);
      hooks.assertLifecycle('start/connect');

      hooks.onConnectedToManagedGateway();
      return;
    } catch (error) {
      if (error instanceof LifecycleSupersededError) {
        throw error;
      }

      // stop() can make waitForReady reject with an ordinary process-exit error.
      // Verify the epoch before classifying that exit or starting recovery work.
      hooks.assertLifecycle('start/recovery');
      if (error instanceof GatewayStartupPreparationError) throw error;
      const startupStderrLines = hooks.getStartupStderrLines();
      const failureReason = error instanceof GatewayStartupMigrationRequiredError
        ? error.reason
        : getGatewayStartupFailureReason(startupStderrLines);
      // Another Doctor run is useful only when the previous one made progress,
      // which shows as the Gateway refusing for a different reason.
      const repairExhausted = doctorRepairs >= MAX_DOCTOR_REPAIRS
        || (doctorRepairs > 0 && failureReason === lastRepairedReason);
      const recoveryAction = error instanceof GatewayStartupMigrationRequiredError
        ? (repairExhausted ? 'fail' : 'repair')
        : getGatewayStartupRecoveryAction({
          startupError: error,
          startupStderrLines,
          processExitCode: hooks.getProcessExitCode(),
          configRepairAttempted: repairExhausted,
          attempt: startAttempts,
          maxAttempts: maxStartAttempts,
        });

      if (recoveryAction === 'repair') {
        doctorRepairs++;
        lastRepairedReason = failureReason;
        logger.warn(
          `Detected invalid OpenClaw config during Gateway startup; running doctor repair before retry (${doctorRepairs}/${MAX_DOCTOR_REPAIRS})`,
        );
        let repaired: boolean;
        try {
          repaired = await hooks.runDoctorRepair();
        } finally {
          // A cancelled Doctor preparation may reject with an ordinary error.
          // Supersession must win on both outcomes before Main updates status.
          hooks.assertLifecycle('start/doctor-repair');
        }
        if (repaired) {
          logger.info('OpenClaw doctor repair completed; retrying Gateway startup');
          hooks.onDoctorRepairSuccess();
        } else {
          // Doctor exits non-zero for any unhealthy plugin even after its
          // migrations succeed; the Gateway decides whether state is usable.
          logger.warn('OpenClaw doctor repair did not finish cleanly; retrying Gateway startup to verify state');
        }
        continue;
      }

      if (recoveryAction === 'retry') {
        logger.warn(`Transient start error: ${String(error)}. Retrying... (${startAttempts}/${maxStartAttempts})`);
        await hooks.delay(1000);
        continue;
      }

      throw error;
    }
  }
}
