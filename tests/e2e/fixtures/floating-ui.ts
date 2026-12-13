import type { Locator } from '@playwright/test';
import { expect } from './electron';

export async function settleFloatingSurface(surface: Locator) {
  await expect.poll(() => surface.evaluate(element => element.getAnimations().every(animation => animation.playState === 'finished'))).toBe(true);
}

export async function showTooltip(trigger: Locator, tooltip: Locator) {
  await trigger.scrollIntoViewIfNeeded();
  // Another Electron window can take focus during the tooltip delay.
  // Re-enter the target when this happens instead of waiting on a lost hover.
  await expect(async () => {
    await trigger.page().mouse.move(1, 1);
    await trigger.hover();
    await expect(tooltip).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 8_000 });
}
