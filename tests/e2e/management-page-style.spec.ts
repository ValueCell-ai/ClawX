import { navigateToSection } from './fixtures/navigation';
import { completeSetup, expect, test } from './fixtures/electron';

test('management pages share compact headings, gutters and contained scrolling', async ({ page }, testInfo) => {
  await completeSetup(page);
  await page.getByTestId('sidebar-nav-settings').click();
  await navigateToSection(page, 'advanced');
  await page.getByTestId('settings-dev-mode-switch').click();
  await expect(page.getByTestId('settings-dev-mode-switch')).toHaveAttribute('data-state', 'checked');
  for (const viewport of [{ width: 1440, height: 900 }, { width: 900, height: 650 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), viewport.width === 900);
    const illustrationSources = new Set<string>();
    const illustrationAreas: number[] = [];
    for (const name of ['skills', 'models', 'agents', 'channels', 'cron', 'settings', 'computer-use']) {
      await navigateToSection(page, name);
      const surface = page.getByTestId(`${name}-page`);
      const heading = surface.locator('h1');
      await expect(heading).toBeVisible();
      await expect(heading).toHaveCSS('font-size', '24px');
      await expect(heading).toHaveCSS('font-weight', '500');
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
      const copy = header.getByTestId('management-header-copy');
      const illustration = copy.getByTestId('management-header-illustration');
      await expect(illustration).toBeVisible();
      await expect(illustration).toHaveAttribute('alt', '');
      await expect(illustration).toHaveCSS('pointer-events', 'none');
      await expect(illustration).toHaveCSS('object-fit', 'contain');
      await expect.poll(() => illustration.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
      const artwork = await illustration.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let left = canvas.width, top = canvas.height, right = -1, bottom = -1;
        // Ignore the faint halo when measuring the drawing's visible footprint.
        for (let y = 0; y < canvas.height; y++) {
          for (let x = 0; x < canvas.width; x++) {
            const offset = (y * canvas.width + x) * 4;
            if (pixels[offset + 3] < 128 || (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / 3 >= 240) continue;
            left = Math.min(left, x); top = Math.min(top, y);
            right = Math.max(right, x); bottom = Math.max(bottom, y);
          }
        }
        return { width: canvas.width, height: canvas.height, left, top, right, bottom };
      });
      expect(artwork.width).toBe(artwork.height);
      const subjectWidth = artwork.right - artwork.left + 1;
      const subjectHeight = artwork.bottom - artwork.top + 1;
      expect(subjectWidth / artwork.width).toBeGreaterThan(0.6);
      expect(subjectHeight / artwork.height).toBeGreaterThan(0.6);
      expect(artwork.left / artwork.width).toBeGreaterThan(0.05);
      expect(artwork.top / artwork.height).toBeGreaterThan(0.05);
      expect((artwork.width - artwork.right - 1) / artwork.width).toBeGreaterThan(0.05);
      expect((artwork.height - artwork.bottom - 1) / artwork.height).toBeGreaterThan(0.05);
      expect(Math.abs((artwork.left + artwork.right + 1) / 2 - artwork.width / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs((artwork.top + artwork.bottom + 1) / 2 - artwork.height / 2)).toBeLessThanOrEqual(2);
      illustrationAreas.push(subjectWidth * subjectHeight / (artwork.width * artwork.height));
      const source = await illustration.evaluate((image: HTMLImageElement) => image.currentSrc);
      expect(illustrationSources.has(source)).toBe(false);
      illustrationSources.add(source);

      const headerBox = await header.boundingBox();
      const copyBox = await copy.boundingBox();
      const illustrationBox = await illustration.boundingBox();
      const headerRight = headerBox!.x + headerBox!.width;
      const copyRight = copyBox!.x + copyBox!.width;
      const copyBottom = copyBox!.y + copyBox!.height;
      const headingBox = await heading.boundingBox();
      const compact = headerBox!.width <= 480;
      expect(illustrationBox!.width).toBe(compact ? 36 : 48);
      expect(illustrationBox!.height).toBe(illustrationBox!.width);
      expect(illustrationBox!.x).toBeCloseTo(headerBox!.x, 0);
      expect(illustrationBox!.y + illustrationBox!.height / 2).toBeCloseTo(copyBox!.y + copyBox!.height / 2, 0);
      expect(headingBox!.x - illustrationBox!.x - illustrationBox!.width).toBeCloseTo(compact ? 12 : 16, 0);

      const actions = header.getByTestId('management-header-actions');
      if (['skills', 'agents', 'channels', 'cron'].includes(name)) {
        await expect(actions).toBeVisible();
        const actionsBox = await actions.boundingBox();
        expect(actionsBox!.x + actionsBox!.width).toBeCloseTo(headerRight, 0);
        expect(actionsBox!.y + actionsBox!.height).toBeCloseTo(copyBottom, 0);
        expect(copyRight).toBeLessThanOrEqual(actionsBox!.x);
        for (const button of await actions.getByRole('button').all()) {
          await expect(button).toBeInViewport();
        }
        if (name === 'skills' || name === 'agents' || name === 'cron') {
          const primary = name === 'skills'
            ? actions.getByRole('button', { name: /open skills folder/i })
            : actions.getByTestId(name === 'agents' ? 'agents-add-button' : 'cron-new-task-button');
          await expect(primary).toBeVisible();
          const primaryBox = await primary.boundingBox();
          expect(primaryBox!.x + primaryBox!.width).toBeCloseTo(headerRight, 0);
          expect(primaryBox!.y + primaryBox!.height).toBeCloseTo(copyBottom, 0);
        }
      }
      if (name === 'skills' || name === 'settings') {
        const toolbar = name === 'skills' ? header.getByTestId('skills-toolbar') : header.getByRole('tablist');
        const toolbarBox = await toolbar.boundingBox();
        expect(toolbarBox!.x).toBeCloseTo(headerBox!.x, 0);
        expect(toolbarBox!.y - copyBottom).toBeCloseTo(24, 0);
        if (name === 'skills') {
          const actionsBox = await actions.boundingBox();
          expect(toolbarBox!.y).toBeGreaterThanOrEqual(actionsBox!.y + actionsBox!.height);
        }
      }
      if (name === 'models') {
        const tabsBox = await surface.getByTestId('models-management-tabs').getByRole('tablist').boundingBox();
        expect(tabsBox!.y - headerBox!.y - headerBox!.height).toBeCloseTo(24, 0);
      }
      const body = surface.locator(':scope > div').first();
      await expect(body).toHaveCSS('padding-bottom', '32px');
      await expect(body).toHaveCSS('padding-top', '32px');
      const mainBox = await page.getByTestId('main-content').boundingBox();
      const surfaceBox = await surface.boundingBox();
      expect(Math.abs(surfaceBox!.y + surfaceBox!.height - mainBox!.y - mainBox!.height)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`${name}-${viewport.width}.png`), animations: 'disabled' });
    }
    expect(Math.max(...illustrationAreas) / Math.min(...illustrationAreas)).toBeLessThan(1.1);
  }
  await page.getByTestId('sidebar-new-chat').click();
  await expect(page.getByTestId('chat-composer-input')).toBeVisible();
  await expect(page.getByTestId('management-header-illustration')).toHaveCount(0);

  await page.setViewportSize({ width: 740, height: 650 });
  await navigateToSection(page, 'agents');
  await expect(page.getByTestId('management-header-illustration')).toBeVisible();
  await expect(page.getByTestId('management-header-illustration')).toHaveCSS('width', '36px');
  const addAssistant = page.getByTestId('agents-add-button');
  await expect(addAssistant).toBeInViewport();
  const buttonBox = await addAssistant.boundingBox();
  const headerBox = await page.getByTestId('agents-page').locator('header').boundingBox();
  expect(buttonBox!.y + buttonBox!.height).toBeCloseTo(headerBox!.y + headerBox!.height, 0);
  expect(buttonBox!.x + buttonBox!.width).toBeCloseTo(headerBox!.x + headerBox!.width, 0);

  await page.setViewportSize({ width: 640, height: 650 });
  await expect(page.getByTestId('management-header-illustration')).toBeHidden();
  await expect(addAssistant).toBeInViewport();
  const narrowButtonBox = await addAssistant.boundingBox();
  const narrowHeaderBox = await page.getByTestId('agents-page').locator('header').boundingBox();
  expect(narrowButtonBox!.y + narrowButtonBox!.height).toBeCloseTo(narrowHeaderBox!.y + narrowHeaderBox!.height, 0);
  expect(narrowButtonBox!.x + narrowButtonBox!.width).toBeCloseTo(narrowHeaderBox!.x + narrowHeaderBox!.width, 0);
});
