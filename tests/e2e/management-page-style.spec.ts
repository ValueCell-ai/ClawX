import { navigateToSection } from './fixtures/navigation';
import { completeSetup, expect, installIpcMocks, test } from './fixtures/electron';

test('management actions stay reachable in narrow windows and meet contrast requirements', async ({ page, electronApp }) => {
  await installIpcMocks(electronApp, { gatewayStatus: { state: 'running', gatewayReady: true, port: 18789 } });
  await page.reload();
  await completeSetup(page);
  await page.getByTestId('sidebar-nav-settings').click();
  await navigateToSection(page, 'advanced');
  await page.getByTestId('settings-dev-mode-switch').click();
  await expect(page.getByTestId('settings-dev-mode-switch')).toHaveAttribute('data-state', 'checked');
  for (const viewport of [{ width: 1440, height: 900 }, { width: 900, height: 650 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), viewport.width === 900);
    for (const name of ['skills', 'models', 'agents', 'channels', 'cron', 'settings', 'computer-use']) {
      await navigateToSection(page, name);
      const surface = page.getByTestId(`${name}-page`);
      const heading = surface.locator('h1');
      await expect(heading).toBeVisible();
      if (name === 'models') {
        const primary = page.getByTestId('providers-add-button');
        const contrast = async () => primary.evaluate((element) => {
          const style = getComputedStyle(element);
          const luminance = (color: string) => {
            const channels = color.match(/\d+(?:\.\d+)?/g)!.slice(0, 3).map(value => {
              const channel = Number(value) / 255;
              return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
          };
          const a = luminance(style.color);
          const b = luminance(style.backgroundColor);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
        expect(await contrast()).toBeGreaterThanOrEqual(4.5);
        await primary.hover();
        expect(await contrast()).toBeGreaterThanOrEqual(4.5);
      }
      const header = surface.locator('header').filter({ has: page.locator('h1') });
      const actions = header.getByTestId('management-header-actions');
      if (['skills', 'agents', 'channels', 'cron'].includes(name)) {
        await expect(actions).toBeVisible();
        for (const button of await actions.getByRole('button').all()) {
          await expect(button).toBeInViewport({ ratio: 1 });
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  }
  await page.setViewportSize({ width: 640, height: 650 });
  await navigateToSection(page, 'agents');
  const addAssistant = page.getByTestId('agents-add-button');
  await expect(addAssistant).toBeInViewport({ ratio: 1 });
  await addAssistant.click();
  await expect(page.getByTestId('add-agent-dialog')).toBeVisible();
});
