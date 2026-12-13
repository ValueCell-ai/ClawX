import type { ProviderAccount } from '../../shared/host-api/contract';
import { navigateToSection } from './fixtures/navigation';
import { closeElectronApp, expect, getRecordedHostInvocations, installIpcMocks, test } from './fixtures/electron';

const accountDefaults = {
  enabled: true,
  isDefault: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

test.describe('ClawX Electron smoke flows', () => {
  test('shows one welcome screen with live checks on a fresh profile', async ({ page }) => {
    await expect(page.getByTestId('setup-page')).toBeVisible();
    await expect(page.getByTestId('setup-welcome-step')).toBeVisible();
    await expect(page.getByTestId('setup-step-surface')).toHaveCSS('box-shadow', 'none');
    await expect(page.getByTestId('setup-welcome-step').getByRole('button', { name: 'English' })).toHaveCSS('font-size', '14px');
    for (const heading of await page.getByTestId('setup-page').getByRole('heading').all()) {
      await expect(heading).toHaveCSS('font-weight', '500');
      expect(await heading.evaluate(el => getComputedStyle(el).fontFamily)).not.toMatch(/Georgia|Times New Roman/);
    }
    await expect(page.getByTestId('setup-skip-button')).toBeVisible();
    const heading = page.getByRole('heading', { name: 'Welcome to ClawX', exact: true });
    const wordmark = heading.getByTestId('setup-wordmark');
    await expect(wordmark).toBeVisible();
    await expect(wordmark).not.toHaveCSS('mask-image', 'none');
    await expect(page.getByTestId('main-layout')).toHaveCount(0);
    await expect(page.getByTestId('setup-service').getByRole('status')).toHaveText('Stopped');
    await expect(page.getByTestId('setup-python').getByRole('status')).toHaveText('Not checked');
    await expect(page.getByTestId('setup-model').getByRole('status')).toHaveText('Not configured');
    await page.screenshot({ path: test.info().outputPath('stopped.png'), scale: 'css', animations: 'disabled' });
    await page.getByRole('button', { name: 'View Logs' }).click();
    const logs = page.getByTestId('setup-runtime-logs');
    await expect(logs).toBeVisible();
    await expect(logs).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0.4)');
    await expect(logs.getByRole('button', { name: 'Open Log Folder' })).toHaveCSS('font-size', '14px');
  });

  test('keeps optional setup independent of Gateway readiness and opens the existing provider dialog', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', gatewayReady: false, port: 18789 },
      hostApi: {
        '["uv","status",null]': { success: false, error: 'offline' },
        '["uv","installAll",null]': { success: true },
      },
      recordHostInvocations: true,
    });
    await page.reload();
    const service = page.getByTestId('setup-service');
    const python = page.getByTestId('setup-python');
    await expect(service.getByRole('status')).toHaveText('Starting');
    await expect(python.getByRole('status')).toHaveText('Setup failed');
    await page.getByRole('button', { name: '中文' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('欢迎使用 ClawX');
    await expect(python.getByRole('status')).toHaveText('准备失败');
    const installs = async () => (await getRecordedHostInvocations(electronApp))
      .filter(call => call.module === 'uv' && call.action === 'installAll');
    expect(await installs()).toHaveLength(0);
    await python.getByRole('button', { name: '重试' }).click();
    await expect(python.getByRole('status')).toHaveText('已就绪');
    await expect(python).toHaveText(/^Python 3\.12\s*已就绪$/);
    expect(await installs()).toHaveLength(1);
    await electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.send('gateway:status-changed', {
        state: 'running', gatewayReady: true, port: 18789,
      });
    });
    await expect(service.getByRole('status')).toHaveText('已就绪');
    await expect(page.getByTestId('setup-model').getByRole('status')).toHaveText('未配置');
    const explore = page.getByRole('button', { name: '先看看', exact: true });
    const configure = page.getByRole('button', { name: '配置模型', exact: true });
    await expect(explore.locator('svg[aria-hidden="true"]')).toBeVisible();
    await expect(configure.locator('svg[aria-hidden="true"]')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('welcome-zh.png'), scale: 'css', animations: 'disabled' });
    await configure.click();
    await expect(page.getByTestId('main-layout')).toBeVisible();
    await expect(page.getByTestId('models-page')).toBeVisible();
    await expect(page.getByTestId('add-provider-type-openai')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('models-page')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('models-page')).toBeVisible();
    await expect(page.getByTestId('setup-page')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('keeps entry available while starting, with no download or provider writes on a failed check', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'starting', gatewayReady: false, port: 18789 },
      hostApiErrors: { '["providers","accounts",null]': 'Provider snapshot unavailable' },
      hostApi: {
        '["uv","status",null]': { success: true },
        '["logs","dir",null]': { dir: '/test/logs' },
        '["shell","openPath",{"path":"/test/logs"}]': '',
      },
      recordHostInvocations: true,
    });
    await page.reload();
    const model = page.getByTestId('setup-model');
    await expect(model.getByRole('status')).toHaveText('Check failed');
    await expect(page.getByTestId('setup-configure-model')).toHaveCount(0);
    await model.getByRole('button', { name: 'Retry' }).click();
    await expect(model.getByRole('status')).toHaveText('Check failed');
    await page.getByRole('button', { name: 'View Logs' }).click();
    await page.getByRole('button', { name: 'Open Log Folder' }).click();
    const calls = await getRecordedHostInvocations(electronApp);
    expect(calls).toContainEqual(expect.objectContaining({ module: 'shell', action: 'openPath', payload: { path: '/test/logs' } }));
    expect(calls.filter(call => call.module === 'providers' && call.action === 'accounts').length).toBeGreaterThanOrEqual(2);
    expect(calls.some(call => call.module === 'uv' && call.action === 'installAll')).toBe(false);
    expect(calls.some(call => call.module === 'providers' && call.action === 'createAccount')).toBe(false);
    await page.getByTestId('setup-skip-button').click();
    await expect(page.getByTestId('main-layout')).toBeVisible();
  });

  test('updates after a disconnect and takes an incomplete account to its existing provider', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', gatewayReady: true, port: 18789 },
      hostApi: {
        '["providers","accounts",null]': [
          { ...accountDefaults, id: 'incomplete', vendorId: 'openai', label: 'My OpenAI', authMode: 'api_key' },
          { ...accountDefaults, id: 'disabled', vendorId: 'ollama', label: 'Local', authMode: 'local', enabled: false },
        ] satisfies ProviderAccount[],
        '["providers","accountKeyInfo",null]': [{ accountId: 'incomplete', hasKey: false, keyMasked: null }],
        '["uv","status",null]': { success: true },
      },
    });
    await page.reload();
    const service = page.getByTestId('setup-service');
    await expect(service.getByRole('status')).toHaveText('Ready');
    await expect(page.getByTestId('setup-model').getByRole('status')).toHaveText('Not configured');
    await electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.send('gateway:status-changed', { state: 'stopped', port: 18789 });
    });
    await expect(service.getByRole('status')).toHaveText('Stopped');
    await expect(service.getByRole('button', { name: 'Start' })).toBeVisible();
    await page.getByTestId('setup-configure-model').click();
    await expect(page.getByTestId('provider-card-incomplete')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('can enter with a configured account despite local failures and retry startup explicitly', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'error', error: 'Service failed', port: 18789 },
      hostApi: {
        '["gateway","start",null]': { success: false, error: 'Still unavailable' },
        '["openclaw","status",null]': { packageExists: false, isBuilt: false },
        '["uv","status",null]': { success: false },
        '["providers","accounts",null]': [
          { ...accountDefaults, id: 'local', label: 'Local', vendorId: 'ollama', authMode: 'local' },
        ] satisfies ProviderAccount[],
      },
      recordHostInvocations: true,
    });
    await page.reload();
    await expect(page.getByTestId('setup-model').getByRole('status')).toHaveText('Configured');
    await expect(page.getByTestId('setup-skip-button')).toHaveAccessibleName('Open ClawX');
    await expect(page.getByTestId('setup-configure-model')).toHaveCount(0);
    const service = page.getByTestId('setup-service');
    await expect(service).toContainText('Runtime files are missing');
    await service.getByRole('button', { name: 'Retry' }).click();
    await page.getByRole('button', { name: 'View Logs' }).click();
    await expect(page.getByTestId('setup-runtime-logs')).toContainText('Still unavailable');
    await page.getByRole('button', { name: 'Hide Logs' }).click();
    await page.getByRole('button', { name: 'Русский' }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 480, height: 680 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Добро пожаловать в ClawX');
    expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath('failed-ru.png'), scale: 'css', animations: 'disabled' });
    const calls = await getRecordedHostInvocations(electronApp);
    expect(calls.filter(call => call.module === 'gateway' && call.action === 'start')).toHaveLength(1);
    expect(calls.filter(call => call.module === 'uv' && call.action === 'installAll')).toHaveLength(0);
    await page.getByTestId('setup-skip-button').click();
    await expect(page.getByTestId('main-layout')).toBeVisible();
  });

  test('can skip setup and navigate to the models page', async ({ page }) => {
    await expect(page.getByTestId('setup-page')).toBeVisible();
    await page.getByRole('button', { name: 'Explore ClawX' }).click();

    await expect(page.getByTestId('main-layout')).toBeVisible();
    await expect(page.getByTestId('chat-toolbar-actions').getByRole('button', { name: 'Refresh chat' })).toHaveCount(0);
    await navigateToSection(page, 'models');

    await expect(page.getByTestId('models-page')).toBeVisible();
    await expect(page.getByTestId('models-page-title')).toBeVisible();
    await expect(page.getByTestId('providers-settings')).toBeVisible();
  });

  test('persists skipped setup across relaunch for the same isolated profile', async ({ electronApp, launchElectronApp }) => {
    const firstWindow = await electronApp.firstWindow();
    await firstWindow.waitForLoadState('domcontentloaded');
    await firstWindow.getByRole('button', { name: '日本語' }).click();
    await expect(firstWindow.getByRole('heading', { level: 1 })).toHaveAccessibleName('ClawX へようこそ');
    await expect(firstWindow.getByTestId('setup-skip-button')).toHaveText('まずは見てみる');
    await firstWindow.getByTestId('setup-skip-button').click();
    await expect(firstWindow.getByTestId('main-layout')).toBeVisible();

    await closeElectronApp(electronApp);

    const relaunchedApp = await launchElectronApp();
    try {
      const relaunchedWindow = await relaunchedApp.firstWindow();
      await relaunchedWindow.waitForLoadState('domcontentloaded');

      await expect(relaunchedWindow.getByTestId('main-layout')).toBeVisible();
      await expect(relaunchedWindow.getByTestId('setup-page')).toHaveCount(0);
      await expect(relaunchedWindow.getByTestId('sidebar-nav-settings')).toContainText('設定');
    } finally {
      await closeElectronApp(relaunchedApp);
    }
  });
});
