import type { Locator } from '@playwright/test';
import { expect } from './electron';

export async function expectMenuSelection(option: Locator): Promise<void> {
  await expect(option).toHaveAttribute('aria-current', 'true');
  await expect(option).toBeVisible();
}
