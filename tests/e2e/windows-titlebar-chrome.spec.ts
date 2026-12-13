import { expect, test } from './fixtures/electron';

test.describe('Windows frameless chrome', () => {
  test.skip(process.platform !== 'win32', 'Windows custom title bar only');

  test('exposes a draggable native title bar after setup', async ({ page }) => {
    await expect(page.getByTestId('setup-page')).toBeVisible();
    await page.getByTestId('setup-skip-button').click();

    await expect(page.getByTestId('main-layout')).toBeVisible();
    await expect(page.getByTestId('main-layout')).toHaveAttribute('data-platform', 'win32');

    const titleBar = page.getByTestId('windows-titlebar');
    await expect(titleBar).toBeVisible();
    await expect(titleBar).toHaveCSS('-webkit-app-region', 'drag');
  });
});
