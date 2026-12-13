import type { ElectronApplication } from '@playwright/test';

import { completeSetup, expect, installIpcMocks, test } from './fixtures/electron';
import { expectQuietFieldFocus } from './fixtures/field-focus';

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

const createSkill = {
  name: 'create-skill',
  description: 'Create and refine reusable skills.',
  source: 'workspace',
  sourceLabel: 'Workspace',
  manifestPath: '/tmp/clawx-main-agent/skill/create-skill/SKILL.md',
  baseDir: '/tmp/clawx-main-agent/skill/create-skill',
};

async function installCronSkillMocks(electronApp: ElectronApplication, skills: unknown[] = [createSkill]) {
  await installIpcMocks(electronApp, {
    gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
    gatewayRpc: {},
    hostApi: {
      [stableStringify(['/api/gateway/status', 'GET'])]: {
        ok: true,
        data: {
          status: 200,
          ok: true,
          json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        },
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
      [stableStringify(['/api/skills/quick-access', 'POST'])]: {
        ok: true,
        data: {
          status: 200,
          ok: true,
          json: {
            success: true,
            skills,
          },
        },
      },
    },
  });
}

test.describe('cron skill picker', () => {
  test('inserts a skill token into the scheduled task message without preview', async ({ electronApp, page }) => {
    await installCronSkillMocks(electronApp);
    await completeSetup(page);

    await page.getByTestId('sidebar-nav-cron').click();
    await page.getByTestId('cron-new-task-button').click();
    await expect(page.getByTestId('cron-task-dialog')).toBeVisible();

    const padding = await page.getByTestId('cron-configuration-panel').evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
    });
    expect(new Set(padding).size).toBe(1);

    const message = page.locator('#message');
    await page.getByTestId('cron-skill-button').click();
    await page.getByTestId('cron-message-input-slash-create-skill').click();
    await expect(page.getByTestId('cron-skill-token')).toHaveText('/create-skill');
    await message.fill('');

    // The inline slash menu anchors to the message field (like the chat composer),
    // not to the caret — it spans the field's width instead of the old 384px dropdown.
    await message.pressSequentially('/');
    const slashMenu = page.getByTestId('cron-message-input-slash-menu');
    await expect(slashMenu).toBeVisible();
    await expect(slashMenu.getByTestId('cron-message-input-slash-command-status')).toHaveCount(0);
    const slashWidth = await slashMenu.evaluate((el) => el.getBoundingClientRect().width);
    expect(slashWidth).toBeGreaterThanOrEqual(400);
    await page.keyboard.press('Escape');
    await expect(slashMenu).toHaveCount(0);

    const name = page.locator('#name');
    await name.focus();
    await expectQuietFieldFocus(name);
    await message.click();
    await message.fill('Draft a new helper');
    await expectQuietFieldFocus(message.locator('..').locator('..'));

    // The skill button opens the same menu without modifying the draft.
    await page.getByTestId('cron-skill-button').click();
    await expect(slashMenu).toBeVisible();
    // It anchors to the editor box and matches its width (once the entrance
    // zoom animation has settled).
    const widthGap = async () => Math.abs(
      await slashMenu.evaluate((el) => el.getBoundingClientRect().width)
      - await message.evaluate((el) => el.parentElement!.parentElement!.getBoundingClientRect().width),
    );
    await expect.poll(widthGap).toBeLessThanOrEqual(2);
    const skillOption = page.getByTestId('cron-message-input-slash-create-skill');
    await expect(skillOption).toBeVisible();
    await expect(skillOption).toContainText('Create and refine reusable skills.');
    // Same inline composer menu as chat: options carry no source badge.
    await expect(page.getByTestId('cron-message-input-slash-create-skill-source')).toHaveCount(0);
    await skillOption.click();

    await expect(message).toHaveText(/\/create-skill {2}/);

    const token = page.getByTestId('cron-skill-token');
    await expect(token).toHaveText('/create-skill');
    // The cron dialog renders skill tokens as non-interactive spans (no preview).
    await expect(token).toHaveJSProperty('tagName', 'SPAN');
  });

  test('scrolls the skill menu with the wheel inside the modal dialog', async ({ electronApp, page }) => {
    // Enough skills to overflow the menu's viewport in any window height.
    const skills = Array.from({ length: 30 }, (_, index) => ({
      ...createSkill,
      name: `skill-${String(index).padStart(2, '0')}`,
      description: `Scheduled helper ${index} with a description long enough to keep the row height stable.`,
      manifestPath: `/tmp/clawx-main-agent/skill/skill-${index}/SKILL.md`,
      baseDir: `/tmp/clawx-main-agent/skill/skill-${index}`,
    }));
    await installCronSkillMocks(electronApp, skills);
    await completeSetup(page);

    await page.getByTestId('sidebar-nav-cron').click();
    await page.getByTestId('cron-new-task-button').click();
    await expect(page.getByTestId('cron-task-dialog')).toBeVisible();
    await page.getByTestId('cron-skill-button').click();

    const slashMenu = page.getByTestId('cron-message-input-slash-menu');
    await expect(slashMenu).toBeVisible();
    // The menu portals into the dialog: its scroll lock cancels wheel events
    // outside the dialog subtree, which made a body portal unscrollable.
    expect(await slashMenu.evaluate((el) => !!el.closest('[data-testid="cron-task-dialog"]'))).toBe(true);

    const list = slashMenu.getByRole('listbox');
    await expect(list.getByRole('option')).toHaveCount(skills.length);
    await list.hover();
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    await page.mouse.wheel(0, 240);
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
    const scrollBeforeHover = await list.evaluate(el => el.scrollTop);
    const box = await list.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height - 2);
    await page.waitForTimeout(200);
    expect(await list.evaluate(el => el.scrollTop)).toBe(scrollBeforeHover);
    await page.mouse.wheel(0, -120);
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeLessThan(150);
  });

  test('grows the message field with its content instead of scrolling at three rows', async ({
    electronApp,
    page,
  }) => {
    await installCronSkillMocks(electronApp);
    await completeSetup(page);

    await page.getByTestId('sidebar-nav-cron').click();
    await page.getByTestId('cron-new-task-button').click();
    await expect(page.getByTestId('cron-task-dialog')).toBeVisible();

    const message = page.locator('#message');
    const heightOf = () => message.evaluate((el) => el.clientHeight);

    await message.click();
    // The editor fills the left column's remaining height.
    const emptyHeight = await heightOf();
    expect(emptyHeight).toBeGreaterThanOrEqual(280);

    // Content no longer resizes the field; it scrolls inside instead.
    await message.fill(Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n'));
    await expect.poll(heightOf).toBe(emptyHeight);

    await message.fill(Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n'));
    expect(await message.evaluate((el) => el.scrollHeight)).toBeGreaterThan(await heightOf());
  });

  test('keeps long messages editable around atomic skill tokens', async ({ electronApp, page }) => {
    await installCronSkillMocks(electronApp);
    await completeSetup(page);
    await page.getByTestId('sidebar-nav-cron').click();
    await page.getByTestId('cron-new-task-button').click();
    const message = page.locator('#message');
    await message.fill(Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n'));
    await message.press('ControlOrMeta+End');
    await page.getByTestId('cron-skill-button').click();
    await expect(page.getByTestId('cron-message-input-slash-menu')).toBeVisible();
    await page.getByTestId('cron-message-input-slash-create-skill').click();
    await expect(page.getByTestId('cron-skill-token')).toBeVisible();
    await page.keyboard.type('after token');
    await expect(message).toContainText('/create-skill  after token');
    // The programmatic menu inserts at the caret: the typed message survives
    // (it used to replace the whole text node that held it).
    await expect(message).toContainText('line 39');
    expect(await message.evaluate(el => el.scrollHeight)).toBeGreaterThan(await message.evaluate(el => el.clientHeight));
    await expect(page.getByTestId('cron-message-highlight')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await page.keyboard.type('next line');
    await expect(message).toContainText('next line');
    await expect(page.getByTestId('cron-task-dialog')).toBeVisible();
  });
});
