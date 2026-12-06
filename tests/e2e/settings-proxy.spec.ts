import { navigateToSection } from './fixtures/navigation';
import type { Locator, Page } from '@playwright/test';
import { completeSetup, expect, test } from './fixtures/electron';

async function ensureSwitchState(toggle: Locator, checked: boolean): Promise<void> {
  const currentState = await toggle.getAttribute('data-state');
  const isChecked = currentState === 'checked';
  if (isChecked !== checked) {
    await toggle.click();
  }
}

async function readProxyEnabled(page: Page): Promise<boolean> {
  return await page.evaluate(async () => {
    const settings = await window.electron.ipcRenderer.invoke('settings:getAll');
    return Boolean(settings?.proxyEnabled);
  });
}

test.describe('ClawX developer proxy settings', () => {
  test('keeps proxy save available when disabling proxy in developer mode', async ({ page }) => {
    await completeSetup(page);

    await navigateToSection(page, 'advanced');
    await expect(page.getByTestId('settings-page')).toBeVisible();

    const devModeToggle = page.getByTestId('settings-dev-mode-switch');
    await expect(devModeToggle).toBeVisible();
    await ensureSwitchState(devModeToggle, true);

    const proxySection = page.getByTestId('settings-proxy-section');
    const proxyToggle = page.getByTestId('settings-proxy-toggle');
    const proxySaveButton = page.getByTestId('settings-proxy-save-button');

    await expect(proxySection).toBeVisible();
    await expect(proxyToggle).toBeVisible();
    // The save action exists only while the draft is dirty; a clean form shows none.
    await expect(proxySaveButton).toHaveCount(0);

    await ensureSwitchState(proxyToggle, true);
    // Every scope is on screen at once: no fold to discover, overrides inherit via placeholder.
    for (const id of ['proxy-server', 'proxy-http-server', 'proxy-https-server', 'proxy-all-server', 'proxy-bypass']) {
      await expect(page.locator(`#${id}`)).toBeVisible();
    }
    await expect(page.locator('#proxy-server')).toHaveCSS('height', '36px');
    await expect(page.locator('label[for="proxy-server"]')).toHaveCSS('font-size', '14px');
    // Every field explanation lives in a "?" tooltip; focusing the trigger opens it too.
    await page.getByTestId('proxy-hint-proxy-server').focus();
    const formatTip = page.getByTestId('proxy-hint-proxy-server-tip');
    await expect(formatTip).toBeVisible();
    await expect(formatTip).toContainText('Empty rows inherit the default; a bare host:port is treated as HTTP.');
    await page.getByTestId('proxy-hint-proxy-bypass').focus();
    await expect(page.getByTestId('proxy-hint-proxy-bypass-tip')).toContainText('Semicolon, comma, or newline separated hosts that should connect directly.');
    await page.locator('#proxy-server').fill('http://127.0.0.1:7890');
    await expect(page.locator('#proxy-http-server')).toHaveAttribute('placeholder', 'http://127.0.0.1:7890');
    await page.locator('#proxy-http-server').fill('http://127.0.0.1:7892');
    await expect(proxySaveButton).toBeVisible();
    await expect(proxySaveButton).toBeEnabled();
    await proxySaveButton.click();
    await expect.poll(async () => await readProxyEnabled(page)).toBe(true);
    await expect(page.locator('#proxy-http-server')).toHaveValue('http://127.0.0.1:7892');
    await expect(proxySaveButton).toHaveCount(0);

    await ensureSwitchState(proxyToggle, false);
    await expect(proxySaveButton).toBeVisible();
    await expect(proxySaveButton).toBeEnabled();
    await proxySaveButton.click();
    await expect.poll(async () => await readProxyEnabled(page)).toBe(false);
    await expect(proxySaveButton).toHaveCount(0);
  });
});
