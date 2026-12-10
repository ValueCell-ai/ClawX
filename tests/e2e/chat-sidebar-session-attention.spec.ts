import { composerCaretOffset } from './fixtures/composer-editor';
import type { ElectronApplication, Page } from '@playwright/test';
import { closeElectronApp, expect, getStableWindow, installIpcMocks, test } from './fixtures/electron';

const CONTROL_SESSION_KEY = 'agent:main:main';
const TARGET_SESSION_KEY = 'agent:main:attention-target';
const SUBAGENT_SESSION_KEY = 'agent:main:subagent:child-1';
const WORKSPACE = '/workspace';
const LIST_TS = 1_753_000_000_000;
const GATEWAY_CONNECTED_AT = 1_752_999_000_000;
const SESSIONS_LIST_PAYLOAD = { includeDerivedTitles: true, includeLastMessage: true };

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

function acpLoadResponse(sessionKey: string) {
  return {
    [stableStringify(['chat', 'loadAcpSession', {
      sessionKey,
      workspaceRoot: WORKSPACE,
      cwd: WORKSPACE,
    }])]: { success: true, generation: 1 },
    [stableStringify(['chat', 'loadAcpSession', {
      sessionKey,
      workspaceRoot: WORKSPACE,
      cwd: WORKSPACE,
      createIfMissing: true,
    }])]: { success: true, generation: 1 },
  };
}

async function installSessionAttentionMocks(app: ElectronApplication): Promise<void> {
  const sessions = [
    {
      key: CONTROL_SESSION_KEY,
      displayName: 'Control conversation',
      derivedTitle: 'Control conversation',
      workspacePath: WORKSPACE,
      updatedAt: LIST_TS - 1_000,
      status: 'done',
      hasActiveRun: false,
    },
    {
      key: TARGET_SESSION_KEY,
      displayName: 'Attention target',
      derivedTitle: 'Attention target',
      workspacePath: WORKSPACE,
      updatedAt: LIST_TS - 2_000,
      status: 'done',
      hasActiveRun: false,
    },
    {
      key: SUBAGENT_SESSION_KEY,
      displayName: '[Subagent Context] You are running as a subagent (depth 1/1).',
      derivedTitle: '[Subagent Context] You are running as a subagent (depth 1/1).',
      workspacePath: WORKSPACE,
      updatedAt: LIST_TS - 3_000,
      status: 'done',
      hasActiveRun: false,
    },
  ];
  const sessionsList = { success: true, result: { ts: LIST_TS, sessions } };
  const gatewayStatus = {
    state: 'running',
    gatewayReady: true,
    port: 18789,
    pid: 4242,
    connectedAt: GATEWAY_CONNECTED_AT,
  };
  const sessionKeys = sessions.map((session) => session.key);

  await installIpcMocks(app, {
    gatewayStatus,
    gatewayRpc: {
      [stableStringify(['sessions.subscribe', {}])]: { success: true, result: {} },
      [stableStringify(['sessions.list', SESSIONS_LIST_PAYLOAD])]: sessionsList,
      [stableStringify(['sessions.list', {}])]: sessionsList,
    },
    hostApi: {
      [stableStringify(['settings', 'getAll', null])]: {
        language: 'en',
        setupComplete: true,
        chatWorkspacePath: WORKSPACE,
        recentWorkspacePaths: [WORKSPACE],
      },
      [stableStringify(['agents', 'list', null])]: {
        success: true,
        agents: [{
          id: 'main',
          name: 'Main',
          workspace: WORKSPACE,
          mainSessionKey: CONTROL_SESSION_KEY,
        }],
        defaultAgentId: 'main',
      },
      [stableStringify(['sessions', 'summaries', { sessionKeys }])]: {
        success: true,
        summaries: sessions.map((session) => ({
          sessionKey: session.key,
          firstUserText: session.displayName,
          lastTimestamp: session.updatedAt,
          workspacePath: WORKSPACE,
        })),
      },
      [stableStringify(['files', 'resolveWorkspaceContext', {
        workspaceRoot: WORKSPACE,
        executionCwd: WORKSPACE,
      }])]: { ok: true, workspaceRoot: WORKSPACE, executionCwd: WORKSPACE },
      ...acpLoadResponse(CONTROL_SESSION_KEY),
      ...acpLoadResponse(TARGET_SESSION_KEY),
      ...acpLoadResponse(SUBAGENT_SESSION_KEY),
    },
  });
}

async function reloadStableWindow(app: ElectronApplication): Promise<Page> {
  const page = await getStableWindow(app);
  try {
    await page.reload();
  } catch (error) {
    if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
  }
  await expect(page.getByTestId('main-layout')).toBeVisible({ timeout: 30_000 });
  return page;
}

async function emitSessionSnapshot(
  app: ElectronApplication,
  input: { sessionKey: string; ts: number; status: 'running' | 'done'; hasActiveRun: boolean },
): Promise<void> {
  await app.evaluate(async ({ app: _app }, payload) => {
    const { BrowserWindow } = process.mainModule!.require('electron') as typeof import('electron');
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('gateway:notification', {
        method: 'sessions.changed',
        params: {
          sessionKey: payload.sessionKey,
          ts: payload.ts,
          session: {
            key: payload.sessionKey,
            updatedAt: payload.ts,
            status: payload.status,
            hasActiveRun: payload.hasActiveRun,
          },
        },
      });
    }
  }, input);
}

test.describe('ClawX sidebar session attention', () => {
  test('recovers a stale busy notification through the shared low-frequency catalog query', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    try {
      await installSessionAttentionMocks(app);
      await app.evaluate(({ ipcMain }, payload) => {
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, request: { id: string; module: string; action: string; payload?: { method?: string } }) => unknown> })._invokeHandlers;
        const original = handlers.get('host:invoke')!;
        const state = { recoveryLists: 0, recover: false };
        (globalThis as unknown as { __sessionStatusRecovery: typeof state }).__sessionStatusRecovery = state;
        ipcMain.removeHandler('host:invoke');
        ipcMain.handle('host:invoke', (event, request) => {
          if (request.module === 'gateway' && request.action === 'rpc' && request.payload?.method === 'sessions.list' && state.recover) {
            state.recoveryLists += 1;
            return { id: request.id, ok: true, data: {
              ts: payload.ts + 10_000,
              sessions: [{ key: payload.key, displayName: 'Attention target', workspacePath: payload.workspace,
                updatedAt: payload.ts + 2_000, status: 'done', hasActiveRun: false }],
            } };
          }
          return original(event, request);
        });
      }, { key: TARGET_SESSION_KEY, ts: LIST_TS, workspace: WORKSPACE });
      const page = await reloadStableWindow(app);
      const targetRow = page.getByTestId(`sidebar-session-${TARGET_SESSION_KEY}`);
      const busy = page.getByTestId(`sidebar-session-busy-${TARGET_SESSION_KEY}`);
      const unread = page.getByTestId(`sidebar-session-unread-${TARGET_SESSION_KEY}`);
      await expect(targetRow).toBeVisible();
      // Completion while another page is open must still recover as unread.
      await page.getByTestId('sidebar-nav-settings').click();
      await emitSessionSnapshot(app, { sessionKey: TARGET_SESSION_KEY, ts: LIST_TS + 1_000, status: 'running', hasActiveRun: true });
      await expect(busy).toBeVisible();
      await emitSessionSnapshot(app, { sessionKey: TARGET_SESSION_KEY, ts: LIST_TS + 2_000, status: 'running', hasActiveRun: true });
      await app.evaluate(() => {
        (globalThis as unknown as { __sessionStatusRecovery: { recover: boolean } }).__sessionStatusRecovery.recover = true;
      });
      // No terminal event is sent: only the production polling path can settle it.
      await expect(busy).toHaveCount(0, { timeout: 20_000 });
      await expect(unread).toBeVisible();
      const queryCount = () => app.evaluate(() => (
        globalThis as unknown as { __sessionStatusRecovery: { recoveryLists: number } }
      ).__sessionStatusRecovery.recoveryLists);
      expect(await queryCount()).toBe(1);
      // This wait intentionally crosses the real interval to prove idle stops polling.
      await page.waitForTimeout(10_500);
      expect(await queryCount()).toBe(1);
      await targetRow.click();
      await expect(unread).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('hides native subagent rows without removing their exact-key attention state', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installSessionAttentionMocks(app);
      const page = await reloadStableWindow(app);
      await expect(page.getByTestId(`sidebar-session-${SUBAGENT_SESSION_KEY}`)).toHaveCount(0);
      await expect(page.getByTestId(`sidebar-session-subagent-${SUBAGENT_SESSION_KEY}`)).toHaveCount(0);
      await expect(page.getByTestId(`sidebar-session-${CONTROL_SESSION_KEY}`))
        .not.toContainText('Subagent');

      await emitSessionSnapshot(app, {
        sessionKey: SUBAGENT_SESSION_KEY,
        ts: LIST_TS + 1_000,
        status: 'running',
        hasActiveRun: true,
      });
      await expect.poll(async () => page.evaluate((sessionKey) => {
        const persisted = JSON.parse(localStorage.getItem('clawx.session-attention') ?? '{}') as {
          state?: { bySessionKey?: Record<string, { observedBusy: boolean; unread: boolean }> };
        };
        return persisted.state?.bySessionKey?.[sessionKey];
      }, SUBAGENT_SESSION_KEY)).toEqual({ observedBusy: true, unread: false });
      await emitSessionSnapshot(app, {
        sessionKey: SUBAGENT_SESSION_KEY,
        ts: LIST_TS + 2_000,
        status: 'done',
        hasActiveRun: false,
      });

      await expect.poll(async () => page.evaluate((sessionKey) => {
        const persisted = JSON.parse(localStorage.getItem('clawx.session-attention') ?? '{}') as {
          state?: { bySessionKey?: Record<string, { observedBusy: boolean; unread: boolean }> };
        };
        return persisted.state?.bySessionKey?.[sessionKey];
      }, SUBAGENT_SESSION_KEY)).toEqual({ observedBusy: false, unread: true });
    } finally {
      await closeElectronApp(app);
    }
  });

  test('projects Gateway busy and unread state through Chat mount, key changes, and unmount', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installSessionAttentionMocks(app);
      const page = await reloadStableWindow(app);
      const controlRow = page.getByTestId(`sidebar-session-${CONTROL_SESSION_KEY}`);
      const targetRow = page.getByTestId(`sidebar-session-${TARGET_SESSION_KEY}`);
      const targetTime = page.getByTestId(`sidebar-session-time-${TARGET_SESSION_KEY}`);
      const targetBusy = page.getByTestId(`sidebar-session-busy-${TARGET_SESSION_KEY}`);
      const targetUnread = page.getByTestId(`sidebar-session-unread-${TARGET_SESSION_KEY}`);

      await expect(page.getByTestId('chat-page')).toBeVisible();
      await controlRow.click();
      await expect(controlRow).toHaveAttribute('aria-current', 'page');
      await expect(targetRow).not.toHaveAttribute('aria-current', 'page');
      await expect(targetTime).toBeVisible();

      await targetRow.click();
      await expect(targetRow).toHaveAttribute('aria-current', 'page');

      await page.getByTestId('sidebar-nav-settings').click();
      await expect(page.getByTestId('settings-page')).toBeVisible();
      await expect(page.getByTestId('chat-page')).toHaveCount(0);

      await emitSessionSnapshot(app, {
        sessionKey: TARGET_SESSION_KEY,
        ts: LIST_TS + 1_000,
        status: 'running',
        hasActiveRun: true,
      });
      await expect(targetBusy).toBeVisible();
      await expect(targetBusy).toHaveAccessibleName('AI is replying');
      await expect(targetTime).toHaveCount(0);

      await emitSessionSnapshot(app, {
        sessionKey: TARGET_SESSION_KEY,
        ts: LIST_TS + 2_000,
        status: 'done',
        hasActiveRun: false,
      });
      await expect(targetUnread).toBeVisible();
      await expect(targetUnread).toHaveAccessibleName('Unread reply');
      await expect(targetBusy).toHaveCount(0);

      await targetRow.click();
      await expect(page.getByTestId('chat-page')).toBeVisible();
      await expect(page).toHaveURL(/#\/$/);
      await expect(targetRow).toHaveAttribute('aria-current', 'page');
      await expect(targetUnread).toHaveCount(0);
      await page.getByTestId('chat-page').hover();
      await expect(targetTime).toBeVisible();

      await controlRow.click();
      await expect(controlRow).toHaveAttribute('aria-current', 'page');
      await expect(targetRow).not.toHaveAttribute('aria-current', 'page');

      await emitSessionSnapshot(app, {
        sessionKey: TARGET_SESSION_KEY,
        ts: LIST_TS + 3_000,
        status: 'running',
        hasActiveRun: true,
      });
      await expect(targetBusy).toBeVisible();
      await expect(targetBusy).toHaveAccessibleName('AI is replying');

      await emitSessionSnapshot(app, {
        sessionKey: TARGET_SESSION_KEY,
        ts: LIST_TS + 4_000,
        status: 'done',
        hasActiveRun: false,
      });
      await expect(targetBusy).toHaveCount(0);
      await expect(targetUnread).toBeVisible();
      await expect(targetUnread).toHaveAccessibleName('Unread reply');

      await targetRow.click();
      await expect(targetRow).toHaveAttribute('aria-current', 'page');
      await expect(targetUnread).toHaveCount(0);
      await page.getByTestId('chat-page').hover();
      await expect(targetTime).toBeVisible();

      await emitSessionSnapshot(app, {
        sessionKey: TARGET_SESSION_KEY,
        ts: LIST_TS + 5_000,
        status: 'running',
        hasActiveRun: true,
      });
      await expect(targetBusy).toBeVisible();
      await expect(targetBusy).toHaveAccessibleName('AI is replying');

      await emitSessionSnapshot(app, {
        sessionKey: TARGET_SESSION_KEY,
        ts: LIST_TS + 6_000,
        status: 'done',
        hasActiveRun: false,
      });
      await expect(targetBusy).toHaveCount(0);
      await expect(targetUnread).toHaveCount(0);
      await expect(targetTime).toBeVisible();
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps unsent composer text and caret position independent for each conversation', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installSessionAttentionMocks(app);
      const page = await reloadStableWindow(app);
      const composer = page.getByTestId('chat-composer-input');
      const controlRow = page.getByTestId(`sidebar-session-${CONTROL_SESSION_KEY}`);
      const targetRow = page.getByTestId(`sidebar-session-${TARGET_SESSION_KEY}`);

      await controlRow.click();
      await expect(controlRow).toHaveAttribute('aria-current', 'page');
      await expect(composer).toBeEnabled({ timeout: 30_000 });
      const controlDraft = 'Unsent control draft';
      const controlCaretPosition = controlDraft.length - 1;
      await composer.fill(controlDraft);
      await composer.press('ArrowLeft');
      await expect.poll(() => composerCaretOffset(composer))
        .toBe(controlCaretPosition);

      await targetRow.click();
      await expect(targetRow).toHaveAttribute('aria-current', 'page');
      await expect(composer).toHaveText('');
      await composer.fill('Unsent target draft');

      await controlRow.click();
      await expect(composer).toHaveText(controlDraft);
      await expect(composer).toBeFocused();
      await expect.poll(() => composerCaretOffset(composer))
        .toBe(controlCaretPosition);

      await targetRow.click();
      await expect(composer).toHaveText('Unsent target draft');
    } finally {
      await closeElectronApp(app);
    }
  });
});
