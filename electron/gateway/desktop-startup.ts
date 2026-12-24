import { Worker } from 'node:worker_threads';

// A pending Agent database is often admitted one frame after the first probe.
// Only shorten the first few retries. Keep the host's normal and slow budgets.
export function pendingAdmissionDelay(waitedMs: number, slow: boolean, managedWindows: boolean) {
  if (slow) return 5_000;
  if (!managedWindows || waitedMs >= 400) return undefined;
  return waitedMs < 130 ? 40 : 120;
}

// CreateProcess can block the calling thread on Windows, even for spawn().
// Only the bundled executable uses this path. Keep its path out of the source.
export function checkBundledPython(bin: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { spawn } = require('node:child_process');
      const child = spawn(workerData, ['python', 'find', '3.12'], {
        windowsHide: true, stdio: 'ignore', shell: false, timeout: 15_000,
      });
      child.once('error', error => {
        if (error.code !== 'ENOENT') throw error;
        parentPort.postMessage(false);
      });
      child.once('close', (code, signal) => {
        if (signal) throw new Error('Python check interrupted by ' + signal);
        parentPort.postMessage(code === 0);
      });
    `, { eval: true, workerData: bin });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('Python probe worker exited without a result')));
  });
}

// Only the current managed child can interrupt a single handshake retry delay.
// The signal never publishes readiness. Authentication, RPC and Agent database
// admission must still complete in GatewayManager.
export class GatewayStartupHint {
  private received = false;
  private used = false;
  private wake?: () => void;

  notify(message: unknown): void {
    if (this.received || !message || typeof message !== 'object' ||
        !('type' in message) || message.type !== 'clawx:gateway:probe') return;
    this.received = true;
    this.wake?.();
  }

  async waitForRetry(ms: number): Promise<void> {
    if (this.received && !this.used) {
      this.used = true;
      return;
    }
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.wake = undefined;
        if (this.received) this.used = true;
        resolve();
      };
      const timer = setTimeout(finish, ms);
      this.wake = finish;
    });
  }

  get initialProbeDelay(): 0 | undefined {
    return this.received ? 0 : undefined;
  }
}
