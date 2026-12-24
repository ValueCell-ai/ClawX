import { navigateToSection } from './fixtures/navigation';
import type { Locator } from '@playwright/test';
import { closeElectronApp, completeSetup, expect, getRecordedHostInvocations, getStableWindow, installIpcMocks, test } from './fixtures/electron';

const MAIN_SESSION_KEY = 'agent:main:main';
const DEFAULT_WORKSPACE_SEGMENT = '~%2F.openclaw%2Fworkspace';
const SESSIONS_LIST_PAYLOAD = {
  includeDerivedTitles: true,
  includeLastMessage: true,
};

function defaultWorkspaceSessionGroupTestId(): string {
  return `workspace-session-group-${DEFAULT_WORKSPACE_SEGMENT}`;
}

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

async function expectSubtleDialogAnimation(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  await expect(locator).toHaveAttribute('data-state', 'open');

  const animation = await locator.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      name: style.animationName,
      duration: style.animationDuration,
    };
  });

  expect(animation.name).toContain('clawx-dialog-content-in');
  expect(animation.duration).toContain('0.1s');

  const firstFrameOffset = await locator.evaluate(async (element) => {
    const animation = element.getAnimations()[0];
    if (!animation) {
      return null;
    }

    animation.pause();
    animation.currentTime = 0;
    await new Promise(requestAnimationFrame);

    const rect = element.getBoundingClientRect();
    const offset = {
      x: rect.left + rect.width / 2 - window.innerWidth / 2,
      y: rect.top + rect.height / 2 - window.innerHeight / 2,
    };

    animation.finish();
    return offset;
  });

  expect(firstFrameOffset).not.toBeNull();
  expect(Math.abs(firstFrameOffset!.x)).toBeLessThan(8);
  expect(Math.abs(firstFrameOffset!.y)).toBeLessThan(12);
}

test.describe('dialog transitions', () => {
  test('uses the shared subtle transition for core modal dialogs', async ({ electronApp, page }) => {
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
          data: {
            status: 200,
            ok: true,
            json: [],
          },
        },
        [stableStringify(['/api/channels/accounts', 'GET'])]: {
          ok: true,
          data: {
            status: 200,
            ok: true,
            json: { success: true, channels: [] },
          },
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
      },
    });

    await completeSetup(page);

    await navigateToSection(page, 'models');
    await page.getByTestId('providers-add-button').click();
    const providerDialog = page.getByTestId('add-provider-dialog');
    await expectSubtleDialogAnimation(providerDialog);

    await page.getByTestId('add-provider-close-button').click();
    await expect(providerDialog).toHaveCount(0);

    await navigateToSection(page, 'agents');
    await page.getByTestId('agents-add-button').click();
    const agentDialog = page.getByTestId('add-agent-dialog');
    await expectSubtleDialogAnimation(agentDialog);
    await page.keyboard.press('Escape');
    await expect(agentDialog).toHaveCount(0);

    await page.getByTestId('sidebar-nav-cron').click();
    await page.getByTestId('cron-new-task-button').click();
    await expectSubtleDialogAnimation(page.getByTestId('cron-task-dialog'));
  });

  test('allows cancelling a session deletion and retrying it after a failure', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const nowMs = Date.now();

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true, connectedAt: nowMs },
        gatewayRpc: {
          [stableStringify(['sessions.list', SESSIONS_LIST_PAYLOAD])]: {
            sessions: [{
              key: MAIN_SESSION_KEY,
              displayName: 'Preserved session',
              updatedAt: nowMs,
            }],
          },
        },
        hostApi: {
          [stableStringify(['/api/gateway/status', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true, connectedAt: nowMs },
            },
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { success: true, agents: [{ id: 'main', name: 'Main' }] },
            },
          },
        },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      const sessionRow = page.getByTestId(defaultWorkspaceSessionGroupTestId()).getByText('Preserved session');
      await expect(sessionRow).toBeVisible();
      await sessionRow.hover();
      await page.getByTestId(`sidebar-session-menu-${MAIN_SESSION_KEY}`).click();
      await page.getByTestId(`sidebar-session-delete-${MAIN_SESSION_KEY}`).click();

      const confirmDialog = page.getByRole('dialog');
      await expect(confirmDialog).toContainText('Preserved session');

      await page.getByTestId('confirm-dialog-cancel-button').click();
      await expect(confirmDialog).toHaveCount(0);

      await expect(sessionRow).toBeVisible();
      await sessionRow.hover();
      await page.getByTestId(`sidebar-session-menu-${MAIN_SESSION_KEY}`).click();
      await page.getByTestId(`sidebar-session-delete-${MAIN_SESSION_KEY}`).click();

      await expect(confirmDialog).toContainText('Preserved session');

      await installIpcMocks(app, {
        recordHostInvocations: true,
        hostApi: {
          [stableStringify(['sessions', 'delete', { id: MAIN_SESSION_KEY }])]: {
            success: false,
            error: 'Session is locked',
          },
        },
      });
      const confirm = page.getByTestId('confirm-dialog-confirm-button');
      await confirm.click();
      await expect.poll(() => getRecordedHostInvocations(app)).toContainEqual(
        expect.objectContaining({ module: 'sessions', action: 'delete', payload: { id: MAIN_SESSION_KEY } }),
      );
      await expect(confirm).toBeEnabled();
      await expect(confirmDialog).toContainText('Preserved session');
      await expect(sessionRow).toBeVisible();

      await installIpcMocks(app, {
        hostApi: {
          [stableStringify(['sessions', 'delete', { id: MAIN_SESSION_KEY }])]: { success: true },
        },
      });
      await confirm.click();
      await expect(confirmDialog).toHaveCount(0);
      await expect(sessionRow).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });
});
