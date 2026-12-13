import { selectValue } from './fixtures/radix-select';
import { expectMenuSelection } from './fixtures/menu-selection';
import { completeSetup, expect, installIpcMocks, test } from './fixtures/electron';

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

const BASE_HOST_API = {
  [stableStringify(['/api/gateway/status', 'GET'])]: {
    ok: true,
    data: { status: 200, ok: true, json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true } },
  },
  [stableStringify(['/api/cron/jobs', 'GET'])]: {
    ok: true,
    data: { status: 200, ok: true, json: [] },
  },
  [stableStringify(['/api/channels/accounts', 'GET'])]: {
    ok: true,
    data: { status: 200, ok: true, json: { success: true, channels: [] } },
  },
  [stableStringify(['/api/agents', 'GET'])]: {
    ok: true,
    data: {
      status: 200,
      ok: true,
      json: {
        agents: [{
          id: 'main',
          name: 'Main Agent',
          isDefault: true,
          modelDisplay: 'Default Model',
          modelRef: 'openai/gpt-5.5',
          overrideModelRef: null,
          inheritedModel: true,
          workspace: '/tmp/clawx-main-agent',
          agentDir: '/tmp/clawx-main-agent/agent',
          mainSessionKey: 'main/default',
          channelTypes: [],
        }],
        defaultAgentId: 'main',
        defaultModelRef: 'openai/gpt-5.5',
        configuredChannelTypes: [],
        channelOwners: {},
        channelAccountOwners: {},
      },
    },
  },
};

test.describe('cron schedule builder', () => {
  test('keeps the editor and settings reachable in one scroll area on narrow windows', async ({ electronApp, page }, testInfo) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      hostApi: BASE_HOST_API,
    });
    await completeSetup(page);
    await page.getByTestId('sidebar-nav-cron').click();
    await page.getByTestId('cron-new-task-button').click();
    const dialog = page.getByTestId('cron-task-dialog');
    const message = dialog.getByTestId('cron-message-input');
    const submit = dialog.getByRole('button', { name: 'Create Task' });
    await dialog.getByRole('textbox', { name: 'Task Name' }).fill('Weekly report');
    await page.setViewportSize({ width: 750, height: 469 });
    await expect(message).toBeInViewport();
    await message.click();
    await page.keyboard.type('Summarize the week');
    await expect(submit).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('cron-stacked.png'), animations: 'disabled' });
    const messaging = dialog.getByRole('button', { name: 'Messaging app' });
    await messaging.click();
    await expect(messaging).toHaveAttribute('aria-pressed', 'true');
    await expect(submit).toBeInViewport();
    await expect(dialog.getByTestId('cron-configuration-panel')).toHaveCSS('overflow-y', 'visible');
    await page.setViewportSize({ width: 640, height: 760 });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await message.click();
    await expect(message).toHaveText('Summarize the week');
    await expect(dialog.getByTestId('cron-skill-button')).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('cron-stacked-dark.png'), animations: 'disabled' });
  });

  test('replaces preset templates with recurring/once tabs', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      gatewayRpc: {},
      hostApi: BASE_HOST_API,
    });

    await completeSetup(page);

    await page.getByTestId('sidebar-nav-cron').click();
    await expect(page.getByText('No scheduled tasks', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create Your First Task' })).toBeVisible();
    const opener = page.getByTestId('cron-new-task-button');
    await opener.click();
    const dialog = page.getByTestId('cron-task-dialog');
    const footer = dialog.locator('footer');
    const submit = footer.getByRole('button', { name: 'Create Task' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Task Name' })).toBeFocused();
    await expect(submit).toBeInViewport();
    // Name and message are required: an empty form cannot be submitted.
    await expect(submit).toBeDisabled();

    // The old preset template grid is gone.
    await expect(page.getByRole('button', { name: 'Every 5 minutes' })).toHaveCount(0);

    // Recurring is the default tab and exposes the frequency dropdown.
    const recurrenceSelect = page.getByTestId('cron-recurrence-select');
    await expect(recurrenceSelect).toBeVisible();
    await expect(recurrenceSelect).toHaveAccessibleName('Frequency');

    // Weekly recurrence reveals the weekday selector.
    await selectValue(recurrenceSelect, 'weekly');
    await expect(page.getByTestId('cron-weekday-select')).toBeVisible();

    // Custom recurrence reveals the cron expression field.
    await selectValue(recurrenceSelect, 'custom');
    await expect(page.getByTestId('cron-custom-input')).toBeVisible();
    await expect(page.getByTestId('cron-custom-input')).toHaveAccessibleName('Cron expression');

    // Switching to the Once tab reveals date + time inputs.
    await page.getByTestId('cron-schedule-tab-once').click();
    await expect(page.locator('#cron-once-date')).toBeVisible();
    await expect(page.locator('#cron-once-time')).toBeVisible();
    await expect(page.locator('#cron-preview')).toContainText('Next');
    const initialDate = await page.locator('#cron-once-date').inputValue();
    await page.locator('#cron-once-date').fill('2000-01-01');
    await expect(page.locator('#cron-preview')).toHaveText('Choose a future time');
    await page.locator('#cron-once-date').fill(initialDate);
    await expect(page.getByTestId('cron-recurrence-select')).toHaveCount(0);

    // The custom 24h time picker exposes hours 0-23 and no AM/PM controls.
    await page.locator('#cron-once-time').click();
    const timePicker = page.getByTestId('cron-once-time-menu');
    const selectedTimeCells = timePicker.locator('[aria-current="true"]');
    await expect(selectedTimeCells).toHaveCount(2);
    await expect(selectedTimeCells.nth(0)).toHaveCSS('height', '28px');
    await expect(selectedTimeCells.nth(1)).toHaveCSS('height', '28px');
    const selectedBackground = await expectMenuSelection(selectedTimeCells.nth(0));
    expect(await expectMenuSelection(selectedTimeCells.nth(1))).toBe(selectedBackground);
    await page.getByRole('button', { name: '23', exact: true }).first().click();
    await expect(page.locator('#cron-once-time')).toHaveText(/^23:/);
    await expectMenuSelection(timePicker.getByRole('button', { name: '23', exact: true }).first());
    await expect(timePicker.locator('button[data-selected="false"] [data-slot="menu-selection-indicator"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '23', exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'AM' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'PM' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(timePicker).toHaveCount(0);
    await expect(dialog).toBeVisible();

    const messaging = dialog.getByRole('button', { name: 'Messaging app' });
    await messaging.click();
    await expect(messaging).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByText('Connect an app in Messaging remote first.')).toBeVisible();
    await expect(submit).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});
