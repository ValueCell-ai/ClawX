import { navigateToSection } from './fixtures/navigation';
import { showTooltip } from './fixtures/floating-ui';
import type { ElectronApplication, Page } from '@playwright/test';
import { expect, installIpcMocks, test } from './fixtures/electron';

async function installComputerFixture(electronApp: ElectronApplication, supported = true, mac = true, grantPermissions = true) {
  await electronApp.evaluate(({ ipcMain }, options) => {
    type Request = { id: string; module: string; action: string; payload?: { enabled: boolean } };
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, request: Request) => unknown> })._invokeHandlers.get('host:invoke')!;
    const state = {
      enabled: false, supported: options.supported, running: false,
      state: 'stopped', reason: null as string | null,
      permissions: options.mac ? { accessibility: false, screenRecording: 'denied' } : null,
    };
    const calls: string[] = [];
    Object.assign(globalThis, { computerUseCalls: calls, computerUseFixtureState: state });
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event, request: Request) => {
      if (request.module !== 'computerUse') return original(event, request);
      calls.push(request.action);
      if (request.action === 'setEnabled') state.enabled = request.payload!.enabled;
      if (request.action === 'requestPermissions') {
        if (!state.enabled) throw new Error('disabled');
        if (options.grantPermissions) {
          state.permissions = { accessibility: true, screenRecording: 'granted' };
          state.running = true;
        }
      }
      if (request.action === 'retry') {
        state.running = true;
        state.state = 'running';
        state.reason = null;
      }
      if (!state.enabled) { state.running = false; state.state = 'stopped'; }
      return { id: request.id, ok: true, data: state };
    });
  }, { supported, mac, grantPermissions });
}

async function enableDeveloperMode(page: Page) {
  await navigateToSection(page, 'advanced');
  await page.getByTestId('settings-dev-mode-switch').click();
  await expect(page.getByTestId('settings-dev-mode-switch')).toHaveAttribute('data-state', 'checked');
}

test.afterEach(async ({ page }) => {
  const settingsLink = page.getByTestId('sidebar-nav-settings');
  if (await settingsLink.count() === 0) return;
  await settingsLink.click();
  await page.getByTestId('settings-nav-advanced').click();
  const devModeSwitch = page.getByTestId('settings-dev-mode-switch');
  if (await devModeSwitch.getAttribute('data-state') === 'checked') await devModeSwitch.click();
});

test('Computer Use is default off and only the explicit button requests permissions', async ({ electronApp, page }) => {
  await installComputerFixture(electronApp);
  await page.getByTestId('setup-skip-button').click();
  await enableDeveloperMode(page);
  await navigateToSection(page, 'computer-use');
  const settingsPage = page.getByTestId('computer-use-page');
  const settingsCard = settingsPage.getByTestId('computer-use-settings');
  const toggle = settingsCard.getByRole('switch', { name: 'Allow computer operation' });
  const request = settingsCard.getByTestId('computer-use-request-permissions');
  await expect(settingsPage).toBeVisible();
  await expect(settingsPage).toContainText('Let assistants view the screen and operate this computer');
  await expect(settingsPage.getByTestId('computer-use-start-task')).toHaveCount(0);
  await expect(settingsPage).not.toContainText('computer tool');
  await expect(settingsPage.getByRole('button', { name: 'Refresh', exact: true })).toHaveCount(0);
  await expect(settingsCard.getByRole('status', { name: 'Runtime status' })).toBeVisible();
  await expect(toggle).toHaveAccessibleDescription('Disabled');
  await expect(settingsCard.getByRole('heading', { name: 'macOS Permissions' })).toBeVisible();
  await expect(settingsCard.getByTestId('computer-use-runtime')).toHaveText('Disabled');
  await expect(toggle).not.toBeChecked();
  await expect(request).toBeDisabled();
  await expect(page.getByTestId('computer-use-accessibility')).toBeVisible();
  await expect(page.getByTestId('computer-use-screen-recording')).toBeVisible();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(request).toBeEnabled();
  await expect(settingsCard.getByTestId('computer-use-retry')).toHaveCount(0);
  expect(await electronApp.evaluate(() => (globalThis as unknown as { computerUseCalls: string[] }).computerUseCalls)).not.toContain('requestPermissions');
  await page.reload();
  await expect(toggle).toBeChecked();
  await request.click();
  await expect(request).toHaveCount(0);
  await expect(page.getByTestId('computer-use-permission-hint')).toHaveCount(0);
  await expect(page.getByTestId('computer-use-accessibility')).toHaveText('Granted');
  await expect(page.getByTestId('computer-use-screen-recording')).toHaveText('Granted');
  await expect(page.getByTestId('computer-use-runtime')).toContainText(/running|运行|実行中|работает/);
  const startTask = settingsPage.getByRole('button', { name: 'Start task', exact: true });
  await startTask.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Start a task with /computer-use');
  await startTask.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(settingsPage.getByTestId('computer-use-start-task')).toHaveCount(0);
  await expect(request).toHaveCount(0);
  expect(await electronApp.evaluate(() => (globalThis as unknown as { computerUseCalls: string[] }).computerUseCalls.filter((action) => action === 'requestPermissions'))).toHaveLength(1);
});

test('running Computer Use opens an editable task with the skill and keeps the draft', async ({ electronApp, page }) => {
  await installIpcMocks(electronApp, {
    gatewayStatus: { state: 'running', gatewayReady: true, port: 18789 },
    gatewayRpc: { '["sessions.list",{}]': { success: true, result: { sessions: [] } } },
    hostApi: {
      '["/api/agents","GET"]': {
        success: true, defaultAgentId: 'main',
        agents: [{ id: 'main', name: 'Main', workspace: '~/.openclaw/workspace', mainSessionKey: 'agent:main:main' }],
      },
      '["/api/skills/quick-access","POST"]': { success: true, skills: [{ name: 'computer-use', description: 'Computer Use' }] },
    },
  });
  await installComputerFixture(electronApp);
  await page.getByTestId('setup-skip-button').click();
  await enableDeveloperMode(page);
  await page.getByTestId('sidebar-new-chat').click();
  const input = page.getByTestId('chat-composer-input');
  await input.fill('Inspect the desktop');
  await navigateToSection(page, 'computer-use');
  await page.getByTestId('computer-use-toggle').click();
  await page.getByTestId('computer-use-request-permissions').click();
  await page.setViewportSize({ width: 720, height: 800 });
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  const startTask = page.getByTestId('computer-use-start-task');
  await showTooltip(startTask, page.getByRole('tooltip', { name: 'Start a task with /computer-use' }));
  await startTask.click();
  await expect(input.getByTestId('chat-composer-skill-token')).toHaveText('/computer-use');
  await expect(input).toHaveText('/computer-use Inspect the desktop');
  await expect(input).toBeFocused();
  await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
});

test('unsupported platforms cannot opt in and non-macOS does not show macOS permissions', async ({ electronApp, page }) => {
  await installComputerFixture(electronApp, false, false);
  await page.getByTestId('setup-skip-button').click();
  await enableDeveloperMode(page);
  await navigateToSection(page, 'computer-use');
  await expect(page.getByTestId('computer-use-toggle')).toBeDisabled();
  await expect(page.getByTestId('computer-use-request-permissions')).toHaveCount(0);
});

test('an unchanged permission request shows guidance without implicitly re-prompting', async ({ electronApp, page }) => {
  await installComputerFixture(electronApp, true, true, false);
  await page.getByTestId('setup-skip-button').click();
  await enableDeveloperMode(page);
  await navigateToSection(page, 'computer-use');
  const feedback = page.getByTestId('computer-use-permission-feedback');
  await expect(feedback).toHaveCount(0);
  await page.getByTestId('computer-use-toggle').click();
  await expect(feedback).toHaveCount(0);
  await page.getByTestId('computer-use-request-permissions').click();
  await expect(feedback).toBeVisible();
  await expect(feedback).toContainText(/System Settings/);
  await expect(page.getByTestId('computer-use-request-permissions')).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect(await electronApp.evaluate(() => (globalThis as unknown as { computerUseCalls: string[] }).computerUseCalls.filter((action) => action === 'requestPermissions'))).toHaveLength(1);
  await page.getByTestId('computer-use-toggle').click();
  await expect(feedback).toHaveCount(0);
});

test('the real host defaults off and rejects permission requests without loading the driver', async ({ electronApp, page }) => {
  const result = await page.evaluate(async () => {
    const status = await window.clawx.hostInvoke({ id: 'computer-status', module: 'computerUse', action: 'status' });
    const request = await window.clawx.hostInvoke({ id: 'computer-request', module: 'computerUse', action: 'requestPermissions' });
    return { status, request };
  });
  expect(result.status).toMatchObject({ ok: true, data: { enabled: false, running: false } });
  expect(result.request).toMatchObject({ ok: false, error: { message: 'Computer Use is disabled' } });
  const nativeLibraries = await electronApp.evaluate(() => {
    const report = process.report.getReport() as { sharedObjects: string[] };
    return report.sharedObjects.filter((file) => /cua_driver_(sdk|node_runtime)/.test(file));
  });
  expect(nativeLibraries).toEqual([]);
});

test('polls lifecycle changes and offers retry only for startup failure or unexpected exit', async ({ electronApp, page }) => {
  await installComputerFixture(electronApp, true, false);
  await page.getByTestId('setup-skip-button').click();
  await enableDeveloperMode(page);
  await page.getByTestId('sidebar-nav-computer-use').click();
  await page.getByTestId('computer-use-toggle').click();
  await electronApp.evaluate(() => {
    const state = (globalThis as unknown as { computerUseFixtureState: Record<string, unknown> }).computerUseFixtureState;
    Object.assign(state, { state: 'starting', reason: null });
  });
  await expect(page.getByTestId('computer-use-runtime')).toHaveText('Starting driver…');
  const retry = page.getByRole('button', { name: 'Retry startup' });
  const runtimeReason = page.getByTestId('computer-use-reason');
  await expect(retry).toHaveCount(0);
  for (const { reason, message, retryCount } of [
    { reason: 'missingBinary', message: 'Reinstall ClawX', retryCount: 0 },
    { reason: 'stopFailed', message: 'Driver cleanup failed', retryCount: 0 },
    { reason: 'startupFailed', message: 'The driver could not start', retryCount: 1 },
    { reason: 'exited', message: 'The driver stopped unexpectedly', retryCount: 1 },
  ]) {
    await electronApp.evaluate((_, unavailableReason) => {
      const state = (globalThis as unknown as { computerUseFixtureState: Record<string, unknown> }).computerUseFixtureState;
      Object.assign(state, { state: 'unavailable', reason: unavailableReason });
    }, reason);
    await expect(runtimeReason).toContainText(message);
    await expect(retry).toHaveCount(retryCount);
  }
  await retry.click();
  await expect(page.getByTestId('computer-use-runtime')).toHaveText('Driver running');
  await expect(runtimeReason).toHaveCount(0);
  await expect(page.getByTestId('computer-use-toggle')).toBeChecked();
  const calls = await electronApp.evaluate(() => (globalThis as unknown as { computerUseCalls: string[] }).computerUseCalls);
  expect(calls.filter((call) => call === 'setEnabled')).toHaveLength(1);
  expect(calls.filter((call) => call === 'retry')).toHaveLength(1);
  expect(calls).not.toContain('requestPermissions');
});

test('failed opt-in displays an error and retains the safe host state', async ({ electronApp, page }) => {
  await installComputerFixture(electronApp);
  await installIpcMocks(electronApp, { hostApiErrors: {
    '["computerUse","setEnabled",{"enabled":true}]': 'Computer Use startup failed',
  } });
  await page.getByTestId('setup-skip-button').click();
  await enableDeveloperMode(page);
  await navigateToSection(page, 'computer-use');
  await page.getByTestId('computer-use-toggle').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('computer-use-toggle')).not.toBeChecked();
  await expect(page.getByTestId('computer-use-toggle')).toBeEnabled();
  await expect(page.getByTestId('computer-use-request-permissions')).toBeDisabled();
});
