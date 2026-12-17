import { expect, test } from './fixtures/electron';

test('Russian language persists after skipping setup', async ({ page }) => {
  await expect(page.getByTestId('setup-page')).toBeVisible();
  const russian = page.getByRole('button', { name: 'Русский', exact: true });
  await expect(russian).toBeVisible();
  await russian.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Добро пожаловать в ClawX');

  await page.getByTestId('setup-skip-button').click();
  await expect(page.getByTestId('main-layout')).toBeVisible();
  const settings = page.getByTestId('sidebar-nav-settings');
  await expect(settings).toContainText('Настройки');
  await settings.click();
  await expect(page.getByTestId('settings-page')).toBeVisible();
});
