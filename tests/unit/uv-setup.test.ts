import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { spawn, getUvMirrorEnv, existsSync, execFile } = vi.hoisted(() => ({
  spawn: vi.fn(),
  getUvMirrorEnv: vi.fn(),
  existsSync: vi.fn(),
  execFile: vi.fn(),
}));

vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('child_process', () => ({ spawn, execFile, default: { spawn, execFile } }));
vi.mock('fs', () => ({ existsSync, default: { existsSync } }));
vi.mock('@electron/utils/paths', () => ({ needsWinShell: () => false, quoteForCmd: String }));
vi.mock('@electron/utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@electron/utils/uv-env', () => ({ getUvMirrorEnv }));

function respond(...outcomes: (number | Error)[]) {
  for (const outcome of outcomes) {
    spawn.mockImplementationOnce(() => {
      const child = new EventEmitter();
      queueMicrotask(() => {
        if (outcome instanceof Error) child.emit('error', outcome);
        else child.emit('close', outcome);
      });
      return child;
    });
  }
}

function commands() {
  return spawn.mock.calls.map(([, args]) => args.join(' '));
}

describe('first-run Python preparation', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    // Exercise the direct probe on every CI host. The bundled Windows worker
    // and its fallback are covered in desktop-startup.test.mjs.
    vi.stubGlobal('process', { ...process, platform: 'darwin', resourcesPath: '/clawx' });
    existsSync.mockReturnValue(true);
    getUvMirrorEnv.mockResolvedValue({});
  });

  it('observes without starting work and skips installation if Python is available', async () => {
    const { createUvApi } = await import('@electron/services/uv-api');
    const api = createUvApi();
    expect(await api.status()).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
    respond(0);
    expect(await api.installAll()).toEqual({ success: true });
    expect(await api.status()).toEqual({ success: true });
    expect(commands()).toEqual(['python find 3.12']);
    expect(getUvMirrorEnv).not.toHaveBeenCalled();
    expect(execFile).not.toHaveBeenCalled();
  });

  it('shares the Gateway warmup with a concurrent manual request and a status reader', async () => {
    const { ensureManagedPython } = await import('@electron/utils/uv-setup');
    const { createUvApi } = await import('@electron/services/uv-api');
    respond(1, 0, 0);
    const warmup = ensureManagedPython();
    const api = createUvApi();
    const observer = api.status();
    expect(api.installAll()).toBe(warmup);
    expect(await observer).toEqual({ success: true });
    expect(commands()).toEqual(['python find 3.12', 'python install 3.12', 'python find 3.12']);
  });

  it('keeps failures observable and allows retry after a failed post-install check', async () => {
    const { ensureManagedPython, getPythonSetupStatus } = await import('@electron/utils/uv-setup');
    respond(1, 0, 1, 0);
    const result = await ensureManagedPython();
    expect(result).toMatchObject({ success: false });
    expect(await getPythonSetupStatus()).toEqual(result);
    expect(await ensureManagedPython()).toEqual({ success: true });
    expect(await getPythonSetupStatus()).toEqual({ success: true });
    expect(commands()).toEqual(['python find 3.12', 'python install 3.12', 'python find 3.12', 'python find 3.12']);
  });

  it('retries a failed download only when requested and verifies the new interpreter', async () => {
    const { ensureManagedPython, getPythonSetupStatus } = await import('@electron/utils/uv-setup');
    respond(1, 1, 1, 0, 0);
    expect(await ensureManagedPython()).toMatchObject({ success: false });
    expect(await getPythonSetupStatus()).toMatchObject({ success: false });
    expect(commands()).toEqual(['python find 3.12', 'python install 3.12']);
    expect(await ensureManagedPython()).toEqual({ success: true });
    expect(commands().slice(2)).toEqual(['python find 3.12', 'python install 3.12', 'python find 3.12']);
  });

  it('reports a missing uv instead of pretending that it was installed', async () => {
    const { ensureManagedPython } = await import('@electron/utils/uv-setup');
    existsSync.mockReturnValue(false);
    execFile.mockImplementation((_cmd, _args, _options, callback) => callback(new Error('not found')));
    expect(await ensureManagedPython()).toMatchObject({ success: false, error: expect.stringContaining('uv not found') });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('preserves the fallback without the mirror and handles verification spawn errors', async () => {
    const { ensureManagedPython } = await import('@electron/utils/uv-setup');
    getUvMirrorEnv.mockResolvedValue({ UV_PYTHON_INSTALL_MIRROR: 'test-mirror' });
    respond(1, 1, 0, new Error('check failed'));
    expect(await ensureManagedPython()).toMatchObject({ success: false, error: expect.stringContaining('check failed') });
    expect(commands()).toEqual(['python find 3.12', 'python install 3.12', 'python install 3.12', 'python find 3.12']);
    expect(spawn.mock.calls[1][2].env.UV_PYTHON_INSTALL_MIRROR).toBe('test-mirror');
    expect(spawn.mock.calls[2][2].env.UV_PYTHON_INSTALL_MIRROR).toBe(process.env.UV_PYTHON_INSTALL_MIRROR);
  });
});
