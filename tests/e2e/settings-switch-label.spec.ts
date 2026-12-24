import type { JSHandle, Page } from '@playwright/test';
import { completeSetup, expect, installIpcMocks, test } from './fixtures/electron';
import { navigateToSection } from './fixtures/navigation';

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(',')}}`;
}

type AriaChangeCounter = { count: number };

/** Count every aria-checked mutation of a switch, so a toggle that ends where it started still fails. */
function observeAriaCheckedChanges(page: Page, selector: string): Promise<JSHandle<AriaChangeCounter>> {
  return page.evaluateHandle((target) => {
    const element = document.querySelector(target);
    if (!element) throw new Error(`Missing switch: ${target}`);
    const counter: AriaChangeCounter = { count: 0 };
    new MutationObserver((records) => { counter.count += records.length; })
      .observe(element, { attributes: true, attributeFilter: ['aria-checked'] });
    return counter;
  }, selector);
}

async function settleRender(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

test('switch titles never toggle their switch; only the switch itself does', async ({ electronApp, page }) => {
  // If a regression lets the title toggle "Launch ClawX at login", keep that write away
  // from the host's real login items.
  await installIpcMocks(electronApp, {
    hostApi: {
      [stableStringify(['settings', 'set', { key: 'launchAtStartup', value: true }])]: { success: true },
      [stableStringify(['settings', 'set', { key: 'launchAtStartup', value: false }])]: { success: true },
    },
  });
  await completeSetup(page);
  await navigateToSection(page, 'general');

  // The title stays a real <label for>, so the switch keeps its accessible name.
  const toggle = page.getByRole('switch', { name: 'Launch ClawX at login' });
  const title = page.locator('label[for="settings-launch-at-startup"]');
  await expect(title).toHaveText('Launch ClawX at login');
  const initialState = await toggle.getAttribute('aria-checked');
  const launchChanges = await observeAriaCheckedChanges(page, '#settings-launch-at-startup');

  // Clicking and double-clicking the title must not toggle, not even transiently.
  await title.click();
  await title.dblclick();
  await settleRender(page);
  expect(await launchChanges.evaluate((counter) => counter.count)).toBe(0);
  await expect(toggle).toHaveAttribute('aria-checked', initialState!);

  // Drag-selecting the title to copy it must not toggle either, and the text stays selectable.
  const box = await title.boundingBox();
  if (!box) throw new Error('Launch-at-login title is not visible');
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await settleRender(page);
  expect(await launchChanges.evaluate((counter) => counter.count)).toBe(0);
  expect(await page.evaluate(() => String(window.getSelection()))).toContain('ClawX');

  // The switch itself still toggles normally.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', initialState === 'true' ? 'false' : 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', initialState!);
  expect(await launchChanges.evaluate((counter) => counter.count)).toBe(2);

  // Other rows built on the same SettingsRow behave the same way.
  await navigateToSection(page, 'about');
  const autoCheckTitle = page.locator('label[for="settings-auto-check-update"]');
  const autoCheck = page.getByRole('switch', { name: 'Check for updates at launch' });
  await expect(autoCheck).toBeVisible();
  const autoCheckInitialState = await autoCheck.getAttribute('aria-checked');
  const autoCheckChanges = await observeAriaCheckedChanges(page, '#settings-auto-check-update');
  await autoCheckTitle.click();
  await autoCheckTitle.dblclick();
  await settleRender(page);
  expect(await autoCheckChanges.evaluate((counter) => counter.count)).toBe(0);
  await expect(autoCheck).toHaveAttribute('aria-checked', autoCheckInitialState!);
  await autoCheck.click();
  await expect(autoCheck).not.toHaveAttribute('aria-checked', autoCheckInitialState!);
  expect(await autoCheckChanges.evaluate((counter) => counter.count)).toBe(1);
});
