import type { ElectronApplication } from '@playwright/test';
import {
  closeElectronApp,
  expect,
  getRecordedHostInvocations,
  getStableWindow,
  installIpcMocks,
  type RecordedHostInvocation,
  test,
} from './fixtures/electron';

const SESSION_KEY = 'agent:main:session-a';
const DEFAULT_SESSION_KEY = 'agent:main:main';
const SESSION_WORKSPACE = '/Users/e2e/workspace/ClawX';
const SESSION_WORKSPACE_LABEL = 'ClawX';
const GLOBAL_WORKSPACE = '/Users/e2e/workspace/GlobalProject';
const DEFAULT_WORKSPACE = '~/.openclaw/workspace';
const AUTO_TITLE_WITH_CWD = `[Working directory: ${DEFAULT_WORKSPACE}]\n\nWorkspace chat`;
const SESSIONS_LIST_PAYLOAD = {
  includeDerivedTitles: true,
  includeLastMessage: true,
};

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

function hostJson(json: unknown) {
  return {
    ok: true,
    data: {
      status: 200,
      ok: true,
      json,
    },
  };
}

function workspaceSessionGroupTestId(workspacePath: string): string {
  return `workspace-session-group-${encodeURIComponent(workspacePath)}`;
}

async function installWorkspaceTreeMock(app: ElectronApplication) {
  await app.evaluate(async ({ app: _app }, { workspacePath }) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    const globals = globalThis as unknown as {
      __workspaceListTreeRequests?: Array<{ path: string; includeHidden?: boolean }>;
    };
    globals.__workspaceListTreeRequests = [];

    ipcMain.removeHandler('file:listTree');
    ipcMain.handle('file:listTree', async (_event: unknown, inputPath: string, opts?: { includeHidden?: boolean }) => {
      globals.__workspaceListTreeRequests?.push({ path: inputPath, includeHidden: opts?.includeHidden });

      if (inputPath !== workspacePath || opts?.includeHidden !== true) {
        return { ok: false, error: 'unexpectedListTreeRequest' };
      }

      return {
        ok: true,
        root: {
          name: 'ClawX',
          relPath: '',
          absPath: workspacePath,
          isDir: true,
          children: [
            {
              name: 'README.md',
              relPath: 'README.md',
              absPath: `${workspacePath}/README.md`,
              isDir: false,
              size: 128,
              mtime: Date.now(),
            },
          ],
        },
        truncated: false,
      };
    });
  }, { workspacePath: SESSION_WORKSPACE });
}

async function getWorkspaceTreeRequests(app: ElectronApplication) {
  return await app.evaluate(async ({ app: _app }) => {
    return (globalThis as unknown as {
      __workspaceListTreeRequests?: Array<{ path: string; includeHidden?: boolean }>;
    }).__workspaceListTreeRequests ?? [];
  });
}

type WorkspaceMockOptions = {
  chatWorkspacePath?: string;
  recentWorkspacePaths?: string[];
  workspaceLabels?: Record<string, string>;
  unavailableWorkspacePath?: string;
  sessionId?: string;
  sessionLabel?: string;
  sessionDerivedTitle?: string | null;
  sessionSummaryFirstUserText?: string | null;
  sessionKey?: string;
  sessionRowWorkspacePath?: string;
  sessionSummaryWorkspacePath?: string | null;
};

async function installWorkspaceMocks(app: ElectronApplication, options: WorkspaceMockOptions = {}) {
  const nowMs = Date.now();
  const gatewayStatus = { state: 'running', gatewayReady: true, port: 18789, pid: 12345, connectedAt: nowMs };
  const recentWorkspacePaths = options.recentWorkspacePaths ?? [DEFAULT_WORKSPACE];
  const inheritedRecentWorkspacePaths = [
    SESSION_WORKSPACE,
    ...recentWorkspacePaths.filter((path) => path !== SESSION_WORKSPACE),
  ].slice(0, 10);
  const selectedGlobalRecentWorkspacePaths = [
    GLOBAL_WORKSPACE,
    ...inheritedRecentWorkspacePaths.filter((path) => path !== GLOBAL_WORKSPACE),
  ].slice(0, 10);
  const sessionKey = options.sessionKey ?? SESSION_KEY;
  const { sessionSummaryWorkspacePath: summaryWorkspacePath = SESSION_WORKSPACE } = options;
  const settingsSnapshot = {
    language: 'en',
    setupComplete: true,
    chatWorkspacePath: options.chatWorkspacePath ?? DEFAULT_WORKSPACE,
    recentWorkspacePaths,
    workspaceLabels: options.workspaceLabels ?? {},
  };
  const sessionRow = {
    key: sessionKey,
    displayName: options.sessionLabel ?? 'Gateway session display name',
    updatedAt: nowMs,
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    ...(options.sessionLabel ? { label: options.sessionLabel } : {}),
    ...(typeof options.sessionDerivedTitle === 'string' ? { derivedTitle: options.sessionDerivedTitle } : {}),
    ...(options.sessionRowWorkspacePath ? { workspacePath: options.sessionRowWorkspacePath } : {}),
  };
  const sessionSummaries = {
    summaries: [{
      sessionKey,
      firstUserText: options.sessionSummaryFirstUserText ?? null,
      lastTimestamp: nowMs,
      workspacePath: summaryWorkspacePath,
    }],
  };
  const acpLoadResult = { success: true, generation: 1 };
  const workspaceContextResult = (workspacePath: string) => (
    options.unavailableWorkspacePath === workspacePath
      ? { ok: false, error: 'notFound' }
      : { ok: true, workspaceRoot: workspacePath, executionCwd: workspacePath }
  );

  await installIpcMocks(app, {
    gatewayStatus,
    gatewayRpc: {
      [stableStringify(['sessions.list', SESSIONS_LIST_PAYLOAD])]: {
        success: true,
        result: {
          sessions: [sessionRow],
        },
      },
      [stableStringify(['sessions.list', {}])]: {
        success: true,
        result: {
          sessions: [sessionRow],
        },
      },
    },
    hostApi: {
      [stableStringify(['settings', 'getAll', null])]: settingsSnapshot,
      [stableStringify(['settings', 'setMany', {
        patch: { workspaceLabels: { [SESSION_WORKSPACE]: 'Renamed workspace' } },
      }])]: { success: true },
      [stableStringify(['settings', 'setMany', {
        patch: {
          chatWorkspacePath: SESSION_WORKSPACE,
          recentWorkspacePaths: inheritedRecentWorkspacePaths,
        },
      }])]: { success: true },
      [stableStringify(['settings', 'setMany', {
        patch: {
          chatWorkspacePath: GLOBAL_WORKSPACE,
          recentWorkspacePaths: selectedGlobalRecentWorkspacePaths,
        },
      }])]: { success: true },
      [stableStringify(['settings', 'setMany', {
        patch: {
          chatWorkspacePath: options.chatWorkspacePath ?? DEFAULT_WORKSPACE,
          recentWorkspacePaths: options.recentWorkspacePaths ?? [DEFAULT_WORKSPACE],
          workspaceLabels: {},
        },
      }])]: { success: true },
      [stableStringify(['/api/settings', 'GET'])]: hostJson(settingsSnapshot),
      [stableStringify(['/api/gateway/status', 'GET'])]: hostJson(gatewayStatus),
      [stableStringify(['/api/agents', 'GET'])]: hostJson({
        success: true,
        agents: [{
          id: 'main',
          name: 'Main Agent',
          workspace: DEFAULT_WORKSPACE,
          mainSessionKey: 'agent:main:main',
        }],
        defaultAgentId: 'main',
      }),
      [stableStringify(['sessions', 'summaries', { sessionKeys: [sessionKey] }])]: sessionSummaries,
      [stableStringify(['/api/sessions/summaries', 'POST'])]: hostJson(sessionSummaries),
      [stableStringify(['files', 'resolveWorkspaceContext', {
        workspaceRoot: DEFAULT_WORKSPACE,
        executionCwd: DEFAULT_WORKSPACE,
      }])]: workspaceContextResult(DEFAULT_WORKSPACE),
      [stableStringify(['files', 'resolveWorkspaceContext', {
        workspaceRoot: SESSION_WORKSPACE,
        executionCwd: SESSION_WORKSPACE,
      }])]: workspaceContextResult(SESSION_WORKSPACE),
      [stableStringify(['files', 'resolveWorkspaceContext', {
        workspaceRoot: GLOBAL_WORKSPACE,
        executionCwd: GLOBAL_WORKSPACE,
      }])]: workspaceContextResult(GLOBAL_WORKSPACE),
      [stableStringify(['chat', 'loadAcpSession', { sessionKey, workspaceRoot: DEFAULT_WORKSPACE, cwd: DEFAULT_WORKSPACE }])]: acpLoadResult,
      [stableStringify(['chat', 'loadAcpSession', { sessionKey, workspaceRoot: SESSION_WORKSPACE, cwd: SESSION_WORKSPACE }])]: acpLoadResult,
      [stableStringify(['sessions', 'delete', { id: sessionKey }])]: { success: true },
      [stableStringify(['sessions', 'rename', { id: sessionKey, title: 'Renamed conversation' }])]: { success: true },
    },
    recordHostInvocations: true,
  });

  await installWorkspaceTreeMock(app);
}

type WorkspaceCatalogFixture = {
  __e2eHostInvocations: RecordedHostInvocation[];
  __createdSession?: { key: string; updatedAt: number };
  __createdSessionListed: boolean;
};

async function installWorkspaceCreationMock(app: ElectronApplication) {
  await app.evaluate(({ ipcMain }, { mainKey, defaultWorkspace }) => {
    type Request = RecordedHostInvocation & { id: string };
    type Handler = (event: unknown, request: Request) => Promise<unknown>;
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get('host:invoke')!;
    const globals = globalThis as unknown as WorkspaceCatalogFixture;
    globals.__createdSessionListed = true;
    const main = { key: mainKey, label: 'Main chat', workspacePath: defaultWorkspace, updatedAt: Date.now() };
    let workspacePath: string | undefined;
    let generation = 1;
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', (event, request: Request) => {
      const { id, module, action, payload } = request;
      if (module === 'chat' && (action === 'loadAcpSession' || action === 'sendAcpPrompt')) {
        globals.__e2eHostInvocations.push({ module, action, payload });
        if (action === 'loadAcpSession') {
          generation += 1;
          if (payload?.createIfMissing === true && payload.sessionKey !== mainKey) workspacePath = String(payload.cwd);
        } else if (workspacePath && !globals.__createdSession) {
          globals.__createdSession = { key: String(payload?.sessionKey), updatedAt: Date.now() };
        }
        return { id, ok: true, data: { success: true, generation } };
      }
      // The Gateway returns the same row without a workspace. Main's summary keeps the binding.
      const created = globals.__createdSession;
      if (created && module === 'gateway' && action === 'rpc' && payload?.method === 'sessions.list') {
        const sessions = globals.__createdSessionListed ? [main, created] : [main];
        return { id, ok: true, data: { ts: Date.now(), sessions } };
      }
      if (created && module === 'sessions' && action === 'summaries'
        && Array.isArray(payload?.sessionKeys) && payload.sessionKeys.includes(created.key)) {
        const summaries = [{ sessionKey: created.key, workspacePath, firstUserText: 'Project chat', lastTimestamp: created.updatedAt }];
        return { id, ok: true, data: { success: true, summaries } };
      }
      return original(event, request);
    });
  }, { mainKey: DEFAULT_SESSION_KEY, defaultWorkspace: DEFAULT_WORKSPACE });
}

async function setCreatedSessionListed(app: ElectronApplication, listed: boolean) {
  await app.evaluate(({ BrowserWindow }, visible) => {
    const globals = globalThis as unknown as WorkspaceCatalogFixture;
    const session = globals.__createdSession;
    if (!session) throw new Error('No project chat created');
    globals.__createdSessionListed = visible;
    // An unversioned change requests a fresh list. A subsequent row event restores the same key.
    const params = visible
      ? { sessionKey: session.key, ts: Date.now(), session }
      : { sessionKey: session.key };
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('gateway:notification', { method: 'sessions.changed', params });
    }
  }, listed);
}

test.describe('ClawX chat workspace context', () => {
  test('keeps an active legacy chat first without re-reading its transcript on status updates', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    try {
      const key = 'agent:main:session-1780000000000';
      const other = 'agent:main:session-1780000000001';
      await installWorkspaceMocks(app, { sessionKey: key, sessionLabel: 'Legacy chat', sessionSummaryWorkspacePath: null });
      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }
      const group = page.getByTestId(workspaceSessionGroupTestId(DEFAULT_WORKSPACE));
      await expect(group.getByTestId(`sidebar-session-${key}`)).toBeVisible({ timeout: 30_000 });
      const reads = async () => (await getRecordedHostInvocations(app)).filter((call) => (
        call.module === 'sessions' && call.action === 'summaries'
        && Array.isArray(call.payload?.sessionKeys) && call.payload.sessionKeys.includes(key)
      )).length;
      await expect.poll(reads).toBeGreaterThan(0);
      const before = await reads();
      const update = (session: Record<string, unknown>) => app.evaluate(({ BrowserWindow }, row) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('gateway:notification', {
            method: 'sessions.changed', params: { ts: Date.now(), sessionKey: row.key, session: row },
          });
        }
      }, session);
      const now = Date.now();
      const first = group.getByTestId(/^sidebar-session-agent:main:session-/).first();
      await update({ key: other, label: 'Other chat', updatedAt: now + 1000, workspacePath: DEFAULT_WORKSPACE });
      await expect(first).toHaveAttribute('data-testid', `sidebar-session-${other}`);
      await update({ key, updatedAt: now + 2000, status: 'running' });
      await update({ key, updatedAt: now + 3000, status: 'done' });
      await expect(first).toHaveAttribute('data-testid', `sidebar-session-${key}`);
      expect(await reads()).toBe(before);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('reopens a new project chat in its original workspace after reload and a temporary catalog omission', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    try {
      await installWorkspaceMocks(app, {
        sessionKey: DEFAULT_SESSION_KEY,
        sessionLabel: 'Main chat',
        sessionSummaryWorkspacePath: DEFAULT_WORKSPACE,
        recentWorkspacePaths: [SESSION_WORKSPACE, DEFAULT_WORKSPACE],
      });
      await installWorkspaceCreationMock(app);
      const page = await getStableWindow(app);
      const reload = async () => {
        try {
          await page.reload();
        } catch (error) {
          if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
        }
        await expect(page.getByTestId(`sidebar-session-${DEFAULT_SESSION_KEY}`)).toHaveAttribute('aria-current', 'page', { timeout: 30_000 });
      };
      await reload();
      await page.getByTestId('sidebar-new-chat').click();
      const selector = page.getByTestId('chat-workspace-selector');
      await expect(selector).not.toHaveAttribute('aria-disabled', 'true');
      await selector.click();
      await page.getByTestId(`chat-workspace-option-${encodeURIComponent(SESSION_WORKSPACE)}`).click();
      await expect(selector).toHaveAttribute('title', SESSION_WORKSPACE);
      await page.getByTestId('chat-composer-input').fill('Project chat');
      await page.getByTestId('chat-composer-send').click();
      const projectGroup = page.getByTestId(workspaceSessionGroupTestId(SESSION_WORKSPACE));
      await expect(projectGroup.getByText('Project chat')).toBeVisible();
      const creation = (await getRecordedHostInvocations(app)).find((entry) => (
        entry.action === 'loadAcpSession' && entry.payload?.createIfMissing === true && entry.payload.sessionKey !== DEFAULT_SESSION_KEY
      ));
      expect(creation?.payload).toMatchObject({ workspaceRoot: SESSION_WORKSPACE, cwd: SESSION_WORKSPACE });
      const key = String(creation?.payload?.sessionKey);
      await expect.poll(async () => (await getRecordedHostInvocations(app))
        .find((entry) => entry.action === 'sendAcpPrompt' && entry.payload?.sessionKey === key)?.payload)
        .toMatchObject({ message: 'Project chat', cwd: SESSION_WORKSPACE });
      const rowId = `sidebar-session-${key}`;
      await reload();
      await expect(projectGroup.getByTestId(rowId)).toBeVisible();
      await setCreatedSessionListed(app, false);
      await expect(page.getByTestId(rowId)).toHaveCount(0);
      await setCreatedSessionListed(app, true);
      await expect(projectGroup.getByTestId(rowId)).toBeVisible();
      await expect(page.getByTestId(workspaceSessionGroupTestId(DEFAULT_WORKSPACE)).getByTestId(rowId)).toHaveCount(0);
      const beforeOpen = (await getRecordedHostInvocations(app)).length;
      await projectGroup.getByTestId(rowId).click();
      await expect(selector).toHaveAttribute('title', SESSION_WORKSPACE);
      await expect(selector).toHaveAttribute('aria-disabled', 'true');
      await expect.poll(async () => (await getRecordedHostInvocations(app)).slice(beforeOpen)
        .find((entry) => entry.action === 'loadAcpSession' && entry.payload?.sessionKey === key)?.payload)
        .toEqual({ sessionKey: key, workspaceRoot: SESSION_WORKSPACE, cwd: SESSION_WORKSPACE });
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps the canonical default session out of a stale Agent workspace', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        sessionKey: DEFAULT_SESSION_KEY,
        sessionLabel: 'AAB',
        sessionRowWorkspacePath: GLOBAL_WORKSPACE,
        sessionSummaryWorkspacePath: GLOBAL_WORKSPACE,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      const defaultGroup = page.getByTestId(workspaceSessionGroupTestId(DEFAULT_WORKSPACE));
      await expect(defaultGroup).toBeVisible({ timeout: 30_000 });
      await expect(defaultGroup.getByTestId(`sidebar-session-${DEFAULT_SESSION_KEY}`)).toContainText('AAB');
      await expect(page.getByTestId(workspaceSessionGroupTestId(GLOBAL_WORKSPACE))).toHaveCount(0);
      await expect(page.getByTestId('chat-workspace-selector')).toHaveAttribute('title', DEFAULT_WORKSPACE);

      await expect.poll(async () => {
        const invocations = await getRecordedHostInvocations(app);
        return invocations.some((entry) => (
          entry.module === 'chat'
          && entry.action === 'loadAcpSession'
          && entry.payload?.sessionKey === DEFAULT_SESSION_KEY
          && entry.payload?.cwd === DEFAULT_WORKSPACE
        ));
      }).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('bound session shows read-only workspace and workspace tree uses the same cwd', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        sessionDerivedTitle: AUTO_TITLE_WITH_CWD,
        sessionSummaryFirstUserText: null,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      await expect(page.getByTestId('main-layout')).toBeVisible();

      const workspaceSelector = page.getByTestId('chat-workspace-selector');
      await expect(workspaceSelector).toBeVisible({ timeout: 30_000 });
      await expect(workspaceSelector).toContainText('ClawX');
      await expect(workspaceSelector).toHaveText(SESSION_WORKSPACE_LABEL);
      await expect(workspaceSelector).toHaveAttribute('title', SESSION_WORKSPACE);
      await expect(workspaceSelector).toHaveAttribute('aria-disabled', 'true');
      await expect(workspaceSelector).toHaveClass(/border-transparent/);

      const sidebar = page.getByTestId('sidebar');
      const workspaceGroup = sidebar.getByTestId(workspaceSessionGroupTestId(SESSION_WORKSPACE));
      await expect(workspaceGroup).toBeVisible();
      await expect(workspaceGroup.getByText('Unavailable')).toHaveCount(0);
      await expect(workspaceGroup.getByTestId(
        `workspace-session-group-delete-${encodeURIComponent(SESSION_WORKSPACE)}`,
      )).toHaveCount(0);
      await expect(workspaceGroup).toContainText('Workspace chat');
      await expect(workspaceGroup).not.toContainText('[Working directory:');
      const workspaceToggle = workspaceGroup.getByRole('button', {
        name: `Toggle workspace ${SESSION_WORKSPACE_LABEL}`,
      });
      await expect(workspaceToggle).toHaveAttribute('title', SESSION_WORKSPACE);

      await workspaceToggle.hover();
      await workspaceGroup.getByRole('button', { name: `Rename workspace ${SESSION_WORKSPACE_LABEL}` }).click();
      await workspaceGroup.getByRole('textbox', { name: 'Workspace name' }).fill('Renamed workspace');
      await workspaceGroup.getByRole('button', { name: 'Save workspace name' }).click();

      await expect(workspaceGroup).toContainText('Renamed workspace');
      await expect(workspaceSelector).toHaveText('Renamed workspace');
      await expect(workspaceSelector).toHaveAttribute('title', SESSION_WORKSPACE);

      await page.getByTestId('chat-toolbar-workspace').click();

      const sidePanel = page.getByTestId('artifact-panel');
      await expect(sidePanel).toBeVisible({ timeout: 30_000 });
      await sidePanel.getByTestId('artifact-panel-tab-browser').click();

      const workspaceHeader = sidePanel.getByTestId('workspace-header-title');
      const expectedWorkspaceHeader = 'Agent: Main Agent · Directory: Renamed workspace';
      await expect(workspaceHeader).toHaveAttribute('title', expectedWorkspaceHeader);
      await expect(workspaceHeader).toHaveAttribute('aria-label', expectedWorkspaceHeader);
      await expect(sidePanel.getByTestId('workspace-agent-tag')).toHaveText('Main Agent');
      await expect(sidePanel.getByTestId('workspace-agent-tag')).toHaveAttribute('title', 'Main Agent');
      await expect(sidePanel.getByTestId('workspace-path-tag')).toHaveText('Renamed workspace');
      await expect(sidePanel.getByTestId('workspace-path-tag')).toHaveAttribute('title', SESSION_WORKSPACE);
      await expect(sidePanel.getByTestId('workspace-path-final-segment')).toHaveText('Renamed workspace');
      await expect(sidePanel.getByTestId('workspace-tree')).toBeVisible({ timeout: 30_000 });
      await expect(sidePanel.getByText('README.md')).toBeVisible();

      await expect.poll(async () => {
        const requests = await getWorkspaceTreeRequests(app);
        return requests.some((request) => request.path === SESSION_WORKSPACE && request.includeHidden === true);
      }).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('new chat inherits the selected conversation workspace', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app);

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      const workspaceSelector = page.getByTestId('chat-workspace-selector');
      const composerInput = page.getByTestId('chat-composer-input');
      await expect(workspaceSelector).toHaveText(SESSION_WORKSPACE_LABEL, { timeout: 30_000 });
      await expect(workspaceSelector).toHaveAttribute('aria-disabled', 'true');
      await expect(composerInput).toBeEnabled();

      await composerInput.evaluate((element) => {
        const input = element as HTMLTextAreaElement;
        const state = { showedGatewayDisconnected: false };
        const observe = () => {
          if (input.placeholder === 'Gateway not connected...') {
            state.showedGatewayDisconnected = true;
          }
        };
        const observer = new MutationObserver(observe);
        observer.observe(input, { attributes: true, attributeFilter: ['placeholder'] });
        observe();
        (globalThis as unknown as {
          __newChatComposerPlaceholderObservation?: { observer: MutationObserver; state: typeof state };
        }).__newChatComposerPlaceholderObservation = { observer, state };
      });

      await page.getByTestId('sidebar-new-chat').click();

      await expect.poll(async () => {
        const invocations = await getRecordedHostInvocations(app);
        return invocations.some((entry) => (
          entry.module === 'settings'
          && entry.action === 'setMany'
          && entry.payload?.patch?.chatWorkspacePath === SESSION_WORKSPACE
        ));
      }).toBe(true);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await expect(workspaceSelector).toHaveText(SESSION_WORKSPACE_LABEL);
      await expect(workspaceSelector).toHaveAttribute('title', SESSION_WORKSPACE);
      await expect(workspaceSelector).not.toHaveAttribute('aria-disabled', 'true');
      await expect(composerInput).toBeEnabled();
      const showedGatewayDisconnected = await composerInput.evaluate(() => {
        const observation = (globalThis as unknown as {
          __newChatComposerPlaceholderObservation?: {
            observer: MutationObserver;
            state: { showedGatewayDisconnected: boolean };
          };
        }).__newChatComposerPlaceholderObservation;
        observation?.observer.disconnect();
        return observation?.state.showedGatewayDisconnected ?? false;
      });
      expect(showedGatewayDisconnected).toBe(false);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('chat header shows the current sidebar title and follows session renames', async ({ launchElectronApp }) => {
    test.skip(process.platform !== 'win32', 'Conversation title header is Windows-only');
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        sessionDerivedTitle: AUTO_TITLE_WITH_CWD,
        sessionSummaryFirstUserText: null,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      const chatTitle = page.getByTestId('chat-session-title');
      await expect(chatTitle).toHaveText('Workspace chat', { timeout: 30_000 });

      const sidebarSession = page.getByTestId(`sidebar-session-${SESSION_KEY}`);
      await sidebarSession.hover();
      await page.getByRole('button', { name: 'Rename' }).click();
      await page.getByRole('textbox', { name: 'Session title' }).fill('Renamed conversation');
      await page.getByRole('button', { name: 'Save session title' }).click();

      await expect(chatTitle).toHaveText('Renamed conversation');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('new chat workspace menu lists and switches to recent and known workspaces', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        recentWorkspacePaths: [GLOBAL_WORKSPACE, DEFAULT_WORKSPACE],
        workspaceLabels: { [GLOBAL_WORKSPACE]: 'Global project' },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      const workspaceSelector = page.getByTestId('chat-workspace-selector');
      await expect(workspaceSelector).toHaveText(SESSION_WORKSPACE_LABEL, { timeout: 30_000 });
      await page.getByTestId('sidebar-new-chat').click();
      await expect(workspaceSelector).not.toHaveAttribute('aria-disabled', 'true');
      await workspaceSelector.click();

      const workspaceMenu = page.getByTestId('chat-workspace-menu');
      await expect(workspaceMenu).toBeVisible();
      await expect(workspaceMenu.getByTestId('chat-workspace-default')).toBeVisible();
      await expect(workspaceMenu.getByTestId(
        `chat-workspace-option-${encodeURIComponent(SESSION_WORKSPACE)}`,
      )).toHaveText(SESSION_WORKSPACE_LABEL);
      const globalWorkspaceOption = workspaceMenu.getByTestId(
        `chat-workspace-option-${encodeURIComponent(GLOBAL_WORKSPACE)}`,
      );
      await expect(globalWorkspaceOption).toHaveText('Global project');
      await expect(workspaceMenu.getByTestId('chat-workspace-choose-other')).toBeVisible();

      await globalWorkspaceOption.click();
      await expect(workspaceSelector).toHaveText('Global project');
      await expect(workspaceSelector).toHaveAttribute('title', GLOBAL_WORKSPACE);
      await expect.poll(async () => {
        const invocations = await getRecordedHostInvocations(app);
        return invocations.some((entry) => (
          entry.module === 'settings'
          && entry.action === 'setMany'
          && entry.payload?.patch?.chatWorkspacePath === GLOBAL_WORKSPACE
        ));
      }).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('prunes an unavailable recent workspace that is no longer referenced', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        chatWorkspacePath: DEFAULT_WORKSPACE,
        recentWorkspacePaths: [GLOBAL_WORKSPACE, DEFAULT_WORKSPACE],
        workspaceLabels: { [GLOBAL_WORKSPACE]: 'Deleted workspace' },
        unavailableWorkspacePath: GLOBAL_WORKSPACE,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      await expect.poll(async () => {
        const invocations = await getRecordedHostInvocations(app);
        return invocations.some((entry) => (
          entry.module === 'settings'
          && entry.action === 'setMany'
          && JSON.stringify(entry.payload?.patch?.recentWorkspacePaths) === JSON.stringify([DEFAULT_WORKSPACE])
          && JSON.stringify(entry.payload.patch.workspaceLabels) === JSON.stringify({})
        ));
      }).toBe(true);

      await page.getByTestId('sidebar-new-chat').click();
      const workspaceSelector = page.getByTestId('chat-workspace-selector');
      await expect(workspaceSelector).not.toHaveAttribute('aria-disabled', 'true');
      await workspaceSelector.click();
      await expect(page.getByTestId(
        `chat-workspace-option-${encodeURIComponent(GLOBAL_WORKSPACE)}`,
      )).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('UUID-date fallback title is replaced by the first user prompt', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const fallbackTitle = '72e4b28b (2026-07-22)';

    try {
      await installWorkspaceMocks(app, {
        sessionId: '72e4b28b-8477-4e29-b57e-e14448fd42d0',
        sessionLabel: fallbackTitle,
        sessionDerivedTitle: fallbackTitle,
        sessionSummaryFirstUserText: '用浏览器打开B站',
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      const workspaceGroup = page.getByTestId('sidebar').getByTestId(
        workspaceSessionGroupTestId(SESSION_WORKSPACE),
      );
      await expect(workspaceGroup).toContainText('用浏览器打开B站', { timeout: 30_000 });
      await expect(workspaceGroup).not.toContainText(fallbackTitle);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('host summary title stays clean when a derived title is unavailable', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        sessionDerivedTitle: null,
        sessionSummaryFirstUserText: AUTO_TITLE_WITH_CWD,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      const sidebar = page.getByTestId('sidebar');
      const workspaceGroup = sidebar.getByTestId(workspaceSessionGroupTestId(SESSION_WORKSPACE));
      await expect(workspaceGroup).toBeVisible({ timeout: 30_000 });
      await expect(workspaceGroup).toContainText('Workspace chat');
      await expect(workspaceGroup).not.toContainText('[Working directory:');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('canonical main session replaces a truncated cwd title with the first user prompt', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const truncatedCwdTitle = `[Working directory: ${DEFAULT_WORKSPACE}]…`;

    try {
      await installWorkspaceMocks(app, {
        sessionKey: DEFAULT_SESSION_KEY,
        sessionDerivedTitle: truncatedCwdTitle,
        sessionSummaryFirstUserText: `[Working directory: ${DEFAULT_WORKSPACE}]\n\n给我写一个脚本`,
        sessionRowWorkspacePath: DEFAULT_WORKSPACE,
        sessionSummaryWorkspacePath: DEFAULT_WORKSPACE,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      const defaultGroup = page.getByTestId(workspaceSessionGroupTestId(DEFAULT_WORKSPACE));
      await expect(defaultGroup).toContainText('给我写一个脚本', { timeout: 30_000 });
      await expect(defaultGroup).not.toContainText('[Working directory:');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('new unbound chat stays hidden until it has content and prefers the selected conversation workspace over the global workspace', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        chatWorkspacePath: GLOBAL_WORKSPACE,
        recentWorkspacePaths: [GLOBAL_WORKSPACE, DEFAULT_WORKSPACE],
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      const workspaceSelector = page.getByTestId('chat-workspace-selector');
      await expect(workspaceSelector).toHaveText(SESSION_WORKSPACE_LABEL, { timeout: 30_000 });

      const sidebar = page.getByTestId('sidebar');
      const selectedWorkspaceGroup = sidebar.getByTestId(workspaceSessionGroupTestId(SESSION_WORKSPACE));

      await expect(async () => {
        await page.getByTestId('sidebar-new-chat').click();
        await expect(selectedWorkspaceGroup.getByText(/agent:main:session-/)).toHaveCount(0, { timeout: 500 });
      }).toPass({ timeout: 30_000 });

      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();

      await expect(workspaceSelector).toHaveText(SESSION_WORKSPACE_LABEL);
      await expect(workspaceSelector).toHaveAttribute('title', SESSION_WORKSPACE);
      await expect(workspaceSelector).not.toHaveAttribute('aria-disabled', 'true');

      const defaultWorkspaceGroupWithPendingSession = sidebar.getByTestId(workspaceSessionGroupTestId(DEFAULT_WORKSPACE))
        .filter({ hasText: /agent:main:session-/ });
      await expect(defaultWorkspaceGroupWithPendingSession).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('missing inherited workspace prompts for another folder without attempting ACP creation', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        chatWorkspacePath: GLOBAL_WORKSPACE,
        recentWorkspacePaths: [GLOBAL_WORKSPACE, DEFAULT_WORKSPACE],
        unavailableWorkspacePath: SESSION_WORKSPACE,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      await expect(page.getByTestId('chat-workspace-selector')).toHaveText(SESSION_WORKSPACE_LABEL, {
        timeout: 30_000,
      });
      await expect(async () => {
        await page.getByTestId('sidebar-new-chat').click();
        await expect(page.getByTestId('chat-workspace-selector')).toHaveText(SESSION_WORKSPACE_LABEL, {
          timeout: 1_000,
        });
      }).toPass({ timeout: 30_000 });

      const banner = page.getByTestId('workspace-unavailable-banner');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('Workspace unavailable');
      await expect(banner).toContainText(SESSION_WORKSPACE);
      await expect(banner.getByRole('button', { name: 'Choose workspace' })).toBeVisible();

      await expect.poll(async () => {
        const invocations = await getRecordedHostInvocations(app);
        return invocations.filter((entry) => (
          entry.module === 'chat'
          && entry.action === 'loadAcpSession'
          && entry.payload?.cwd === SESSION_WORKSPACE
        )).length;
      }).toBe(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('unavailable non-default workspace group can permanently delete its sessions', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installWorkspaceMocks(app, {
        unavailableWorkspacePath: SESSION_WORKSPACE,
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      const workspaceGroup = page.getByTestId('sidebar').getByTestId(
        workspaceSessionGroupTestId(SESSION_WORKSPACE),
      );
      await expect(workspaceGroup).toBeVisible({ timeout: 30_000 });
      await expect(workspaceGroup.getByText('Unavailable')).toBeVisible();

      const deleteButton = workspaceGroup.getByTestId(
        `workspace-session-group-delete-${encodeURIComponent(SESSION_WORKSPACE)}`,
      );
      await expect(deleteButton).toBeVisible();
      await deleteButton.click();

      await expect(page.getByText('Delete unavailable workspace?')).toBeVisible();
      await expect(page.getByText(/Permanently delete .* and all 1 sessions/)).toBeVisible();
      await page.getByTestId('confirm-dialog-cancel-button').click();
      await expect(workspaceGroup).toBeVisible();
      expect((await getRecordedHostInvocations(app)).some((entry) => (
        entry.module === 'sessions' && entry.action === 'delete'
      ))).toBe(false);

      await deleteButton.click();
      await page.getByTestId('confirm-dialog-confirm-button').click();

      await expect(workspaceGroup).toHaveCount(0);
      await expect.poll(async () => {
        const invocations = await getRecordedHostInvocations(app);
        return invocations.some((entry) => (
          entry.module === 'sessions'
          && entry.action === 'delete'
          && entry.payload?.id === SESSION_KEY
        ));
      }).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });
});
