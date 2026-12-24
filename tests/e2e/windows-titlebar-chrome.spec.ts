import { expect, test } from './fixtures/electron';
import { SIDEBAR_COLLAPSED_WIDTH } from '../../shared/sidebar-layout';

test.describe('Windows frameless chrome', () => {
  test.skip(process.platform !== 'win32', 'Windows custom title bar only');

  test('keeps the sidebar alongside the draggable title bar after setup', async ({ page }) => {
    await expect(page.getByTestId('setup-page')).toBeVisible();
    const titleBar = page.getByTestId('windows-titlebar');
    await expect(titleBar).toBeVisible();
    await page.getByTestId('setup-skip-button').click();

    await expect(page.getByTestId('main-layout')).toBeVisible();
    await expect(page.getByTestId('main-layout')).toHaveAttribute('data-platform', 'win32');

    await expect(titleBar).toBeVisible();
    await expect(titleBar).toHaveCSS('-webkit-app-region', 'drag');
    const header = page.getByTestId('sidebar-brand-header');
    const toggle = page.getByTestId('sidebar-collapse-toggle');
    await expect(header).toHaveCSS('-webkit-app-region', 'drag');
    await expect(toggle).toHaveCSS('-webkit-app-region', 'no-drag');
    await expect(page.getByTestId('sidebar-resize-handle')).toHaveCSS('-webkit-app-region', 'no-drag');

    const checkLayout = async () => {
      const [brand, bar, content] = await Promise.all([
        header.boundingBox(), titleBar.boundingBox(), page.getByTestId('main-content').boundingBox(),
      ]);
      expect(brand!.y).toBe(bar!.y);
      expect(brand!.x + brand!.width).toBeCloseTo(bar!.x);
      expect(content!.x).toBe(bar!.x);
      expect(content!.y).toBeCloseTo(bar!.y + bar!.height);
    };
    await checkLayout();
    await page.setViewportSize({ width: 760, height: 720 });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('sidebar-collapsed-logo')).toBeVisible();
    await expect.poll(async () => (await header.boundingBox())?.width).toBe(SIDEBAR_COLLAPSED_WIDTH);
    await checkLayout();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
});
