import { navigateToSection } from './fixtures/navigation';
import { closeElectronApp, expect, getStableWindow, test } from './fixtures/electron';

test.describe('native theme changes', () => {
  test('follow-system mode reacts to live OS scheme changes', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const page = await getStableWindow(app);
      await expect(page.getByTestId('main-layout')).toBeVisible();

      await page.getByTestId('sidebar-nav-settings').click();
      await expect(page.getByTestId('settings-page')).toBeVisible();

      const rootThemeClass = () => page.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light');

      // Follow-system must track the OS scheme live, not freeze at the
      // scheme that was current when the setting was chosen.
      await page.getByRole('button', { name: 'System', exact: true }).click();
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect.poll(rootThemeClass).toBe('dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect.poll(rootThemeClass).toBe('light');

      // Explicit selections ignore the OS scheme.
      await navigateToSection(page, 'general');
      await page.getByRole('button', { name: 'Dark', exact: true }).click();
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect.poll(rootThemeClass).toBe('dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect.poll(rootThemeClass).toBe('dark');

      // Switching back to follow-system picks the OS scheme up again.
      await page.getByRole('button', { name: 'System', exact: true }).click();
      await expect.poll(rootThemeClass).toBe('light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect.poll(rootThemeClass).toBe('dark');
    } finally {
      await closeElectronApp(app);
    }
  });
});
