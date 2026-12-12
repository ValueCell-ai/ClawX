import { navigateToSection } from './fixtures/navigation';
import { completeSetup, expect, test } from './fixtures/electron';

const responses = {
  channels: { success: true, channels: [] },
  agents: { success: true, agents: [] },
  validation: { success: true, valid: true, warnings: [] },
};

test.describe('Plugin-backed channel save', () => {
  test('submits QQBot credentials through the typed Channels host API', async ({ electronApp, page }, testInfo) => {
    await electronApp.evaluate(({ ipcMain }, fixtures) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).__clawxPluginChannelSavePayload = null;
      const originalHostInvoke = (ipcMain as unknown as {
        _invokeHandlers?: Map<string, (event: unknown, request: unknown) => Promise<unknown>>;
      })._invokeHandlers?.get('host:invoke');
      const respond = (id: unknown, data: unknown) => ({
        id: typeof id === 'string' ? id : undefined,
        ok: true,
        data,
      });

      ipcMain.removeHandler('host:invoke');
      ipcMain.handle('host:invoke', async (event, request: {
        id?: string;
        module?: string;
        action?: string;
        payload?: unknown;
      }) => {
        if (request?.module === 'channels' && request.action === 'accounts') {
          return respond(request.id, fixtures.channels);
        }
        if (request?.module === 'agents' && request.action === 'list') {
          return respond(request.id, fixtures.agents);
        }
        if (request?.module === 'channels' && request.action === 'validateCredentials') {
          return respond(request.id, fixtures.validation);
        }
        if (request?.module === 'channels' && request.action === 'saveConfig') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (globalThis as any).__clawxPluginChannelSavePayload = request.payload;
          return respond(request.id, { success: true, activationPending: true });
        }
        return originalHostInvoke?.(event, request) ?? respond(request?.id, {});
      });
    }, responses);

    await completeSetup(page);
    await navigateToSection(page, 'channels');

    const channelsPage = page.getByTestId('channels-page');
    await expect(channelsPage).toBeVisible();
    const catalog = channelsPage.getByRole('region', { name: 'No apps connected yet. Choose one to get started.' });
    const cards = catalog.getByRole('button');
    await expect(cards).toHaveCount(8);
    await expect(cards.first()).toHaveAccessibleName('WeChat');
    const logos = cards.locator('img');
    await expect(logos).toHaveCount(8);
    await expect.poll(() => logos.evaluateAll(images => images.every(image =>
      image instanceof HTMLImageElement && image.naturalWidth > 0 && image.width === 32 && getComputedStyle(image).filter === 'none'
    ))).toBe(true);
    // The catalog and the setup picker order their apps differently.
    const brandSources = await cards.evaluateAll(buttons => Object.fromEntries(
      buttons.map(button => [button.textContent!.trim(), button.querySelector('img')!.src]),
    ));
    await catalog.getByRole('button', { name: 'QQ Bot', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'QQ Bot', exact: true })).toBeVisible();
    for (const [name, src] of Object.entries(brandSources)) {
      await expect(dialog.getByRole('button', { name, exact: true }).locator('img')).toHaveJSProperty('src', src);
    }
    await expect(dialog.getByTestId('channel-setup-detail').locator('img')).toHaveJSProperty('src', brandSources['QQ Bot']);
    await dialog.screenshot({ path: testInfo.outputPath('channel-setup-brands.png'), animations: 'disabled' });

    await page.locator('#appId').fill('qq-app-id');
    await page.locator('#clientSecret').fill('qq-client-secret');
    await page.getByRole('button', { name: /Save & Connect|dialog\.saveAndConnect/i }).click();

    await expect.poll(async () => electronApp.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (globalThis as any).__clawxPluginChannelSavePayload;
    })).toEqual({
      channelType: 'qqbot',
      config: {
        appId: 'qq-app-id',
        clientSecret: 'qq-client-secret',
      },
    });
    await expect(page.getByRole('dialog')).not.toBeVisible();
  });
});
