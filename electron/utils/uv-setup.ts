import { app } from 'electron';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import type { HostSuccess } from '@shared/host-api/contract';
import { existsSync } from 'fs';
import { join } from 'path';
import { getUvMirrorEnv } from './uv-env';
import { logger } from './logger';
import { quoteForCmd, needsWinShell } from './paths';
import { checkBundledPython } from '../gateway/desktop-startup';

/**
 * Get the path to the bundled uv binary
 */
function getBundledUvPath(): string {
  const platform = process.platform;
  const arch = process.arch;
  const target = `${platform}-${arch}`;
  const binName = platform === 'win32' ? 'uv.exe' : 'uv';

  if (app.isPackaged) {
    return join(process.resourcesPath, 'bin', binName);
  } else {
    return join(process.cwd(), 'resources', 'bin', target, binName);
  }
}

/**
 * Resolve the best uv binary to use.
 *
 * In packaged mode we always prefer the bundled binary so we never accidentally
 * pick up a system-wide uv that may be a different (possibly broken) version.
 * In dev we fall through to the system PATH for convenience.
 */
async function resolveUvBin(): Promise<string> {
  const bundled = getBundledUvPath();
  if (app.isPackaged && existsSync(bundled)) return bundled;

  try {
    await promisify(execFile)(process.platform === 'win32' ? 'where.exe' : 'which', ['uv'], {
      timeout: 5000,
      windowsHide: true,
    });
    return 'uv';
  } catch {
    if (existsSync(bundled)) return bundled;
    throw new Error(`uv not found on PATH or at ${bundled}`);
  }
}

async function isPythonReady(uvBin: string): Promise<boolean> {
  if (process.platform === 'win32' && app.isPackaged && uvBin === getBundledUvPath()) {
    try {
      return await checkBundledPython(uvBin);
    } catch (error) {
      logger.warn('Python probe worker unavailable, using the normal probe', error);
    }
  }
  const useShell = needsWinShell(uvBin);
  return new Promise((resolve, reject) => {
    const child = spawn(useShell ? quoteForCmd(uvBin) : uvBin, ['python', 'find', '3.12'], {
      shell: useShell,
      windowsHide: true,
      stdio: 'ignore',
      timeout: 15_000,
    });
    child.on('close', (code, signal) => {
      if (signal) reject(new Error(`Python check interrupted by ${signal}`));
      else resolve(code === 0);
    });
    child.on('error', reject);
  });
}

/**
 * Run `uv python install 3.12` once with the given environment.
 * Returns on success, throws with captured stderr on failure.
 */
async function runPythonInstall(
  uvBin: string,
  env: Record<string, string | undefined>,
  label: string,
): Promise<void> {
  const useShell = needsWinShell(uvBin);
  return new Promise<void>((resolve, reject) => {
    const stderrChunks: string[] = [];
    const stdoutChunks: string[] = [];

    const child = spawn(useShell ? quoteForCmd(uvBin) : uvBin, ['python', 'install', '3.12'], {
      shell: useShell,
      env,
      timeout: 5 * 60_000,
      windowsHide: true,
    });

    child.stdout?.on('data', (data) => {
      const line = data.toString().trim();
      if (line) {
        stdoutChunks.push(line);
        logger.debug(`[python-setup:${label}] stdout: ${line}`);
      }
    });

    child.stderr?.on('data', (data) => {
      const line = data.toString().trim();
      if (line) {
        stderrChunks.push(line);
        logger.info(`[python-setup:${label}] stderr: ${line}`);
      }
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        const stderr = stderrChunks.join('\n');
        const stdout = stdoutChunks.join('\n');
        const detail = stderr || stdout || '(no output captured)';
        reject(new Error(
          `Python installation failed with code ${code} [${label}]\n` +
          `  uv binary: ${uvBin}\n` +
          `  platform: ${process.platform}/${process.arch}\n` +
          `  output: ${detail}`
        ));
      }
    });

    child.on('error', (err) => {
      reject(new Error(
        `Python installation spawn error [${label}]: ${err.message}\n` +
        `  uv binary: ${uvBin}\n` +
        `  platform: ${process.platform}/${process.arch}`
      ));
    });
  });
}

/**
 * Use bundled uv to install a managed Python version (default 3.12).
 *
 * Tries with mirror env first (for CN region), then retries without mirror
 * if the first attempt fails, to rule out mirror-specific issues.
 */
async function installPython(uvBin: string): Promise<void> {
  const uvEnv = await getUvMirrorEnv();
  const hasMirror = Object.keys(uvEnv).length > 0;

  logger.info(
    `Setting up managed Python 3.12 ` +
    `(uv=${uvBin}, arch=${process.arch}, mirror=${hasMirror})`
  );

  const baseEnv: Record<string, string | undefined> = { ...process.env };

  // Attempt 1: with mirror (if applicable)
  try {
    await runPythonInstall(uvBin, { ...baseEnv, ...uvEnv }, hasMirror ? 'mirror' : 'default');
  } catch (firstError) {
    logger.warn('Python install attempt 1 failed:', firstError);

    if (hasMirror) {
      // Attempt 2: retry without mirror to rule out mirror issues
      logger.info('Retrying Python install without mirror...');
      try {
        await runPythonInstall(uvBin, baseEnv, 'no-mirror');
      } catch (secondError) {
        logger.error('Python install attempt 2 (no mirror) also failed:', secondError);
        throw secondError;
      }
    } else {
      throw firstError;
    }
  }
}

async function preparePython(): Promise<HostSuccess> {
  try {
    const uvBin = await resolveUvBin();
    if (!(await isPythonReady(uvBin))) {
      await installPython(uvBin);
      if (!(await isPythonReady(uvBin))) {
        throw new Error('uv could not find Python 3.12 after installation');
      }
    }
    return { success: true };
  } catch (error) {
    logger.error('Python preparation failed:', error);
    return { success: false, error: String(error) };
  }
}

let pending: Promise<HostSuccess> | undefined;
let lastResult: HostSuccess | null = null;

// A Gateway startup and a manual retry may overlap. Only share active work,
// so a later startup can repair an environment that has since been removed.
export function ensureManagedPython(): Promise<HostSuccess> {
  pending ??= preparePython().then((result) => {
    lastResult = result;
    pending = undefined;
    return result;
  });
  return pending;
}

// Observing the current attempt never starts a download. Null means that no
// Gateway startup or explicit preparation has run in this process yet.
export async function getPythonSetupStatus(): Promise<HostSuccess | null> {
  return pending ?? lastResult;
}
