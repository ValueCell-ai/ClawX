import { closeElectronApp, expect, getRecordedHostInvocations, getStableWindow, installIpcMocks, test } from './fixtures/electron';
import { navigateToSection } from './fixtures/navigation';

function stableKey(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([name, item]) => `${JSON.stringify(name)}:${stableKey(item)}`).join(',')}}`;
}

test('keeps fallback controls in service settings and preserves saved policies on unrelated edits', async ({ launchElectronApp }, testInfo) => {
  const app = await launchElectronApp({ skipSetup: true });
  const accountId = 'custom-12345678';
  const backupId = 'custom-87654321';
  const modelA = 'custom-12345678/model-alpha';
  const agent = { id: 'main', name: 'Main', isDefault: true, workspace: '/tmp', agentDir: '/tmp', mainSessionKey: 'agent:main:main', modelDisplay: 'model-alpha', modelRef: modelA, overrideModelRef: null, inheritedModel: true, channelTypes: [] };
  const snapshot = { success: true, agents: [agent], defaultAgentId: 'main', defaultModelRef: modelA, configuredChannelTypes: [], channelOwners: {}, channelAccountOwners: {} };
  const account = {
    id: accountId, vendorId: 'custom', label: 'Research Lab', authMode: 'api_key',
    enabled: true, model: 'model-alpha', baseUrl: 'https://example.com/v1', apiProtocol: 'openai-completions',
    metadata: { customModels: ['model-alpha', 'model-beta'] }, updatedAt: '2026-10-31',
    fallbackModels: ['legacy-alias', 'model-beta'], fallbackAccountIds: ['missing-account'],
  };
  const rename = { accountId, updates: { label: 'Renamed Lab' } };
  const fallbackEdit = { accountId, updates: {
    fallbackModels: ['legacy-alias', 'model-gamma'], fallbackAccountIds: ['missing-account', backupId],
  } };
  const key = (module: string, action: string, payload: unknown = null) => stableKey([module, action, payload]);
  try {
    await installIpcMocks(app, { gatewayStatus: { state: 'stopped', port: 18789 }, recordHostInvocations: true, hostApi: {
      [key('settings', 'getAll')]: { language: 'en', theme: 'light', setupComplete: true },
      [key('agents', 'list')]: snapshot,
      [key('channels', 'accounts')]: { success: true, channels: [] },
      [key('providers', 'accounts')]: [account, { ...account, id: backupId, label: 'Backup Service', model: 'model-backup', fallbackModels: [], fallbackAccountIds: [] }],
      [key('providers', 'vendors')]: [{ id: 'custom', name: 'Custom' }],
      [key('providers', 'accountKeyInfo')]: [{ accountId, hasKey: true }, { accountId: backupId, hasKey: true }],
      // A stale credential preference must not transfer fallback ownership.
      [key('providers', 'getDefaultAccount')]: { accountId: backupId },
      [key('providers', 'list')]: [],
      ...Object.fromEntries([rename, fallbackEdit].flatMap(payload => [payload, { ...payload, apiKey: undefined }].map(input => [
        key('providers', 'updateAccount', input), { success: true, account: { ...account, ...payload.updates } },
      ]))),
    } });
    const page = await getStableWindow(app);
    await page.reload();
    await navigateToSection(page, 'agents');
    await expect(page.getByTestId('global-fallback-open')).toHaveCount(0);
    await page.getByTestId('agent-manage-main').click();
    const detail = page.getByTestId('agent-detail-dialog');
    await expect(detail.getByTestId('agent-model-picker-button')).toContainText('model-alpha');
    await expect(detail.getByTestId('agent-fallbacks')).toHaveCount(0);
    await expect(detail.getByText('Fallback models', { exact: true })).toHaveCount(0);
    await detail.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(detail).toHaveCount(0);

    await navigateToSection(page, 'models');
    await page.getByTestId(`provider-edit-${backupId}`).click();
    const backupDialog = page.getByTestId(`provider-edit-dialog-${backupId}`);
    await backupDialog.locator('summary').filter({ hasText: 'Advanced configuration' }).click();
    await expect(backupDialog.getByText(/Fallback models are available only/)).toBeVisible();
    await expect(backupDialog.getByLabel('Fallback Model IDs', { exact: true })).toHaveCount(0);
    await backupDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(backupDialog).toHaveCount(0);
    const edit = page.getByTestId(`provider-edit-${accountId}`);
    const dialog = page.getByTestId(`provider-edit-dialog-${accountId}`);
    const save = dialog.getByTestId(`provider-edit-save-${accountId}`);
    const fallbacks = dialog.getByLabel('Fallback Model IDs', { exact: true });
    await edit.click();
    await dialog.locator('summary').filter({ hasText: 'Advanced configuration' }).click();
    await expect(fallbacks).toHaveValue('legacy-alias\nmodel-beta');
    await expect(dialog.getByRole('checkbox', { name: /Backup Service/ })).not.toBeChecked();
    await expect(save).toBeDisabled();
    await fallbacks.fill('discarded-model');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect((await getRecordedHostInvocations(app)).filter(call => call.module === 'providers' && call.action === 'updateAccount')).toEqual([]);

    await edit.click();
    await expect(save).toBeDisabled();
    await dialog.getByLabel('Display Name', { exact: true }).fill('Renamed Lab');
    await save.click();
    await expect(dialog).toHaveCount(0);

    await edit.click();
    await dialog.locator('summary').filter({ hasText: 'Advanced configuration' }).click();
    await expect(fallbacks).toHaveValue('legacy-alias\nmodel-beta');
    await fallbacks.fill('legacy-alias\n model-gamma \nmodel-gamma');
    await dialog.getByRole('checkbox', { name: /Backup Service/ }).check();
    await expect(fallbacks).toHaveCSS('font-size', '14px');
    await page.screenshot({ path: testInfo.outputPath('provider-fallbacks-light.png') });
    await save.click();
    await expect(dialog).toHaveCount(0);

    const calls = await getRecordedHostInvocations(app);
    expect(calls.filter(call => call.module === 'agents' && call.action !== 'list')).toEqual([]);
    expect(calls.filter(call => call.module === 'providers' && call.action === 'updateAccount').map(call => call.payload)).toMatchObject([rename, fallbackEdit]);

    // The same controls stay usable without horizontal overflow in a narrow dark window.
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.setMinimumSize(600, 640);
      window.setSize(680, 760);
    });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await edit.click();
    await dialog.locator('summary').filter({ hasText: 'Advanced configuration' }).click();
    await expect(fallbacks).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /Backup Service/ })).toBeVisible();
    await dialog.getByRole('checkbox', { name: /Backup Service/ }).scrollIntoViewIfNeeded();
    const dimensions = await dialog.evaluate(element => ({ width: element.clientWidth, content: element.scrollWidth }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.width + 1);
    await page.screenshot({ path: testInfo.outputPath('provider-fallbacks-narrow-dark.png') });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  } finally {
    await closeElectronApp(app);
  }
});
