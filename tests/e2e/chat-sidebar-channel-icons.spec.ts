import type { Locator } from '@playwright/test';
import { closeElectronApp, expect, getStableWindow, installIpcMocks, test } from './fixtures/electron';

const workspace = '/workspace';
const cases = [
  { key: 'agent:main:openclaw-weixin:direct:fixture', label: 'WeChat plugin', channel: 'openclaw-weixin' },
  { key: 'agent:main:wechat:direct:fixture', label: 'WeChat canonical', channel: 'wechat' },
  { key: 'agent:research:feishu:direct:fixture', label: 'Research notes', channel: 'feishu' },
  { key: 'agent:main:third-party:direct:fixture', label: 'Third party', channel: 'sample-channel' },
  { key: 'agent:main:task-webchat', label: 'Desktop chat', channel: 'webchat' },
  { key: 'agent:main:task-no-channel', label: 'No channel' },
  { key: 'agent:main:cron:briefing', label: 'Automation: Morning briefing' },
] as const;

test('shows channel icons with unclipped names and preserves session selection', async ({ launchElectronApp }, testInfo) => {
  const app = await launchElectronApp({ skipSetup: true });
  try {
    const sessions = cases.map((item, index) => ({
      key: item.key,
      displayName: item.label,
      derivedTitle: item.label,
      workspacePath: workspace,
      updatedAt: Date.now() - index * 1_000,
      status: 'done',
      ...('channel' in item ? { lastChannel: item.channel } : {}),
    }));
    const list = { success: true, result: { sessions } };
    await installIpcMocks(app, {
      gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 42, connectedAt: 1 },
      gatewayRpc: {
        '["sessions.subscribe",{}]': { success: true, result: {} },
        '["sessions.list",{"includeDerivedTitles":true,"includeLastMessage":true}]': list,
        '["sessions.list",{}]': list,
      },
      hostApi: {
        '["settings","getAll",null]': { language: 'en', setupComplete: true, chatWorkspacePath: workspace },
        '["agents","list",null]': { success: true, agents: [
          { id: 'main', name: 'Main', workspace },
          { id: 'research', name: 'Research', workspace },
        ], defaultAgentId: 'main' },
        [JSON.stringify(['sessions', 'summaries', { sessionKeys: sessions.map((s) => s.key) }])]: {
          success: true,
          summaries: sessions.map((s) => ({ sessionKey: s.key, firstUserText: s.displayName, workspacePath: workspace })),
        },
      },
    });

    const page = await getStableWindow(app);
    // Another Electron window can take focus during the tooltip delay.
    // Re-enter the target when this happens instead of waiting on a lost hover.
    const showTooltip = async (trigger: Locator, tooltip: Locator) => {
      await trigger.scrollIntoViewIfNeeded();
      await expect(async () => {
        await page.mouse.move(600, 100);
        await trigger.hover();
        await expect(tooltip).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 8_000 });
    };
    await page.reload();
    const weixin = page.getByTestId(`sidebar-session-channel-${cases[0].key}`);
    const wechat = page.getByTestId(`sidebar-session-channel-${cases[1].key}`);
    const feishu = page.getByTestId(`sidebar-session-channel-${cases[2].key}`);
    const unknown = page.getByTestId(`sidebar-session-channel-${cases[3].key}`);
    await expect(weixin).toBeVisible();
    await expect(wechat).toBeVisible();
    await expect(feishu).toBeVisible();
    await expect(unknown).toBeVisible();

    await expect(weixin).toHaveAttribute('aria-label', 'From openclaw-weixin');
    await expect(wechat).toHaveAttribute('aria-label', 'From WeChat');
    await expect(feishu).toHaveAttribute('aria-label', 'From Feishu / Lark');
    await expect(weixin).toHaveCSS('height', '20px');
    expect(await weixin.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    await expect(page.getByTestId(`sidebar-session-${cases[0].key}`)).not.toContainText('openclaw-weixin');
    await expect(page.getByTestId(`sidebar-session-${cases[0].key}`)).toHaveAccessibleName(/openclaw-weixin/);
    const agentLabel = page.getByTestId(`sidebar-session-agent-${cases[2].key}`);
    await expect(agentLabel).toHaveText('Research');
    const channelBounds = await feishu.boundingBox();
    const agentBounds = await agentLabel.boundingBox();
    expect(channelBounds!.x).toBeLessThan(agentBounds!.x);
    expect(Math.abs(channelBounds!.y - agentBounds!.y)).toBeLessThanOrEqual(1);
    await expect(agentLabel).toHaveCSS('height', '20px');
    expect(await agentLabel.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    const agentTooltip = page.getByTestId(`sidebar-session-agent-tooltip-${cases[2].key}`);
    await showTooltip(agentLabel, agentTooltip);
    await expect(agentTooltip).toContainText('Assigned to assistant Research');
    expect(await agentTooltip.evaluate((el) => !el.closest('[data-testid="sidebar"]'))).toBe(true);
    await page.mouse.move(600, 100, { steps: 5 });
    await expect(agentTooltip).toBeHidden();
    const weixinLogo = weixin.locator('img');
    await expect(weixinLogo).toBeVisible();
    await expect(weixinLogo).toHaveCSS('width', '14px');
    expect(await weixinLogo.getAttribute('src')).toBe(await wechat.locator('img').getAttribute('src'));
    await expect(feishu.locator('img')).toBeVisible();
    const fallbackIcon = unknown.locator('svg.lucide-message-square-share');
    await expect(fallbackIcon).toBeVisible();
    await expect(fallbackIcon).toHaveCSS('width', '14px');

    const weixinTooltip = page.getByTestId(`sidebar-session-channel-tooltip-${cases[0].key}`);
    await showTooltip(weixin, weixinTooltip);
    await expect(weixinTooltip).toContainText('From openclaw-weixin');
    expect(await weixinTooltip.evaluate((el) => !el.closest('[data-testid="sidebar"]'))).toBe(true);
    const tipBounds = await weixinTooltip.boundingBox();
    expect(tipBounds!.x).toBeGreaterThanOrEqual(0);
    expect(tipBounds!.x + tipBounds!.width).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
    await page.mouse.move(600, 100, { steps: 5 });
    await expect(weixinTooltip).toBeHidden();

    await page.setViewportSize({ width: 640, height: 700 });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await expect(weixinLogo).toHaveCSS('filter', 'none');
    await expect(feishu.locator('img')).toHaveCSS('filter', 'none');
    const unknownTooltip = page.getByTestId(`sidebar-session-channel-tooltip-${cases[3].key}`);
    await showTooltip(unknown, unknownTooltip);
    await expect(unknownTooltip).toContainText('From sample-channel');
    const narrowBounds = await unknownTooltip.boundingBox();
    expect(narrowBounds!.x).toBeGreaterThanOrEqual(0);
    expect(narrowBounds!.x + narrowBounds!.width).toBeLessThanOrEqual(640);
    await page.mouse.move(600, 100, { steps: 5 });
    await expect(unknownTooltip).toBeHidden();

    await expect(page.getByTestId(`sidebar-session-channel-${cases[4].key}`)).toHaveCount(0);
    const loadMore = page.locator('[data-testid^="workspace-session-load-more-"]');
    await expect(loadMore).toHaveCSS('height', '32px');
    await expect(loadMore.locator('svg')).toBeVisible();
    expect(await loadMore.evaluate(button => button.clientWidth === button.parentElement?.clientWidth)).toBe(true);
    await page.getByTestId('sidebar').screenshot({ path: testInfo.outputPath('sidebar-brands-narrow-dark.png'), animations: 'disabled' });
    await loadMore.click();
    await expect(loadMore).toHaveCount(0);
    await expect(page.getByTestId(`sidebar-session-${cases[5].key}`)).toBeVisible();
    await expect(page.getByTestId(`sidebar-session-channel-${cases[5].key}`)).toHaveCount(0);
    const scheduled = page.getByTestId(`sidebar-session-${cases[6].key}`);
    await expect(scheduled).toHaveText('Morning briefing');
    const clock = scheduled.getByRole('img', { name: 'Cron Tasks' });
    await expect(clock).toHaveCSS('width', '14px');
    await showTooltip(clock, page.getByRole('tooltip', { name: 'Cron Tasks' }));
    await weixin.click();
    await expect(page.getByTestId(`sidebar-session-${cases[0].key}`)).toHaveAttribute('aria-current', 'page');
  } finally {
    await closeElectronApp(app);
  }
});
