import type { ElectronApplication } from '@playwright/test';
import {
  closeElectronApp,
  expect,
  getRecordedHostInvocations,
  getStableWindow,
  installIpcMocks,
  test,
} from './fixtures/electron';
import { expandAcpToolCallsGroup } from './fixtures/acp-timeline';
import { collectNativeMultiStageTurn, NATIVE_MULTI_STAGE } from './fixtures/acp-native-replay';
import { navigateToSection } from './fixtures/navigation';

const MAIN_SESSION_KEY = 'agent:main:main';
const MAIN_WORKSPACE = '/workspace';
const DEFAULT_WORKSPACE = '~/.openclaw/workspace';
const REVIEWER_SESSION_KEY = 'agent:reviewer:main';
const REVIEWER_WORKSPACE = '/workspace/reviewer';
const IMAGE_TASK_ID = '0d2ee919-2dfd-4b72-9da3-d87e6ee56747';
const GENERATED_IMAGE_PATH = '/workspace/.openclaw/media/tool-image-generation/generated-image.png';
const GENERATED_IMAGE_PREVIEW = 'data:image/png;base64,iVBORw0KGgo=';
const GENERATED_IMAGE_IDENTITY = 'e2e-transcript-generated-image';
const DEFAULT_WORKSPACE_SEGMENT = '~%2F.openclaw%2Fworkspace';

type AcpSessionUpdate = Record<string, unknown> & { sessionUpdate: string };
type AcpSessionCatalog = Array<{ key: string; displayName: string; workspacePath: string }>;
type AcpSessionReplayResponses = Record<string, AcpSessionUpdate[][]>;

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

function defaultWorkspaceSessionGroupTestId(): string {
  return `workspace-session-group-${DEFAULT_WORKSPACE_SEGMENT}`;
}

function baseHostApiMocks(loadResult: Record<string, unknown> = { success: true, generation: 1 }) {
  return {
    [stableStringify(['chat', 'loadAcpSession', { sessionKey: MAIN_SESSION_KEY, workspaceRoot: MAIN_WORKSPACE, cwd: MAIN_WORKSPACE }])]: loadResult,
    [stableStringify(['chat', 'loadAcpSession', { sessionKey: MAIN_SESSION_KEY, workspaceRoot: MAIN_WORKSPACE, cwd: MAIN_WORKSPACE, createIfMissing: true }])]: loadResult,
    [stableStringify(['chat', 'loadAcpSession', { sessionKey: MAIN_SESSION_KEY, workspaceRoot: DEFAULT_WORKSPACE, cwd: DEFAULT_WORKSPACE }])]: loadResult,
    [stableStringify(['chat', 'loadAcpSession', { sessionKey: MAIN_SESSION_KEY, workspaceRoot: DEFAULT_WORKSPACE, cwd: DEFAULT_WORKSPACE, createIfMissing: true }])]: loadResult,
    [stableStringify(['chat', 'loadAcpSession', { sessionKey: MAIN_SESSION_KEY, workspaceRoot: '/', cwd: '/' }])]: loadResult,
    [stableStringify(['chat', 'loadAcpSession', { sessionKey: MAIN_SESSION_KEY, workspaceRoot: '/', cwd: '/', createIfMissing: true }])]: loadResult,
    [stableStringify(['/api/agents', 'GET'])]: {
      ok: true,
      data: {
        status: 200,
        ok: true,
        json: {
          success: true,
          agents: [{
            id: 'main',
            name: 'main',
            workspace: MAIN_WORKSPACE,
            mainSessionKey: MAIN_SESSION_KEY,
          }],
        },
      },
    },
  };
}

async function installAcpChatMocks(
  app: ElectronApplication,
  loadResult: Record<string, unknown> = { success: true, generation: 1 },
  sessionCatalog: AcpSessionCatalog = [{
    key: MAIN_SESSION_KEY,
    displayName: 'main',
    workspacePath: MAIN_WORKSPACE,
  }],
) {
  await installIpcMocks(app, {
    gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
    gatewayRpc: {
      [stableStringify(['sessions.list', {}])]: {
        success: true,
        result: {
          sessions: sessionCatalog,
        },
      },
    },
    hostApi: baseHostApiMocks(loadResult),
    recordHostInvocations: true,
  });
}

async function installAcpLoadReplayMock(
  app: ElectronApplication,
  updates: AcpSessionUpdate[],
  timings: Array<{
    normalizedUserText: string;
    userOccurrenceFromTail: number;
    durationMs: number;
  }> = [],
) {
  await app.evaluate(async ({ app: _app }, payload) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type IpcInvokeHandler = (event: unknown, request: { id?: string; module?: string; action?: string; args?: unknown[] }) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: { id?: string; module?: string; action?: string; args?: unknown[] }) => {
      if (request?.module === 'chat' && request.action === 'loadAcpSession') {
        return {
          id: request.id,
          ok: true,
          data: {
            success: true,
            generation: 1,
            sessionUpdates: (payload.updates as AcpSessionUpdate[]).map((update) => ({
              sessionKey: payload.sessionKey,
              generation: 1,
              historical: true,
              notification: {
                sessionId: payload.sessionKey,
                update,
              },
            })),
          },
        };
      }
      if (request?.module === 'sessions' && request.action === 'turnTimings') {
        return {
          id: request.id,
          ok: true,
          data: { success: true, timings: payload.timings },
        };
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  }, { sessionKey: MAIN_SESSION_KEY, updates, timings });
}

async function installAcpLoadReplayBySessionMock(
  app: ElectronApplication,
  updatesBySessionKey: AcpSessionReplayResponses,
) {
  await app.evaluate(async ({ app: _app }, payload) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type HostInvokeRequest = {
      id?: string;
      module?: string;
      action?: string;
      payload?: Record<string, unknown>;
      args?: unknown[];
    };
    type IpcInvokeHandler = (event: unknown, request: HostInvokeRequest) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    const globals = globalThis as unknown as {
      __acpLoadSessionKeys?: string[];
      __acpLoadReplayResponseIndexes?: Record<string, number>;
    };
    globals.__acpLoadSessionKeys = [];
    globals.__acpLoadReplayResponseIndexes = {};
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: HostInvokeRequest) => {
      if (request?.module === 'chat' && request.action === 'loadAcpSession') {
        const requestPayload = request.payload ?? (Array.isArray(request.args) ? request.args[0] : undefined);
        const sessionKey = requestPayload && typeof requestPayload === 'object'
          ? String((requestPayload as Record<string, unknown>).sessionKey ?? '')
          : '';
        globals.__acpLoadSessionKeys?.push(sessionKey);
        const responseIndex = globals.__acpLoadReplayResponseIndexes?.[sessionKey] ?? 0;
        if (globals.__acpLoadReplayResponseIndexes) {
          globals.__acpLoadReplayResponseIndexes[sessionKey] = responseIndex + 1;
        }
        return {
          id: request.id,
          ok: true,
          data: {
            success: true,
            generation: 1,
            sessionUpdates: (payload.updatesBySessionKey[sessionKey]?.[responseIndex] ?? []).map((update) => ({
              sessionKey,
              generation: 1,
              historical: true,
              notification: {
                sessionId: sessionKey,
                update,
              },
            })),
          },
        };
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  }, { updatesBySessionKey });
}

async function installAcpLoadRecorderMock(app: ElectronApplication) {
  await app.evaluate(async ({ app: _app }, payload) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type HostInvokeRequest = {
      id?: string;
      module?: string;
      action?: string;
      payload?: Record<string, unknown>;
      args?: unknown[];
    };
    type IpcInvokeHandler = (event: unknown, request: HostInvokeRequest) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    const globals = globalThis as unknown as { __acpLoadSessionKeys?: string[] };
    globals.__acpLoadSessionKeys = [];

    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: HostInvokeRequest) => {
      if (request?.module === 'chat' && request.action === 'loadAcpSession') {
        const requestPayload = request.payload ?? (Array.isArray(request.args) ? request.args[0] : undefined);
        const sessionKey = requestPayload && typeof requestPayload === 'object'
          ? String((requestPayload as Record<string, unknown>).sessionKey ?? '')
          : '';
        globals.__acpLoadSessionKeys?.push(sessionKey);

        if (sessionKey === payload.mainSessionKey) {
          return {
            id: request.id,
            ok: true,
            data: { success: false, error: 'Unexpected heartbeat-only session load in E2E test' },
          };
        }
        if (/^agent:main:session-/.test(sessionKey)) {
          return { id: request.id, ok: true, data: { success: true, generation: 1 } };
        }
        return {
          id: request.id,
          ok: true,
          data: { success: false, error: `Unexpected ACP session load in E2E test: ${sessionKey}` },
        };
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  }, { mainSessionKey: MAIN_SESSION_KEY });
}

async function getRecordedAcpLoadSessionKeys(app: ElectronApplication) {
  return await app.evaluate(async ({ app: _app }) => {
    return (globalThis as unknown as { __acpLoadSessionKeys?: string[] }).__acpLoadSessionKeys ?? [];
  });
}

async function installMediaSaveRecorder(app: ElectronApplication) {
  await app.evaluate(async ({ app: _app }) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type HostInvokeRequest = {
      id?: string;
      module?: string;
      action?: string;
      payload?: Record<string, unknown>;
    };
    type IpcInvokeHandler = (event: unknown, request: HostInvokeRequest) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    const globals = globalThis as unknown as { __mediaSaveImagePayloads?: Record<string, unknown>[] };
    globals.__mediaSaveImagePayloads = [];

    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: HostInvokeRequest) => {
      if (request?.module === 'media' && request.action === 'saveImage' && request.payload) {
        globals.__mediaSaveImagePayloads?.push(request.payload);
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  });
}

async function getRecordedMediaSaveImagePayloads(app: ElectronApplication) {
  return await app.evaluate(async ({ app: _app }) => {
    return (globalThis as unknown as { __mediaSaveImagePayloads?: Record<string, unknown>[] }).__mediaSaveImagePayloads ?? [];
  });
}

async function installAcpPromptSuccessMock(app: ElectronApplication) {
  await app.evaluate(async ({ app: _app }) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type IpcInvokeHandler = (event: unknown, request: { id?: string; module?: string; action?: string }) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: { id?: string; module?: string; action?: string }) => {
      if (request?.module === 'chat' && request.action === 'sendAcpPrompt') {
        return { id: request.id, ok: true, data: { success: true, generation: 1 } };
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  });
}

async function installAcpPromptTimingMock(
  app: ElectronApplication,
  timing: { normalizedUserText: string; durationMs: number },
) {
  await app.evaluate(async ({ app: _app }, transcriptTiming) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type IpcInvokeHandler = (event: unknown, request: {
      id?: string;
      module?: string;
      action?: string;
    }) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: {
      id?: string;
      module?: string;
      action?: string;
    }) => {
      if (request?.module === 'chat' && request.action === 'sendAcpPrompt') {
        return { id: request.id, ok: true, data: { success: true, generation: 1 } };
      }
      if (request?.module === 'sessions' && request.action === 'turnTimings') {
        return {
          id: request.id,
          ok: true,
          data: {
            success: true,
            timings: [{
              ...transcriptTiming,
              userOccurrenceFromTail: 1,
            }],
          },
        };
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  }, timing);
}

async function installAcpPromptFailureMock(
  app: ElectronApplication,
  error: string,
  partialReply?: string,
  errorCode?: string,
) {
  await app.evaluate(async ({ app: _app }, input) => {
    const { BrowserWindow, ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type IpcInvokeRequest = {
      id?: string;
      module?: string;
      action?: string;
      payload?: { sessionKey?: string };
    };
    type IpcInvokeHandler = (event: unknown, request: IpcInvokeRequest) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: IpcInvokeRequest) => {
      if (request?.module === 'chat' && request.action === 'sendAcpPrompt') {
        if (input.partialReply && request.payload?.sessionKey) {
          for (const window of BrowserWindow.getAllWindows()) {
            window.webContents.send('chat:acp-session-update', {
              sessionKey: request.payload.sessionKey,
              generation: 1,
              notification: {
                sessionId: request.payload.sessionKey,
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  messageId: 'interrupted-assistant',
                  content: { type: 'text', text: input.partialReply },
                },
              },
            });
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return { id: request.id, ok: true, data: { success: false, error: input.error, ...(input.errorCode ? { errorCode: input.errorCode } : {}) } };
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  }, { error, partialReply, errorCode });
}

async function installSettledAcpHydrationMock(
  app: ElectronApplication,
  input: { prompt: string; streamedText: string; replayedText: string },
) {
  await app.evaluate(async ({ app: _app }, payload) => {
    const { BrowserWindow, ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type HostInvokeRequest = {
      id?: string;
      module?: string;
      action?: string;
      payload?: Record<string, unknown>;
    };
    type IpcInvokeHandler = (event: unknown, request: HostInvokeRequest) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    let promptCompleted = false;
    const envelope = (generation: number, update: Record<string, unknown>) => ({
      sessionKey: payload.sessionKey,
      generation,
      historical: true,
      notification: { sessionId: payload.sessionKey, update },
    });

    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: HostInvokeRequest) => {
      if (request.module === 'chat' && request.action === 'loadAcpSession') {
        if (!promptCompleted) {
          return { id: request.id, ok: true, data: { success: true, generation: 1 } };
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
        return {
          id: request.id,
          ok: true,
          data: {
            success: true,
            generation: 2,
            sessionUpdates: [
              envelope(2, {
                sessionUpdate: 'user_message_chunk',
                messageId: 'hydrated-user',
                content: { type: 'text', text: payload.prompt },
              }),
              envelope(2, {
                sessionUpdate: 'agent_message_chunk',
                messageId: 'hydrated-assistant',
                content: { type: 'text', text: payload.replayedText },
              }),
            ],
          },
        };
      }
      if (request.module === 'chat' && request.action === 'sendAcpPrompt') {
        for (const window of BrowserWindow.getAllWindows()) {
          window.webContents.send('chat:acp-session-update', {
            sessionKey: payload.sessionKey,
            generation: 1,
            notification: {
              sessionId: payload.sessionKey,
              update: {
                sessionUpdate: 'agent_message_chunk',
                messageId: 'live-assistant',
                content: { type: 'text', text: payload.streamedText },
              },
            },
          });
        }
        promptCompleted = true;
        return { id: request.id, ok: true, data: { success: true, generation: 1 } };
      }
      return originalHostInvoke?.(event, request) ?? { id: request.id, ok: true, data: {} };
    });
  }, { sessionKey: MAIN_SESSION_KEY, ...input });
}

async function installTargetAgentRequestRecorder(app: ElectronApplication) {
  await app.evaluate(async ({ app: _app }, draftPrefix) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type HostInvokeRequest = {
      id?: string;
      module?: string;
      action?: string;
      payload?: Record<string, unknown>;
      args?: unknown[];
    };
    type RecordedRequest = { action: string; payload: Record<string, unknown> };
    type IpcInvokeHandler = (event: unknown, request: HostInvokeRequest) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    const globals = globalThis as unknown as { __targetAgentRequests?: RecordedRequest[] };
    globals.__targetAgentRequests = [];

    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: HostInvokeRequest) => {
      const requestPayload = request.payload ?? (Array.isArray(request.args) ? request.args[0] : undefined);
      if (
        request?.module === 'chat'
        && (request.action === 'loadAcpSession' || request.action === 'sendAcpPrompt')
        && typeof requestPayload?.sessionKey === 'string'
        && requestPayload.sessionKey.startsWith(draftPrefix)
      ) {
        globals.__targetAgentRequests?.push({
          action: request.action,
          payload: requestPayload,
        });
        return { id: request.id, ok: true, data: { success: true, generation: 1 } };
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  }, 'agent:reviewer:session-');
}

async function getTargetAgentRequests(app: ElectronApplication) {
  return await app.evaluate(async ({ app: _app }) => {
    return (globalThis as unknown as {
      __targetAgentRequests?: Array<{ action: string; payload: Record<string, unknown> }>;
    }).__targetAgentRequests ?? [];
  });
}

async function installAcpPromptDeferredMock(app: ElectronApplication) {
  await app.evaluate(async ({ app: _app }) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type IpcInvokeHandler = (event: unknown, request: { id?: string; module?: string; action?: string }) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: { id?: string; module?: string; action?: string }) => {
      if (request?.module === 'chat' && request.action === 'sendAcpPrompt') {
        return await new Promise((resolve) => {
          (globalThis as unknown as { __resolveAcpPrompt?: () => void }).__resolveAcpPrompt = () => resolve({ id: request.id, ok: true, data: { success: true, generation: 1 } });
        });
      }
      return originalHostInvoke?.(event, request) ?? { id: request?.id, ok: true, data: {} };
    });
  });
}

async function resolveDeferredAcpPrompt(app: ElectronApplication) {
  await app.evaluate(async ({ app: _app }) => {
    (globalThis as unknown as { __resolveAcpPrompt?: () => void }).__resolveAcpPrompt?.();
  });
}

async function installAcpReactivationWithPartialTimingMock(
  app: ElectronApplication,
  prompt: string,
) {
  await app.evaluate(async ({ app: _app }, payload) => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    type HostInvokeRequest = {
      id?: string;
      module?: string;
      action?: string;
      payload?: Record<string, unknown>;
    };
    type IpcInvokeHandler = (event: unknown, request: HostInvokeRequest) => Promise<unknown>;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, IpcInvokeHandler> })._invokeHandlers;
    const originalHostInvoke = handlers?.get('host:invoke');
    let mainSessionLoadCount = 0;

    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event: unknown, request: HostInvokeRequest) => {
      if (
        request.module === 'chat'
        && request.action === 'loadAcpSession'
        && request.payload?.sessionKey === payload.sessionKey
      ) {
        mainSessionLoadCount += 1;
        return {
          id: request.id,
          ok: true,
          data: {
            success: true,
            generation: 1,
            ...(mainSessionLoadCount > 1 ? { resumedActivePrompt: true } : {}),
          },
        };
      }
      if (request.module === 'sessions' && request.action === 'turnTimings') {
        return {
          id: request.id,
          ok: true,
          data: {
            success: true,
            timings: mainSessionLoadCount > 1
              ? [{
                normalizedUserText: payload.prompt,
                userOccurrenceFromTail: 1,
                durationMs: 5_000,
              }]
              : [],
          },
        };
      }
      return originalHostInvoke?.(event, request) ?? { id: request.id, ok: true, data: {} };
    });
  }, { sessionKey: MAIN_SESSION_KEY, prompt });
}

async function emitAcpSessionUpdates(
  app: ElectronApplication,
  updates: AcpSessionUpdate[],
  generation = 1,
) {
  await app.evaluate(
    async ({ app: _app }, payload) => {
      const { BrowserWindow } = process.mainModule!.require('electron') as typeof import('electron');
      for (const update of payload.updates) {
        for (const window of BrowserWindow.getAllWindows()) {
          window.webContents.send('chat:acp-session-update', {
            sessionKey: payload.sessionKey,
            generation: payload.generation,
            notification: {
              sessionId: payload.sessionKey,
              update,
            },
          });
        }
      }
    },
    { sessionKey: MAIN_SESSION_KEY, generation, updates },
  );
}

async function openChat(app: ElectronApplication, sessionKey?: string) {
  const page = await getStableWindow(app);
  try {
    await page.reload();
  } catch (error) {
    if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
      throw error;
    }
  }
  await expect(page.getByTestId('main-layout')).toBeVisible();
  await expect(page.getByTestId('chat-page')).toBeVisible();
  if (sessionKey) await page.getByTestId(`sidebar-session-${sessionKey}`).click();
  return page;
}

test.describe('ClawX ACP inline timeline', () => {
  test('shows each native multi-stage story once through settlement, session switches and reload', async ({ launchElectronApp, homeDir }) => {
    const turn = await collectNativeMultiStageTurn(homeDir);
    const text = (updates: typeof turn.live) => updates
      .filter(({ notification }) => notification.update.sessionUpdate === 'agent_message_chunk')
      .map(({ notification }) => (notification.update as { content: { text: string } }).content.text).join('');
    // These updates come from the installed ACP subprocess and its real ledger,
    // including the terminal whole-run snapshot that originally repeated both.
    expect(text(turn.live)).toBe(NATIVE_MULTI_STAGE.first + NATIVE_MULTI_STAGE.second);
    expect(text(turn.replay)).toBe(text(turn.live));
    const app = await launchElectronApp({ skipSetup: true });
    const awayKey = 'agent:main:session-multi-stage-away';
    try {
      await installAcpChatMocks(app, { success: true, generation: 1 }, [
        { key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE },
        { key: awayKey, displayName: 'Other conversation', workspacePath: MAIN_WORKSPACE },
      ]);
      await installAcpPromptDeferredMock(app);
      await installAcpLoadReplayBySessionMock(app, { [MAIN_SESSION_KEY]: [[]], [awayKey]: [[]] });
      const page = await openChat(app, MAIN_SESSION_KEY);
      await navigateToSection(page, 'general');
      await page.getByRole('group', { name: 'Reply display' }).getByRole('button', { name: 'Detailed' }).click();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId('chat-composer-input').fill(NATIVE_MULTI_STAGE.request);
      await page.getByTestId('chat-composer-send').click();
      await expect.poll(() => app.evaluate(() => (
        typeof (globalThis as unknown as { __resolveAcpPrompt?: unknown }).__resolveAcpPrompt
      ))).toBe('function');
      await emitAcpSessionUpdates(app, turn.live.map(({ notification }) => notification.update as AcpSessionUpdate));
      const assertStories = async () => {
        const timeline = page.getByTestId('acp-chat-timeline');
        await expect(timeline.getByText(NATIVE_MULTI_STAGE.first, { exact: true })).toHaveCount(1);
        await expect(timeline.getByText(NATIVE_MULTI_STAGE.second, { exact: true })).toHaveCount(1);
        await expect(timeline.getByTestId('acp-user-message')).toHaveCount(1);
        if (await page.getByTestId('acp-tool-calls-group').isVisible()) await expandAcpToolCallsGroup(page);
        const tool = timeline.getByTestId('acp-tool-call-card');
        await expect(tool).toHaveCount(1);
        await expect(tool).toContainText('ls');
      };
      await assertStories();
      const replay = turn.replay.map(({ notification }) => notification.update as AcpSessionUpdate);
      await installAcpLoadReplayBySessionMock(app, {
        [MAIN_SESSION_KEY]: [replay, replay, replay, replay], [awayKey]: [[], []],
      });
      await resolveDeferredAcpPrompt(app);
      await expect.poll(() => getRecordedAcpLoadSessionKeys(app)).toContain(MAIN_SESSION_KEY);
      await assertStories();
      await page.getByTestId(`sidebar-session-${awayKey}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await assertStories();
      await openChat(app, MAIN_SESSION_KEY);
      await assertStories();
    } finally { await closeElectronApp(app); }
  });

  test('restores an offline completion from ACP replay after switching conversations and reloading', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const awayKey = 'agent:main:session-offline-away';
    const baseline: AcpSessionUpdate[] = [
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Start a background task' } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Background task started.' } },
    ];
    const repaired: AcpSessionUpdate[] = [...baseline, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: '\n\nThe task completed while this conversation was offline.' },
      _meta: { 'openclaw.ai/transcript-replay': { version: 1, id: '["native-window",13]', textPrefix: true, terminal: true } },
    }];
    try {
      await installAcpChatMocks(app, { success: true, generation: 1 }, [
        { key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE },
        { key: awayKey, displayName: 'Other conversation', workspacePath: MAIN_WORKSPACE },
      ]);
      await installAcpLoadReplayBySessionMock(app, { [MAIN_SESSION_KEY]: [baseline, repaired, repaired, repaired, repaired], [awayKey]: [[], [], []] });
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-assistant-message')).toContainText('Background task started.');
      await expect(page.getByTestId('acp-chat-timeline')).not.toContainText('The task completed while');

      await page.getByTestId(`sidebar-session-${awayKey}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      const completion = page.getByText('The task completed while this conversation was offline.', { exact: true });
      await expect(completion).toHaveCount(1);
      await expect(completion).toBeVisible();

      await page.getByTestId(`sidebar-session-${awayKey}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await expect(completion).toHaveCount(1);
      await openChat(app, MAIN_SESSION_KEY);
      await expect(completion).toHaveCount(1);
      await expect(completion).toBeVisible();
    } finally { await closeElectronApp(app); }
  });

  test('keeps the live turn visible through Gateway restart and shows recovered tools and completion', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const otherSessionKey = 'agent:main:session-restart-catalog';
    try {
      await installAcpChatMocks(app);
      await installAcpPromptDeferredMock(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId('chat-composer-input').fill('Continue through Gateway restart');
      await page.getByTestId('chat-composer-send').click();
      await expect.poll(() => app.evaluate(() => (
        typeof (globalThis as unknown as { __resolveAcpPrompt?: unknown }).__resolveAcpPrompt
      ))).toBe('function');
      await emitAcpSessionUpdates(app, [{ sessionUpdate: 'tool_call', toolCallId: 'interrupted-tool', title: 'Before restart', kind: 'execute', status: 'in_progress' }]);
      await app.evaluate(async () => {
        const { BrowserWindow } = process.mainModule!.require('electron') as typeof import('electron');
        for (const window of BrowserWindow.getAllWindows()) window.webContents.send('gateway:status-changed', { state: 'starting', port: 18789, gatewayReady: false });
      });
      // One incomplete reconnect snapshot, followed by the recovered catalog.
      // Keeping every later response incomplete would also model deletion after
      // the prompt settles, rather than the transient restart gap under test.
      await app.evaluate(({ ipcMain }, payload) => {
        type Request = { id?: string; module?: string; action?: string; payload?: { method?: string } };
        const handlers = (ipcMain as unknown as {
          _invokeHandlers: Map<string, (event: unknown, request: Request) => unknown>;
        })._invokeHandlers;
        const previous = handlers.get('host:invoke')!;
        const state = { reads: 0 };
        (globalThis as unknown as { __restartCatalog: typeof state }).__restartCatalog = state;
        ipcMain.removeHandler('host:invoke');
        ipcMain.handle('host:invoke', (event, request: Request) => {
          if (request.module === 'gateway' && request.action === 'rpc' && request.payload?.method === 'sessions.list') {
            state.reads++;
            return {
              id: request.id, ok: true,
              data: {
                ts: Date.now(),
                sessions: state.reads === 1 ? [payload.other] : [payload.main, payload.other],
              },
            };
          }
          return previous(event, request);
        });
      }, {
        main: { key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE },
        other: { key: otherSessionKey, displayName: 'Other conversation', workspacePath: MAIN_WORKSPACE },
      });
      await app.evaluate(async () => {
        const { BrowserWindow } = process.mainModule!.require('electron') as typeof import('electron');
        for (const window of BrowserWindow.getAllWindows()) window.webContents.send('gateway:status-changed', { state: 'running', port: 18789, gatewayReady: true, connectedAt: Date.now(), pid: 54321 });
      });
      await expect.poll(() => app.evaluate(() => (
        (globalThis as unknown as { __restartCatalog: { reads: number } }).__restartCatalog.reads
      ))).toBeGreaterThan(0);
      await expect(page.getByTestId(`sidebar-session-${otherSessionKey}`)).toBeVisible();
      await expect(page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`)).toBeVisible();
      await expect(page.getByTestId('chat-composer-send')).toHaveAttribute('title', 'Stop');
      await emitAcpSessionUpdates(app, [
        { sessionUpdate: 'tool_call_update', toolCallId: 'interrupted-tool', status: 'failed' },
        { sessionUpdate: 'tool_call', toolCallId: 'recovered-tool', title: 'Recovered execution', kind: 'execute', status: 'in_progress' },
        { sessionUpdate: 'tool_call_update', toolCallId: 'recovered-tool', status: 'completed' },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Gateway restarted; the task continued and completed.' } },
      ]);
      await expect(page.getByTestId('acp-assistant-message')).toContainText('Gateway restarted; the task continued and completed.');
      await resolveDeferredAcpPrompt(app);
      await expect(page.getByTestId('chat-composer-send')).toHaveAttribute('title', 'Send');
      await expect(page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`)).toBeVisible();
      await expect(page.getByTestId('acp-chat-timeline')).not.toContainText('[OpenClaw interruption]');
    } finally {
      await resolveDeferredAcpPrompt(app);
      await closeElectronApp(app);
    }
  });

  test('does not use legacy history on startup or current-session clicks', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      const page = await openChat(app);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await page.waitForTimeout(100);

      expect((await getRecordedHostInvocations(app)).some((call) => (
        call.module === 'gateway'
        && call.action === 'rpc'
        && call.payload?.method === 'chat.history'
      ))).toBe(false);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps the startup draft separate from an existing main conversation', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayBySessionMock(app, {
        [MAIN_SESSION_KEY]: [[
          { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Previous task' } },
          { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Previous answer' } },
          { sessionUpdate: 'usage_update', used: 18_554, size: 1_048_576 },
        ]],
      });
      await installAcpPromptSuccessMock(app);
      const page = await openChat(app);
      const oldConversation = page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`);
      await expect(oldConversation).toBeVisible();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await expect(page.getByTestId('chat-composer-context-usage')).toHaveCount(0);
      await expect(page.getByTestId('chat-composer-input')).toBeEnabled();
      expect(await getRecordedAcpLoadSessionKeys(app)).toEqual([]);

      await page.getByTestId('chat-composer-input').fill('Start an independent task');
      await page.getByTestId('chat-composer-send').click();
      const newConversation = page.getByTestId(/^sidebar-session-agent:main:session-\d+$/);
      await expect(newConversation).toContainText('Start an independent task');
      const newSessionKey = (await newConversation.getAttribute('data-testid'))!.slice('sidebar-session-'.length);
      expect((await getRecordedAcpLoadSessionKeys(app))[0]).toBe(newSessionKey);
      expect(await getRecordedAcpLoadSessionKeys(app)).not.toContain(MAIN_SESSION_KEY);

      await oldConversation.click();
      await expect(page.getByTestId('acp-assistant-message')).toContainText('Previous answer');
      await expect(page.getByRole('progressbar', { name: '2% context used: 18.6 K / 1,048.6 K Tokens' })).toBeVisible();
      await expect(page.getByTestId('acp-chat-timeline')).not.toContainText('Start an independent task');
      expect((await getRecordedAcpLoadSessionKeys(app)).at(-1)).toBe(MAIN_SESSION_KEY);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('shows active ACP context usage only after the conversation has messages', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayMock(app, [{
        sessionUpdate: 'usage_update',
        used: 18_554,
        size: 1_048_576,
      }]);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('chat-composer-context-usage')).toHaveCount(0);

      await emitAcpSessionUpdates(app, [
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Hello' } },
        { sessionUpdate: 'usage_update', used: 25_000, size: 100_000 },
      ]);

      const indicator = page.getByRole('progressbar', { name: '25% context used: 25 K / 100 K Tokens' });
      await expect(indicator).toBeVisible({ timeout: 30_000 });
      await expect(indicator).toHaveAttribute('data-testid', 'chat-composer-context-usage');
      await expect(indicator).toHaveAttribute('aria-valuenow', '25');
      await expect(indicator).toHaveText('');
      await expect(indicator.locator('svg')).toHaveCSS('height', '20px');
      await expect(indicator).toHaveCSS('width', '20px');
      await expect(page.getByTestId('chat-composer-footer').getByTestId('chat-composer-context-usage')).toHaveCount(0);
      await expect(page.getByTestId('chat-composer-model-controls').getByTestId('chat-composer-context-usage')).toBeVisible();
      await expect(page.getByTestId('chat-composer-model-controls').locator(':scope > *').first()).toHaveAttribute('data-testid', 'chat-composer-context-usage');
      const indicatorBox = await indicator.boundingBox();
      const sendBox = await page.getByTestId('chat-composer-send').boundingBox();
      expect(indicatorBox).toBeTruthy();
      expect(sendBox).toBeTruthy();
      expect(indicatorBox!.x).toBeLessThan(sendBox!.x);
      expect(Math.abs(indicatorBox!.y + indicatorBox!.height / 2 - sendBox!.y - sendBox!.height / 2)).toBeLessThan(2);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await indicator.hover();
      await expect(page.getByRole('tooltip')).toHaveText('25% context used: 25 K / 100 K Tokens');
      await page.setViewportSize({ width: 900, height: 650 });
      await expect(indicator).toBeInViewport();
      await expect(page.getByTestId('chat-composer-send')).toBeInViewport();
    } finally {
      await closeElectronApp(app);
    }
  });

  test('plan indicator renders a live running session plan', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await emitAcpSessionUpdates(app, [{
        sessionUpdate: 'tool_call',
        toolCallId: 'live-session-plan',
        title: 'update_plan: plan current work',
        status: 'in_progress',
        rawInput: {
          plan: [
            { step: 'Inspect the current implementation', status: 'completed' },
            { step: 'Exercise the live plan indicator', status: 'in_progress' },
            { step: 'Verify the replay path', status: 'pending' },
          ],
        },
        content: [],
        locations: [],
      }]);

      const toggle = page.getByTestId('acp-session-plan-toggle');
      await expect(toggle).toBeVisible({ timeout: 30_000 });
       await expect(toggle).toHaveText('Todo items: 1 / 3');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByTestId('acp-session-plan-panel')).toHaveCount(0);
      await expect(toggle.locator('..').getByRole('button')).toHaveCount(1);
      const composerBox = await page.getByTestId('chat-composer-box').boundingBox();
      const toggleBox = await toggle.boundingBox();
      expect(composerBox).toBeTruthy();
      expect(toggleBox).toBeTruthy();
      expect(toggleBox!.x + toggleBox!.width).toBeGreaterThan(composerBox!.x + composerBox!.width - 100);
      expect(toggleBox!.y).toBeLessThan(composerBox!.y);

      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const panel = page.getByTestId('acp-session-plan-panel');
      await expect(panel).toHaveAttribute('data-state', 'open');
      await expect(panel).toHaveCSS('animation-name', 'clawx-floating-in');
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(toggle).toBeFocused();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await toggle.click();
      await expect(panel).toHaveCSS('animation-name', 'none');
      await page.getByTestId('chat-composer-input').click();
      await expect(panel).toHaveCount(0);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await toggle.click();
      const steps = panel.getByTestId('acp-session-plan-step');
      await expect(steps).toHaveCount(3);
      await expect(steps.nth(0)).toHaveText('Inspect the current implementation');
      await expect(steps.nth(1)).toHaveText('Exercise the live plan indicator');
      await expect(steps.nth(2)).toHaveText('Verify the replay path');
      await expect(steps.nth(1).locator('.lucide-circle-ellipsis')).toBeVisible();
      await expect(steps.nth(1).locator('.lucide-circle-ellipsis')).not.toHaveClass(/animate-spin/);
      await expect(steps.nth(1)).not.toHaveText(/Running|Pending|Completed/);
      await expect(toggle.locator('..').getByRole('button')).toHaveCount(1);
      await expect(panel.locator('button, a, input, select, textarea, [contenteditable="true"]')).toHaveCount(0);
      await expect(page.getByTestId('acp-tool-input-pre')).toContainText('Exercise the live plan indicator');
       const panelBox = await panel.boundingBox();
       const expandedComposerBox = await page.getByTestId('chat-composer-box').boundingBox();
       expect(panelBox).toBeTruthy();
       expect(expandedComposerBox).toBeTruthy();
       expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(toggleBox!.y);
       expect(panelBox!.y + panelBox!.height).toBeLessThan(expandedComposerBox!.y);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('session plan replay isolates session A through an A-to-B-to-A switch', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const sessionBKey = 'agent:main:session-plan-b';

    try {
      await installAcpChatMocks(app, undefined, [
        { key: MAIN_SESSION_KEY, displayName: 'session A', workspacePath: MAIN_WORKSPACE },
        { key: sessionBKey, displayName: 'session B', workspacePath: MAIN_WORKSPACE },
      ]);
      await installAcpLoadReplayBySessionMock(app, {
        [MAIN_SESSION_KEY]: [
          [{
            sessionUpdate: 'tool_call',
            toolCallId: 'session-a-plan',
            title: 'update_plan: session A',
            status: 'in_progress',
            rawInput: {
              plan: [
                { step: 'Keep session A isolated', status: 'completed' },
                { step: 'Restore session A from replay', status: 'in_progress' },
              ],
            },
            content: [],
            locations: [],
          }],
          [{
            sessionUpdate: 'tool_call',
            toolCallId: 'session-a-plan-return',
            title: 'update_plan: fresh session A',
            status: 'in_progress',
            rawInput: {
              plan: [
                { step: 'Load fresh session A replay', status: 'completed' },
                { step: 'Render structured session A response', status: 'in_progress' },
              ],
            },
            content: [],
            locations: [],
          }],
        ],
        [sessionBKey]: [[{
          sessionUpdate: 'tool_call',
          toolCallId: 'session-b-plan',
          title: 'update_plan: session B',
          status: 'in_progress',
          rawInput: {
            plan: [{ step: 'Keep session B separate', status: 'in_progress' }],
          },
          content: [],
          locations: [],
        }]],
      });

      const page = await openChat(app, MAIN_SESSION_KEY);
      const toggle = page.getByTestId('acp-session-plan-toggle');
      await expect(toggle).toBeVisible({ timeout: 30_000 });
       await expect(toggle).toHaveText('Todo items: 1 / 2');
      expect(await getRecordedAcpLoadSessionKeys(app)).toEqual([MAIN_SESSION_KEY]);

      await page.evaluate(() => {
        const flashes: string[] = [];
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if (!(node instanceof Element)) continue;
              const selector = '[data-testid="acp-chat-empty-state"]';
              if (node.matches(selector) || node.querySelector(selector)) flashes.push('greeting');
            }
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        Object.assign(window, { stopSessionFlashObserver: () => { observer.disconnect(); return flashes; } });
      });
      await page.getByTestId(`sidebar-session-${sessionBKey}`).click();
      await expect(toggle).toBeVisible({ timeout: 30_000 });
       await expect(toggle).toHaveText('Todo items: 0 / 1');
      expect(await getRecordedAcpLoadSessionKeys(app)).toEqual([MAIN_SESSION_KEY, sessionBKey]);
      await toggle.click();
      await expect(page.getByTestId('acp-session-plan-panel')).toContainText('Keep session B separate');

      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await expect(toggle).toBeVisible({ timeout: 30_000 });
       await expect(toggle).toHaveText('Todo items: 1 / 2');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByTestId('acp-session-plan-panel')).toHaveCount(0);
      await toggle.click();
      const returnedPanel = page.getByTestId('acp-session-plan-panel');
      const returnedSteps = returnedPanel.getByTestId('acp-session-plan-step');
      await expect(returnedSteps).toHaveCount(2);
      await expect(returnedSteps.nth(0)).toHaveText('Load fresh session A replay');
      await expect(returnedSteps.nth(1)).toHaveText('Render structured session A response');
      expect(await getRecordedAcpLoadSessionKeys(app)).toEqual([MAIN_SESSION_KEY, sessionBKey, MAIN_SESSION_KEY]);
      expect(await page.evaluate(() => (
        window as unknown as { stopSessionFlashObserver: () => string[] }
      ).stopSessionFlashObserver())).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('session plan replay restores a collapsed plan after renderer reload', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayBySessionMock(app, {
        [MAIN_SESSION_KEY]: [
          [{
            sessionUpdate: 'tool_call',
            toolCallId: 'reload-session-plan',
            title: 'update_plan: reload session plan',
            status: 'in_progress',
            rawInput: {
              plan: [
                { step: 'Load plan history again', status: 'completed' },
                { step: 'Restore collapsed state', status: 'in_progress' },
              ],
            },
            content: [],
            locations: [],
          }],
          [{
            sessionUpdate: 'tool_call',
            toolCallId: 'reload-session-plan-fresh',
            title: 'update_plan: fresh renderer reload',
            status: 'in_progress',
            rawInput: {
              plan: [
                { step: 'Load a fresh plan after renderer reload', status: 'pending' },
                { step: 'Consume new structured replay data', status: 'pending' },
              ],
            },
            content: [],
            locations: [],
          }],
        ],
      });

      const page = await openChat(app, MAIN_SESSION_KEY);
      const toggle = page.getByTestId('acp-session-plan-toggle');
      await expect(toggle).toBeVisible({ timeout: 30_000 });
      expect(await getRecordedAcpLoadSessionKeys(app)).toEqual([MAIN_SESSION_KEY]);
      await toggle.click();
      await expect(page.getByTestId('acp-session-plan-panel')).toBeVisible();

      await openChat(app, MAIN_SESSION_KEY);
      await expect(toggle).toBeVisible({ timeout: 30_000 });
       await expect(toggle).toHaveText('Todo items: 0 / 2');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByTestId('acp-session-plan-panel')).toHaveCount(0);
      await toggle.click();
      const reloadedPanel = page.getByTestId('acp-session-plan-panel');
      const reloadedSteps = reloadedPanel.getByTestId('acp-session-plan-step');
      await expect(reloadedSteps).toHaveCount(2);
      await expect(reloadedSteps.nth(0)).toHaveText('Load a fresh plan after renderer reload');
      await expect(reloadedSteps.nth(1)).toHaveText('Consume new structured replay data');
      expect(await getRecordedAcpLoadSessionKeys(app)).toEqual([MAIN_SESSION_KEY, MAIN_SESSION_KEY]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('folds completed activity under the duration and remembers Detailed reply display', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayMock(app, [
        {
          sessionUpdate: 'user_message_chunk',
          messageId: 'timed-history-user',
          content: { type: 'text', text: 'Measure this historical turn' },
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'timed-history-progress',
          content: { type: 'text', text: 'I will read the activity log.' },
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'timed-history-tool',
          title: 'Read the activity log',
          kind: 'read',
          status: 'completed',
        },
        {
          sessionUpdate: 'agent_thought_chunk',
          messageId: 'timed-history-thought',
          content: { type: 'text', text: 'Reviewing the last tool result.' },
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'timed-history-assistant',
          content: { type: 'text', text: 'Historical turn measured' },
        },
      ], [{
        normalizedUserText: 'Measure this historical turn',
        userOccurrenceFromTail: 1,
        durationMs: 6_400,
      }]);

      const page = await openChat(app, MAIN_SESSION_KEY);
      const turn = page.getByTestId('acp-assistant-turn');
      const duration = turn.getByTestId('acp-turn-duration');
      const separator = turn.getByTestId('acp-turn-duration-separator');
      const process = turn.getByTestId('acp-turn-process');
      const thought = turn.getByTestId('acp-thought-block');
      const tool = turn.getByTestId('acp-tool-call-card');
      const progress = turn.getByText('I will read the activity log.', { exact: true });
      const reply = turn.getByTestId('acp-assistant-message').filter({ hasText: 'Historical turn measured' });
      const toggle = turn.getByRole('button', { name: 'Took 6 sec', exact: true });
      await expect(reply.getByText('Historical turn measured', { exact: true })).toHaveCSS('font-size', '16px');
      await expect(duration).toHaveText('Took 6 sec');
      await expect(duration).toHaveCSS('font-size', '14px');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(separator).toHaveCSS('height', '1px');
      await expect(separator).toHaveCSS('margin-inline-start', '0px');
      await expect(process).toHaveCount(0);
      await expect(progress).toHaveCount(0);
      await expect(tool).toHaveCount(0);
      await expect(thought).toHaveCount(0);
      const restingColor = await toggle.evaluate((element) => getComputedStyle(element).color);
      const foregroundColor = await reply.evaluate((element) => getComputedStyle(element).color);
      expect(restingColor).not.toBe(foregroundColor);
      const expectDurationHover = async () => {
        // Recheck the pointer and both colors together as the theme transitions.
        await expect.poll(async () => {
          await toggle.hover();
          const color = await reply.evaluate((element) => getComputedStyle(element).color);
          return toggle.evaluate((element, expected) => (
            element.matches(':hover') && getComputedStyle(element).color === expected
          ), color);
        }).toBe(true);
        await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      };
      await expectDurationHover();
      await page.evaluate(() => document.documentElement.classList.toggle('dark'));
      await expect(reply).not.toHaveCSS('color', foregroundColor);
      await expectDurationHover();
      await page.evaluate(() => document.documentElement.classList.toggle('dark'));
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await turn.evaluate((element) => {
        element.addEventListener('transitionrun', (event) => {
          if (event.propertyName === 'grid-template-rows' && event.target instanceof HTMLElement
            && event.target.hasAttribute('data-animate-on-mount')) {
            element.setAttribute('data-process-transition-ran', 'true');
          }
        });
      });
      await toggle.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(turn).toHaveAttribute('data-process-transition-ran', 'true');
      await expect(process.getByText('I will read the activity log.', { exact: true })).toBeVisible();
      await expect(progress).toHaveCSS('font-size', '16px');
      await expect(process.getByTestId('acp-tool-call-card')).toBeVisible();
      await expect(process.getByTestId('acp-thought-block')).toContainText('Reviewing the last tool result.');
      await expect(thought).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(thought).toHaveCSS('border-left-width', '0px');
      const thoughtToggle = thought.getByRole('button', { name: 'Thought', exact: true });
      const thoughtDetails = thought.locator('.clawx-inline-disclosure');
      await expect(thoughtToggle).toHaveCSS('font-size', '14px');
      await expect(thoughtToggle).toHaveAttribute('aria-expanded', 'false');
      await expect(thoughtDetails).toHaveCSS('height', '0px');
      await thoughtToggle.click();
      await expect(thoughtToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(thoughtDetails).toBeVisible();
      await expect(thought.locator('p')).toHaveCSS('color', await thought.evaluate((el) => getComputedStyle(el).color));
      await thoughtToggle.press('Enter');
      await expect(thoughtDetails).toHaveCSS('height', '0px');
      await expect(process).toHaveCSS('border-left-width', '1px');
      await expect(separator).toHaveCSS('border-top-left-radius', '12px');
      await expect(separator).toHaveCSS('border-left-color', await process.evaluate(el => getComputedStyle(el).borderLeftColor));
      await expect(process).toHaveCSS('row-gap', '6px');
      const processMessage = process.getByTestId('acp-assistant-message');
      for (const side of ['top', 'bottom']) {
        await expect(processMessage).toHaveCSS(`margin-${side}`, '4px');
        await expect(reply).toHaveCSS(`margin-${side}`, '0px');
      }
      await expect.poll(async () => {
        const [toggleBounds, durationBounds, separatorBounds, processBounds, progressBounds, toolBounds, replyBounds] = await Promise.all([
          toggle.boundingBox(),
          duration.boundingBox(),
          separator.boundingBox(),
          process.boundingBox(),
          progress.boundingBox(),
          tool.boundingBox(),
          reply.boundingBox(),
        ]);
        return !!toggleBounds && !!durationBounds && !!separatorBounds && !!processBounds && !!progressBounds && !!toolBounds && !!replyBounds
          && durationBounds.x === toggleBounds.x && toggleBounds.x === replyBounds.x
          && separatorBounds.x === processBounds.x
          && separatorBounds.y + separatorBounds.height === processBounds.y
          && processBounds.x === replyBounds.x + 8
          && progressBounds.x > replyBounds.x && toolBounds.x > replyBounds.x
          && separatorBounds.x + separatorBounds.width === toggleBounds.x + toggleBounds.width
          && separatorBounds.width < replyBounds.width
          && separatorBounds.x + separatorBounds.width > durationBounds.x + durationBounds.width
          && toggleBounds.y + toggleBounds.height < separatorBounds.y
          && separatorBounds.y + separatorBounds.height < progressBounds.y
          && progressBounds.y < toolBounds.y && toolBounds.y < replyBounds.y;
      }).toBe(true);
      await toggle.click();
      await expect(process).toHaveCount(0);
      await expect(separator).toHaveCSS('height', '1px');
      await expect(separator).toHaveCSS('margin-inline-start', '0px');
      await expect(progress).toHaveCount(0);
      await expect(thought).toHaveCount(0);
      await expect(reply).toBeVisible();

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await toggle.click();
      await expect(process).toBeVisible();
      await expect(turn.locator('[data-animate-on-mount]')).toHaveCSS('transition-property', 'none');
      await toggle.click();
      await expect(process).toHaveCount(0);

      await navigateToSection(page, 'general');
      const display = page.getByRole('group', { name: 'Reply display' });
      const replyDisplayDescription = 'Heuristically folds content up to the last tool call; content you care about may also be hidden.';
      const concise = display.getByRole('button', { name: 'Concise', exact: true });
      await expect(page.getByText(replyDisplayDescription, { exact: true })).toHaveCount(0);
      await expect(concise).toHaveAttribute('aria-pressed', 'true');
      await concise.hover();
      await expect(page.getByRole('tooltip')).toHaveText(replyDisplayDescription);
      await expect(page.getByTestId('reply-display-help')).toHaveAttribute('data-side', 'top');
      await expect(concise).toHaveAccessibleDescription(replyDisplayDescription);
      const detailed = display.getByRole('button', { name: 'Detailed' });
      await detailed.click();
      await expect(page.getByRole('tooltip')).toBeHidden();
      await page.reload();
      await expect(detailed).toHaveAttribute('aria-pressed', 'true');
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await expect(progress).toBeVisible();
      await expect(progress).toHaveCSS('font-size', '16px');
      await expect(tool).toBeVisible();
      await expect(thought).toBeVisible();
      await expect(reply).toBeVisible();
      await expect(toggle).toHaveCount(0);
      await expect(process).toHaveCount(0);
      await page.setViewportSize({ width: 720, height: 800 });
      await page.evaluate(() => document.documentElement.classList.add('dark'));
      await expect(thoughtToggle).toHaveAttribute('aria-expanded', 'false');
      await thoughtToggle.click();
      await expect(thoughtDetails).toBeVisible();
      await expect.poll(() => thought.evaluate((el) => {
        const paragraph = el.querySelector('p');
        return paragraph && el.scrollWidth <= el.clientWidth
          && getComputedStyle(paragraph).color === getComputedStyle(el).color;
      })).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('renders the full restart-recovered historical duration', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayMock(app, [
        {
          sessionUpdate: 'user_message_chunk',
          messageId: 'restart-timed-user',
          content: { type: 'text', text: 'Continue this turn across a Gateway restart' },
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'restart-timed-assistant',
          content: { type: 'text', text: 'Recovered turn completed' },
        },
      ], [{
        normalizedUserText: 'Continue this turn across a Gateway restart',
        userOccurrenceFromTail: 1,
        durationMs: 280_564,
      }]);

      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByText('Recovered turn completed')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('acp-turn-duration')).toHaveText('Took 4 min 40 sec');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('reconciles a completed live turn to transcript timing', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const prompt = 'Keep this live duration stable';

    try {
      await installAcpChatMocks(app);
      await installAcpPromptTimingMock(app, {
        normalizedUserText: prompt,
        durationMs: 6_400,
      });
      await installAcpPromptDeferredMock(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.getByTestId('chat-composer-input').fill(prompt);
      await page.getByTestId('chat-composer-send').click();
      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'timed-live-tool',
          title: 'Read the live activity log',
          kind: 'read',
          status: 'completed',
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'timed-live-assistant',
          content: { type: 'text', text: 'Live turn measured' },
        },
      ]);

      await expect(page.getByText('Live turn measured')).toBeVisible();
      const tool = page.getByTestId('acp-tool-call-card');
      await expect(tool).toBeVisible();
      await expect(page.getByTestId('acp-turn-duration')).toContainText('elapsed');
      await resolveDeferredAcpPrompt(app);
      await expect(page.getByTestId('acp-turn-duration')).toHaveText('Took 6 sec');
      await expect(page.getByRole('button', { name: 'Took 6 sec', exact: true })).toHaveAttribute('aria-expanded', 'false');
      await expect(tool).toHaveCount(0);
      await expect(page.getByText('Live turn measured')).toBeVisible();
    } finally {
      await resolveDeferredAcpPrompt(app);
      await closeElectronApp(app);
    }
  });

  test('commits a long historical replay without exposing partial assistant text', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const paragraphChunks = Array.from({ length: 12 }, (_, index) => `Paragraph ${index + 1}.\n\n`);
    const sessionUpdates = [
      {
        sessionKey: MAIN_SESSION_KEY,
        generation: 1,
        historical: true,
        notification: {
          sessionId: MAIN_SESSION_KEY,
          update: {
            sessionUpdate: 'user_message_chunk',
            messageId: 'long-history-user',
            content: { type: 'text', text: 'Write a 12-paragraph article' },
          },
        },
      },
      ...paragraphChunks.map((text) => ({
        sessionKey: MAIN_SESSION_KEY,
        generation: 1,
        historical: true,
        notification: {
          sessionId: MAIN_SESSION_KEY,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: 'long-history-assistant',
            content: { type: 'text', text },
          },
        },
      })),
    ];

    try {
      await installAcpChatMocks(app, { success: true, generation: 1, sessionUpdates });
      const initialPage = await getStableWindow(app);
      await initialPage.addInitScript(() => {
        const observedLengths: number[] = [];
        Object.defineProperty(window, '__acpObservedAssistantLengths', {
          value: observedLengths,
          configurable: true,
        });
        const observer = new MutationObserver(() => {
          const assistant = document.querySelector('[data-testid="acp-assistant-message"]');
          const length = assistant?.textContent?.length ?? 0;
          if (length > 0 && observedLengths.at(-1) !== length) observedLengths.push(length);
        });
        const observe = () => {
          observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
        };
        if (document.documentElement) observe();
        else window.addEventListener('DOMContentLoaded', observe, { once: true });
      });

      const page = await openChat(app, MAIN_SESSION_KEY);
      const assistant = page.getByTestId('acp-assistant-message');
      await expect(assistant).toContainText('Paragraph 1.', { timeout: 30_000 });
      await expect(assistant).toContainText('Paragraph 12.');
      const finalLength = await assistant.evaluate((element) => element.textContent?.length ?? 0);
      const observedLengths = await page.evaluate(() => (
        (window as unknown as { __acpObservedAssistantLengths?: number[] }).__acpObservedAssistantLengths ?? []
      ));
      expect(observedLengths).toEqual([finalLength]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('renders ACP tool updates inline', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'user_message',
          messageId: 'inline-user',
          content: [{ type: 'text', text: 'Inspect the project files' }],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'read-package',
          title: 'read: path: package.json',
          status: 'completed',
          rawInput: {
            path: '/workspace/package.json',
            offset: 0,
            limit: 2_000,
          },
          content: [{ type: 'content', content: { type: 'text', text: 'Loaded package metadata' } }],
          locations: [],
        },
      ]);

      await expect(page.getByTestId('acp-chat-timeline')).toBeVisible({ timeout: 30_000 });
      const card = page.getByTestId('acp-tool-call-card');
      await expect(card).toBeVisible();
      await expect(card).toContainText('Read: path: package.json');
      await expect(card).toContainText('Loaded package metadata');
      await expect(card.getByTestId('acp-tool-input-pre')).toContainText('/workspace/package.json');
      const toolLabel = card.getByText('Tool', { exact: true });
      expect(await toolLabel.evaluate((element) => element.previousElementSibling?.classList.contains('lucide-wrench'))).toBe(true);
      expect(await toolLabel.evaluate((element) => element.nextElementSibling?.getAttribute('data-testid'))).toBe('acp-tool-icon-scan-text');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('shows optimistic user messages immediately and coalesces streamed assistant chunks', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpPromptSuccessMock(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.getByTestId('chat-composer-input').fill('Plan the migration');
      await page.getByTestId('chat-composer-send').click();

      await expect(page.getByTestId('acp-chat-timeline')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Plan the migration')).toBeVisible();
      const bubble = page.getByTestId('acp-user-message').getByText('Plan the migration').locator('..');
      await expect(bubble).toHaveCSS('background-color', 'rgb(225, 235, 254)');
      await expect(bubble).toHaveCSS('color', 'rgb(29, 34, 47)');
      await page.evaluate(() => document.documentElement.classList.add('dark'));
      await expect(bubble).toHaveCSS('background-color', 'rgb(40, 54, 77)');
      await expect(bubble).toHaveCSS('color', 'rgb(243, 245, 247)');
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'assistant-stream',
          content: { type: 'text', text: 'Streaming' },
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'assistant-stream',
          content: { type: 'text', text: ' response' },
        },
      ]);

      await expect(page.locator('.prose').filter({ hasText: 'Streaming response' })).toHaveCount(1);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('continues an ACP response while Chat is unmounted and shows the latest stream on return', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpPromptDeferredMock(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.getByTestId('chat-composer-input').fill('Keep working while I navigate');
      await page.getByTestId('chat-composer-send').click();
      await emitAcpSessionUpdates(app, [{
        sessionUpdate: 'agent_message_chunk',
        messageId: 'navigation-stream',
        content: { type: 'text', text: 'Before navigation. ' },
      }]);
      await expect(page.getByTestId('acp-assistant-message')).toContainText('Before navigation.');
      const duration = page.getByTestId('acp-turn-duration');
      await expect(duration).toContainText('elapsed');
      const beforeNavigationSeconds = Number.parseFloat((await duration.textContent()) ?? '0');

      await page.getByTestId('sidebar-nav-settings').click();
      await expect(page.getByTestId('settings-page')).toBeVisible();
      await page.waitForTimeout(1_100);
      await emitAcpSessionUpdates(app, [{
        sessionUpdate: 'agent_message_chunk',
        messageId: 'navigation-stream',
        content: { type: 'text', text: 'While away. ' },
      }]);

      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await expect(page.getByTestId('chat-page')).toBeVisible();
      await expect(page.getByTestId('acp-assistant-message')).toContainText('Before navigation. While away.');
      await expect(duration).toContainText('elapsed');
      expect(Number.parseFloat((await duration.textContent()) ?? '0')).toBeGreaterThan(beforeNavigationSeconds);
      await emitAcpSessionUpdates(app, [{
        sessionUpdate: 'agent_message_chunk',
        messageId: 'navigation-stream',
        content: { type: 'text', text: 'After return.' },
      }]);
      await expect(page.getByTestId('acp-assistant-message')).toContainText(
        'Before navigation. While away. After return.',
      );

      await resolveDeferredAcpPrompt(app);
      await expect(page.getByTestId('chat-composer-send')).toBeVisible();
      await expect(duration).toContainText('Took');
      const completedDuration = await duration.textContent();
      await page.waitForTimeout(1_100);
      await expect(duration).toHaveText(completedDuration ?? '');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps elapsed duration running after switching conversations and returning', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const prompt = 'Keep timing across conversations';
    const otherSessionKey = 'agent:main:session-duration-other';

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
        gatewayRpc: {
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [
                { key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE },
                { key: otherSessionKey, displayName: 'other', workspacePath: MAIN_WORKSPACE },
              ],
            },
          },
        },
        hostApi: {
          ...baseHostApiMocks(),
          [stableStringify(['chat', 'loadAcpSession', {
            sessionKey: otherSessionKey,
            workspaceRoot: MAIN_WORKSPACE,
            cwd: MAIN_WORKSPACE,
          }])]: { success: true, generation: 2 },
        },
        recordHostInvocations: true,
      });
      await installAcpPromptDeferredMock(app);
      await installAcpReactivationWithPartialTimingMock(app, prompt);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.getByTestId('chat-composer-input').fill(prompt);
      await page.getByTestId('chat-composer-send').click();
      await emitAcpSessionUpdates(app, [{
        sessionUpdate: 'agent_message_chunk',
        messageId: 'conversation-switch-stream',
        content: { type: 'text', text: 'Before switch. ' },
      }]);
      const duration = page.getByTestId('acp-turn-duration');
      await expect(duration).toContainText('elapsed');
      const beforeSwitchSeconds = Number.parseFloat((await duration.textContent()) ?? '0');

      await page.getByTestId(`sidebar-session-${otherSessionKey}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.waitForTimeout(1_100);
      await emitAcpSessionUpdates(app, [{
        sessionUpdate: 'agent_message_chunk',
        messageId: 'conversation-switch-stream',
        content: { type: 'text', text: 'While away.' },
      }]);

      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await expect(page.getByTestId('acp-assistant-message')).toContainText('Before switch. While away.');
      await expect(duration).toContainText('elapsed');
      const afterReturnSeconds = Number.parseFloat((await duration.textContent()) ?? '0');
      expect(afterReturnSeconds).toBeGreaterThan(beforeSwitchSeconds);

      await page.waitForTimeout(1_100);
      await expect(duration).toContainText('elapsed');
      expect(Number.parseFloat((await duration.textContent()) ?? '0')).toBeGreaterThan(afterReturnSeconds);
    } finally {
      await resolveDeferredAcpPrompt(app);
      await closeElectronApp(app);
    }
  });

  test('aligns assistant text with the transcript and copies it', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: (value: string) => {
              (window as unknown as { __acpCopiedText?: string }).__acpCopiedText = value;
              return Promise.resolve();
            },
          },
          configurable: true,
        });
      });

      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'agent_message',
          messageId: 'assistant-copy',
          content: [{ type: 'text', text: 'Copy this ACP answer' }],
        },
      ]);

      const assistantMessage = page.getByTestId('acp-assistant-message');
      await expect(assistantMessage).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('acp-assistant-avatar')).toHaveCount(0);
      const [timelineBounds, messageBounds] = await Promise.all([
        page.getByTestId('acp-chat-timeline').boundingBox(),
        assistantMessage.boundingBox(),
      ]);
      expect(messageBounds!.x).toBeCloseTo(timelineBounds!.x, 0);

      const copyButton = page.getByTestId('acp-assistant-copy');
      await expect(copyButton).toHaveCSS('opacity', '0');
      await assistantMessage.hover();
      await expect(copyButton).toHaveCSS('opacity', '1');
      await expect(copyButton).toHaveCSS('width', '24px');
      await expect(copyButton).toHaveCSS('height', '24px');
      await expect.poll(async () => {
        const [assistantBox, copyBox] = await Promise.all([
          assistantMessage.boundingBox(),
          copyButton.boundingBox(),
        ]);
        if (!assistantBox || !copyBox) return false;
        const gap = copyBox.y - assistantBox.y - assistantBox.height;
        return copyBox.x <= assistantBox.x + 8 && gap >= 0 && gap <= 8;
      }).toBe(true);
      await copyButton.click();

      await expect(copyButton).toHaveAttribute('aria-label', 'Copied');
      await expect.poll(() => page.evaluate(() => (window as unknown as { __acpCopiedText?: string }).__acpCopiedText)).toBe('Copy this ACP answer');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('preserves ACP tool output newlines and indentation', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      const output = 'line one\n  indented line\ncolumn_a\tcolumn_b\n' + 'long'.repeat(500);
      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'format-output',
          title: 'Inspect formatted output',
          status: 'in_progress',
          content: [{ type: 'content', content: { type: 'text', text: output } }],
          locations: [],
        },
      ]);

      const pre = page.getByTestId('acp-tool-output-pre');
      await expect(pre).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => pre.evaluate((element) => element.textContent)).toBe(output);
      await expect(pre).toHaveCSS('white-space', 'pre-wrap');
      expect(await pre.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await pre.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
      await expect(page.getByTestId('acp-tool-call-card').locator('dt')).toHaveText(['Output']);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps a shorter trailing assistant chunk after a tool call', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'assistant-turn',
          content: {
            type: 'text',
            text: 'I will inspect the generated report before answering.',
          },
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'read-grouped',
          title: 'Read grouped file',
          status: 'in_progress',
          content: [{ type: 'content', content: { type: 'text', text: 'grouped output' } }],
          locations: [],
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'assistant-turn',
          content: {
            type: 'text',
            text: 'Inspection complete. The generated report passed all validation checks.\n\n- Source: `report.txt`\n- Result: val',
          },
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'assistant-turn',
          content: {
            type: 'text',
            text: 'id\n- Package: `report.zip`',
          },
        },
      ]);

      await expect(page.getByTestId('acp-assistant-turn')).toHaveCount(1, { timeout: 30_000 });
      await expect(page.getByTestId('acp-assistant-copy')).toHaveCount(1);
      await expect(page.getByTestId('acp-tool-call-card')).toContainText('Read grouped file');
      await expect.poll(async () => await page.getByTestId('acp-tool-call-card').evaluate((element) => Boolean(element.closest('[data-testid="acp-assistant-turn"]')))).toBe(true);
      await expect(page.getByTestId('acp-assistant-turn')).toContainText('I will inspect the generated report');
      await expect(page.getByTestId('acp-assistant-turn')).toContainText('Inspection complete');
      await expect(page.getByTestId('acp-assistant-turn')).toContainText('Source: report.txt');
      await expect(page.getByTestId('acp-assistant-turn')).toContainText('Result: valid');
      await expect(page.getByTestId('acp-assistant-turn')).toContainText('Package: report.zip');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('hydrates a settled assistant reply atomically from ACP replay', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const prompt = 'How is the data service priced?';
    const streamedText = 'It is sold as an enterprise subscription and quoted';
    const replayedText = 'It is sold as an enterprise subscription and quoted per commodity, region, and seat.';

    try {
      await installAcpChatMocks(app);
      await installSettledAcpHydrationMock(app, { prompt, streamedText, replayedText });
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.getByTestId('chat-composer-input').fill(prompt);
      await page.getByTestId('chat-composer-send').click();

      await expect(page.getByTestId('acp-assistant-turn')).toContainText(streamedText, { timeout: 30_000 });
      await expect(page.getByTestId('acp-chat-empty-state')).toHaveCount(0);
      await expect(page.getByTestId('acp-assistant-turn')).toContainText(replayedText, { timeout: 30_000 });
      await expect(page.getByTestId('acp-assistant-turn')).not.toContainText(`${streamedText}${replayedText}`);
      await expect(page.getByTestId('acp-chat-empty-state')).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('auto-collapses completed tool cards and respects manual override', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'collapse-tool',
          title: 'Collapsible tool',
          status: 'in_progress',
          content: [{ type: 'content', content: { type: 'text', text: 'collapsible output' } }],
          locations: [],
        },
      ]);

      const card = page.getByTestId('acp-tool-call-card');
      await expect(card).toHaveAttribute('data-expanded', 'true', { timeout: 30_000 });

      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'collapse-tool',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'collapsible output' } }],
          locations: [],
        },
      ]);

      await expect(card).toHaveAttribute('data-expanded', 'false', { timeout: 30_000 });

      await page.getByTestId('acp-tool-toggle').click();
      await expect(card).toHaveAttribute('data-expanded', 'true');

      await emitAcpSessionUpdates(app, [
        {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'collapse-tool',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'collapsible output after override' } }],
          locations: [],
        },
      ]);

      await page.waitForTimeout(1_200);
      await expect(card).toHaveAttribute('data-expanded', 'true');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('renders ledger-style replayed ACP tool events as historical tool cards', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayMock(app, [
        {
          sessionUpdate: 'user_message',
          messageId: 'history-user',
          content: [{ type: 'text', text: 'Replay the tool call' }],
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'history-assistant-before',
          content: { type: 'text', text: 'Before the historical tool' },
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool',
          title: 'Historical tool',
          status: 'completed',
          rawInput: {
            command: 'command -v tvly && tvly search "US data center protests opposition residents recent approvals moratorium 2026"',
          },
          content: [{ type: 'content', content: { type: 'text', text: 'historical output' } }],
          locations: [],
        },
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'history-assistant-after',
          content: { type: 'text', text: 'After the historical tool' },
        },
      ]);

      const page = await openChat(app, MAIN_SESSION_KEY);

      await expect(page.getByTestId('acp-chat-timeline')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'View process', exact: true }).click();
      const card = page.getByTestId('acp-tool-call-card');
      await expect(card).toContainText('Historical tool');
      await expect(card).toHaveAttribute('data-expanded', 'false');
      await page.getByTestId('acp-tool-toggle').click();
      await expect(card).toHaveAttribute('data-expanded', 'true');
      await expect(card.getByTestId('acp-tool-input-pre')).toContainText(
        'US data center protests opposition residents recent approvals moratorium 2026',
      );
      await expect(card).toContainText('historical output');
      const turn = page.getByTestId('acp-assistant-turn');
      await expect(turn).toContainText('Before the historical tool');
      await expect(turn).toContainText('After the historical tool');
      const orderedParts = turn.locator('[data-testid="acp-assistant-message"], [data-testid="acp-tool-call-card"]');
      await expect(orderedParts).toHaveCount(3);
      await expect(orderedParts.nth(0)).toContainText('Before the historical tool');
      await expect(orderedParts.nth(1)).toContainText('Historical tool');
      await expect(orderedParts.nth(2)).toContainText('After the historical tool');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('shows replayed tool calls directly in Concise and keeps the group in Detailed', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const additionalTools = [
      { title: 'skills_read: name: weather', label: 'Load skill: name: weather', icon: 'book-open', input: { name: 'weather' } },
      { title: 'edit: path: weather.md', label: 'Edit file: path: weather.md', icon: 'file-pen-line', input: { path: 'weather.md' } },
      { title: 'web_search: query: weather', label: 'Search the web: query: weather', icon: 'search', input: { query: 'weather' } },
      { title: 'wait: id: sample', label: 'Wait for execution: id: sample', icon: 'hourglass', input: { id: 'sample' } },
      { title: 'tool_search: query: files', label: 'Search tools: query: files', icon: 'search-code', input: { query: 'files' } },
      { title: 'bash: pwd', label: 'Run command: pwd', icon: 'monitor-play' },
      { title: 'cron: action: list', label: 'Manage scheduled tasks: action: list', icon: 'calendar-clock', input: { action: 'list' } },
    ];

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayMock(app, [
        {
          sessionUpdate: 'user_message',
          messageId: 'history-user',
          content: [{ type: 'text', text: 'Check weather' }],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-1',
          title: 'update_plan: plan: [{"step":"Check weather"}]',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'plan updated' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-2',
          title: 'web_fetch: url: https://example.com/weather',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'fetch results' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-3',
          title: 'browser: action: navigate',
          status: 'failed',
          content: [{ type: 'content', content: { type: 'text', text: 'browser failed' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-4',
          title: 'exec: command: pwd',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: '/workspace' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-5',
          title: 'read: path: weather.txt',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'file contents' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-6',
          title: 'write: path: weather.md',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'weather report saved' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-7',
          title: 'sessions_spawn: task: Check weather',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'subagent started' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-8',
          title: 'memory_search: query: weather history',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'memory results' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-9',
          title: 'computer: action: screenshot',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'screenshot captured' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-code',
          title: 'exec: code: return 1 + 1',
          rawInput: { code: 'const total = 1 + 1;\nreturn total;' },
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: '2' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-tool-list',
          title: 'ls: path: /workspace',
          rawInput: { path: '/workspace' },
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'weather.md' } }],
          locations: [],
        },
        ...additionalTools.map(({ title, input }, index) => ({
          sessionUpdate: 'tool_call',
          toolCallId: `history-localized-tool-${index}`,
          title,
          rawInput: input,
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'Completed sample tool' } }],
          locations: [],
        })),
        {
          sessionUpdate: 'agent_message',
          messageId: 'history-assistant',
          content: [{ type: 'text', text: 'Hangzhou is cloudy today.' }],
        },
      ], [{
        normalizedUserText: 'Check weather',
        userOccurrenceFromTail: 1,
        durationMs: 12_000,
      }]);

      const page = await openChat(app, MAIN_SESSION_KEY);

      await expect(page.getByTestId('acp-chat-timeline')).toBeVisible({ timeout: 30_000 });
      const duration = page.getByRole('button', { name: 'Took 12 sec', exact: true });
      const process = page.getByTestId('acp-turn-process');
      const group = page.getByTestId('acp-tool-calls-group');
      const reply = page.getByText('Hangzhou is cloudy today.', { exact: true });
      await expect(reply).toBeVisible();
      await expect(page.getByTestId('acp-tool-call-card')).toHaveCount(0);
      const initialY = await duration.evaluate(el => el.getBoundingClientRect().top);
      await duration.click();
      await expect(group).toHaveCount(0);

      const processCards = process.getByTestId('acp-tool-call-card');
      await expect(processCards).toHaveCount(11 + additionalTools.length);
      await expect(page.getByTestId('chat-scroll-to-latest')).toBeVisible();
      await process.evaluate(async el => {
        const disclosure = el.closest('.clawx-inline-disclosure');
        if (disclosure) await Promise.all(disclosure.getAnimations().map(a => a.finished));
      });
      await expect(duration).toBeInViewport();
      expect(await duration.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(initialY, 0);
      await expect(processCards.first().getByText('Completed', { exact: true })).toHaveClass(/sr-only/);
      await expect(processCards.nth(0).getByRole('button', { name: 'Update plan', exact: true })).toBeVisible();
      await expect(processCards.nth(0).getByText('Update plan', { exact: true })).toHaveCSS('font-size', '14px');
      const fetchToggle = processCards.nth(1).getByRole('button', { name: 'Read web page', exact: true });
      await expect(fetchToggle).toHaveAttribute('aria-expanded', 'false');
      const fetchY = await fetchToggle.evaluate(el => el.getBoundingClientRect().top);
      await fetchToggle.click();
      await expect(processCards.nth(1).locator('dt')).toHaveText(['Input', 'Output']);
      await expect(processCards.nth(1).getByTestId('acp-tool-input-pre')).toBeVisible();
      await expect(processCards.nth(1).getByTestId('acp-tool-input-pre')).toHaveText('url: https://example.com/weather');
      expect(await fetchToggle.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(fetchY, 0);
      await fetchToggle.click();
      await expect(processCards.nth(2).getByText('Failed', { exact: true })).toBeVisible();
      const code = processCards.nth(9);
      const codeToggle = code.getByRole('button', { name: 'Run code', exact: true });
      await expect(codeToggle).toHaveAttribute('aria-expanded', 'false');
      await codeToggle.click();
      await expect(code.getByTestId('acp-tool-input-pre')).toBeVisible();
      await expect(code.getByTestId('acp-tool-input-pre')).toContainText('const total = 1 + 1;');
      await expect(code.getByTestId('acp-tool-output-pre')).toHaveText('2');
      await expect(process.getByRole('button', { name: 'Load skill · weather', exact: true })).toBeVisible();
      await expect(reply).toBeVisible();

      await navigateToSection(page, 'general');
      const display = page.getByRole('group', { name: 'Reply display' });
      await display.getByRole('button', { name: 'Detailed' }).click();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
      await expect(duration).toHaveCount(0);
      await expect(process).toHaveCount(0);
      await expect(group).toBeVisible();
      await expect(group).toHaveAttribute('data-collapsed', 'true');
      const groupSummary = 'Update plan, Read web page and more';
      await expect(group).toHaveText(groupSummary);
      await expect(group.locator('svg').first()).not.toHaveClass(/group-hover:translate-x-0\.5/);
      await expect(page.getByTestId('acp-tool-call-card')).toHaveCount(0);

      await expandAcpToolCallsGroup(page);
      await expect(group.getByTestId('acp-tool-calls-group-collapse')).toHaveText(groupSummary);
      await expect(page.getByTestId('acp-tool-call-card')).toHaveCount(11 + additionalTools.length);
      await expect(page.getByText('Update plan: plan: [{"step":"Check weather"}]', { exact: true })).toBeVisible();
      await expect(page.getByText('Read web page: url: https://example.com/weather', { exact: true })).toBeVisible();
      await expect(page.getByText('Control browser: action: navigate', { exact: true })).toBeVisible();
      await expect(page.getByText('Run command: command: pwd', { exact: true })).toBeVisible();
      await expect(page.getByText('Read: path: weather.txt', { exact: true })).toBeVisible();
      await expect(page.getByText('Write: path: weather.md', { exact: true })).toBeVisible();
      await expect(page.getByText('Spawn subagent: task: Check weather', { exact: true })).toBeVisible();
      await expect(page.getByText('Search memory: query: weather history', { exact: true })).toBeVisible();
      await expect(page.getByText('Control computer: action: screenshot', { exact: true })).toBeVisible();
      await expect(page.getByText('Run code: code: return 1 + 1', { exact: true })).toBeVisible();
      await expect(page.getByText('List files: path: /workspace', { exact: true })).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-list-checks')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-globe')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-square-mouse-pointer')).toBeVisible();
      const commandCard = group.getByTestId('acp-tool-call-card').filter({
        has: page.getByText('Run command: command: pwd', { exact: true }),
      });
      await expect(commandCard.getByTestId('acp-tool-icon-monitor-play')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-scan-text')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-save')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-bot')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-database')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-mouse-pointer-click')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-code-xml')).toBeVisible();
      await expect(page.getByTestId('acp-tool-icon-list-tree')).toBeVisible();
      for (const { label, icon } of additionalTools) {
        const header = page.getByText(label, { exact: true });
        const card = group.getByTestId('acp-tool-call-card').filter({ has: header });
        await expect(header).toBeVisible();
        await expect(card.getByTestId(`acp-tool-icon-${icon}`)).toBeVisible();
      }
      const skillCard = group.getByTestId('acp-tool-call-card').filter({
        has: page.getByText('Load skill: name: weather', { exact: true }),
      });
      await skillCard.getByTestId('acp-tool-toggle').click();
      await expect(skillCard.getByTestId('acp-tool-input-pre')).toContainText('"name": "weather"');
      const codeCard = page.getByTestId('acp-tool-call-card').filter({ hasText: 'Run code: code: return 1 + 1' });
      await expect(codeCard).toHaveAttribute('data-expanded', 'false');
      await codeCard.getByTestId('acp-tool-toggle').click();
      await expect(codeCard.getByTestId('acp-tool-input-pre')).toContainText('const total = 1 + 1;');
      await expect(page.getByTestId('acp-assistant-turn')).toContainText('Hangzhou is cloudy today.');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('hydrates historical image-generation completions from transcript history when ACP replay omits them', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
        gatewayRpc: {
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE }],
            },
          },
        },
        hostApi: {
          ...baseHostApiMocks(),
          [stableStringify(['sessions', 'history', { sessionKey: MAIN_SESSION_KEY, limit: 1000 }])]: {
            success: true,
            messages: [
              {
                id: 'transcript-image-start',
                role: 'toolresult',
                toolName: 'image_generate',
                toolCallId: 'history-image-tool',
                content: `Background task started for image generation (${IMAGE_TASK_ID})`,
                details: { taskId: IMAGE_TASK_ID },
              },
              {
                id: 'transcript-image-complete',
                role: 'assistant',
                content: `Here is the generated image.\nMEDIA:${GENERATED_IMAGE_PATH}`,
              },
            ],
          },
          [stableStringify(['files', 'resolveAttachment', {
            ref: {
              sessionKey: MAIN_SESSION_KEY,
              generation: 1,
              uri: GENERATED_IMAGE_PATH,
              transcriptMessageId: 'transcript-image-complete',
            },
            mimeType: 'image/png',
          }])]: {
            ok: true,
            identity: GENERATED_IMAGE_IDENTITY,
            displayName: 'generated-image.png',
            mimeType: 'image/png',
            size: 128,
            target: {
              kind: 'local',
              scope: 'openclaw-media',
              ref: {
                sessionKey: MAIN_SESSION_KEY,
                generation: 1,
                uri: GENERATED_IMAGE_PATH,
                transcriptMessageId: 'transcript-image-complete',
              },
            },
          },
          [stableStringify(['media', 'thumbnails', {
            paths: [{
              attachmentFileRef: {
                sessionKey: MAIN_SESSION_KEY,
                generation: 1,
                uri: GENERATED_IMAGE_PATH,
                transcriptMessageId: 'transcript-image-complete',
              },
              key: GENERATED_IMAGE_IDENTITY,
              mimeType: 'image/png',
            }],
          }])]: {
            [GENERATED_IMAGE_IDENTITY]: { preview: GENERATED_IMAGE_PREVIEW, fileSize: 128 },
          },
          [stableStringify(['media', 'saveImage', {
            base64: 'iVBORw0KGgo=',
            mimeType: 'image/png',
            defaultFileName: 'generated-image.png',
          }])]: {
            success: true,
            savedPath: '/tmp/generated-image.png',
          },
        },
      });
      await installMediaSaveRecorder(app);
      await installAcpLoadReplayMock(app, [
        {
          sessionUpdate: 'user_message',
          messageId: 'history-image-user',
          content: [{ type: 'text', text: 'Generate an image' }],
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'history-image-tool',
          title: 'Generate image',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: `Background task started for image generation (${IMAGE_TASK_ID})` } }],
          locations: [],
        },
      ]);

      const page = await openChat(app, MAIN_SESSION_KEY);
      await page.evaluate(() => {
        class TestClipboardItem {
          readonly items: Record<string, Blob>;
          constructor(items: Record<string, Blob>) {
            this.items = items;
          }
        }
        Object.defineProperty(window, 'ClipboardItem', { value: TestClipboardItem, configurable: true });
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            write: (items: unknown[]) => {
              const first = items[0] as { items?: Record<string, Blob> } | undefined;
              (window as unknown as { __imageClipboardTypes?: string[] }).__imageClipboardTypes = Object.keys(first?.items ?? {});
              return Promise.resolve();
            },
          },
          configurable: true,
        });
      });

      await expect(page.getByTestId('acp-chat-timeline')).toBeVisible({ timeout: 30_000 });
      const imagePart = page.getByTestId('acp-image-part');
      const image = imagePart.locator('img');
      await expect(image).toBeVisible();
      await expect(image).toHaveAttribute('src', GENERATED_IMAGE_PREVIEW);
      const process = page.getByRole('button', { name: 'View process', exact: true });
      await expect(process).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByTestId('acp-tool-call-card')).toHaveCount(0);
      await imagePart.hover();
      await expect(page.getByTestId('acp-image-copy')).toBeVisible();
      await expect(page.getByTestId('acp-image-save')).toBeVisible();

      await page.getByTestId('acp-image-copy').click();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __imageClipboardTypes?: string[] }).__imageClipboardTypes ?? [])).toEqual(['image/png']);

      await page.getByTestId('acp-image-save').click();
      await expect.poll(async () => await getRecordedMediaSaveImagePayloads(app)).toEqual([{
        base64: 'iVBORw0KGgo=',
        mimeType: 'image/png',
        defaultFileName: 'generated-image.png',
      }]);
      await process.click();
      await expect(page.getByTestId('acp-tool-call-card')).toContainText('Generate image');
    } finally {
      await closeElectronApp(app);
    }
  });

  test('does not synthesize tool cards for transcript fallback text replay', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpLoadReplayMock(app, [
        {
          sessionUpdate: 'user_message_chunk',
          content: { type: 'text', text: 'Old transcript prompt' },
        },
        {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'Transcript text mentions tool_call but has no structured tool event.' },
        },
      ]);

      const page = await openChat(app, MAIN_SESSION_KEY);

      await expect(page.getByTestId('acp-chat-timeline')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Transcript text mentions tool_call')).toBeVisible();
      await expect(page.getByTestId('acp-tool-call-card')).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('starts on a new empty chat instead of selecting a heartbeat-only ClawX session', async ({ launchElectronApp }) => {
    const now = 1711111111111;
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
        gatewayRpc: {
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [{
                key: MAIN_SESSION_KEY,
                displayName: 'ClawX',
                workspacePath: MAIN_WORKSPACE,
                lastMessagePreview: '[OpenClaw heartbeat poll]',
                updatedAt: new Date(now).toISOString(),
              }],
            },
          },
        },
        hostApi: baseHostApiMocks(),
      });
      await installAcpLoadRecorderMock(app);

      const page = await openChat(app);

      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`)).toHaveCount(0);
      await expect(page.getByText('[OpenClaw heartbeat poll]')).toHaveCount(0);
      expect(await getRecordedAcpLoadSessionKeys(app)).toEqual([]);

      await page.getByTestId('chat-composer-input').fill('Start a real conversation');
      await page.getByTestId('chat-composer-send').click();
      await expect.poll(async () => {
        const loadSessionKeys = await getRecordedAcpLoadSessionKeys(app);
        return loadSessionKeys.some((sessionKey) => /^agent:main:session-/.test(sessionKey));
      }, { timeout: 30_000 }).toBe(true);
      const loadSessionKeys = await getRecordedAcpLoadSessionKeys(app);
      expect(loadSessionKeys).not.toContain(MAIN_SESSION_KEY);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('shows the composer dot pulse and thinking label only while sending', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installAcpChatMocks(app);
      await installAcpPromptDeferredMock(app);
      const page = await openChat(app, MAIN_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('chat-composer-working-indicator')).toHaveCount(0);
      await expect(page.getByTestId('chat-composer-dot-pulse')).toHaveCount(0);

      await page.getByTestId('chat-composer-input').fill('Hold the send state');
      await page.getByTestId('chat-composer-send').click();

      await expect(page.getByTestId('chat-composer-working-indicator')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('chat-composer-working-indicator')).toContainText('Thinking…');
      await expect(page.getByTestId('chat-composer-dot-pulse')).toBeVisible();
      await expect(page.getByTestId('chat-composer-zoomies')).toHaveCount(0);

      await resolveDeferredAcpPrompt(app);
      await expect(page.getByTestId('chat-composer-working-indicator')).toHaveCount(0, { timeout: 30_000 });
      await expect(page.getByTestId('chat-composer-dot-pulse')).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps an empty conversation interactive after a recoverable ACP load failure', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
        gatewayRpc: {
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE, updatedAt: new Date().toISOString() }],
            },
          },
        },
        hostApi: baseHostApiMocks({
          success: false,
          error: "Error invoking remote method 'host:invoke': reply was never sent",
        }),
      });

      const page = await openChat(app, MAIN_SESSION_KEY);

      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('acp-error-banner')).toHaveCount(0);
      await expect(page.getByTestId('chat-composer-input')).toBeEnabled();
    } finally {
      await closeElectronApp(app);
    }
  });

  test('creates and sends the first prompt in a new task for the selected agent', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
        gatewayRpc: {
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [
                { key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE, updatedAt: new Date().toISOString() },
              ],
            },
          },
        },
        hostApi: {
          ...baseHostApiMocks(),
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: {
                success: true,
                agents: [
                  {
                    id: 'main',
                    name: 'main',
                    workspace: MAIN_WORKSPACE,
                    mainSessionKey: MAIN_SESSION_KEY,
                  },
                  {
                    id: 'reviewer',
                    name: 'reviewer',
                    workspace: REVIEWER_WORKSPACE,
                    mainSessionKey: REVIEWER_SESSION_KEY,
                    modelDisplay: 'mock-model',
                  },
                ],
              },
            },
          },
        },
      });
      await installTargetAgentRequestRecorder(app);

      const page = await openChat(app);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });

      await page.getByTestId('chat-composer-agent').click();
      await page.getByTestId('chat-agent-option-reviewer').click();
      await expect(page.getByTestId('chat-composer-agent')).toHaveText('reviewer');
      await page.getByTestId('chat-composer-input').fill('Hello reviewer');
      await page.getByTestId('chat-composer-send').click();

      await expect.poll(async () => {
        const requests = await getTargetAgentRequests(app);
        return requests.some((request) => request.action === 'sendAcpPrompt');
      }).toBe(true);

      const sent = (await getTargetAgentRequests(app)).find((request) => request.action === 'sendAcpPrompt')!;
      const sessionKey = String(sent.payload.sessionKey);
      expect(sessionKey).toMatch(/^agent:reviewer:session-\d+$/);
      const reviewerSessionRow = page.getByTestId(`sidebar-session-${sessionKey}`);
      await expect(reviewerSessionRow).toContainText('Hello reviewer');
      await expect(reviewerSessionRow).not.toContainText('ACP');

      await expect.poll(async () => {
        const requests = await getTargetAgentRequests(app);
        return requests.filter((request) => request.action === 'loadAcpSession').length;
      }).toBe(2);
      const requests = await getTargetAgentRequests(app);
      expect(requests.filter((request) => request.action === 'loadAcpSession')).toEqual([
        {
          action: 'loadAcpSession',
          payload: {
            sessionKey,
            workspaceRoot: REVIEWER_WORKSPACE,
            cwd: REVIEWER_WORKSPACE,
            createIfMissing: true,
          },
        },
        {
          action: 'loadAcpSession',
          payload: {
            sessionKey,
            workspaceRoot: REVIEWER_WORKSPACE,
            cwd: REVIEWER_WORKSPACE,
          },
        },
      ]);
      expect(requests.some((request) => (
        request.action === 'sendAcpPrompt'
        && request.payload.sessionKey === sessionKey
        && request.payload.cwd === REVIEWER_WORKSPACE
        && request.payload.message === 'Hello reviewer'
      ))).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps partial output and places a provider prompt failure after the interrupted turn', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const error = 'Internal error (-32603): Provider finish_reason: content_filter';
    const partialReply = 'The provider returned this partial result before filtering.';

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
        gatewayRpc: {
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [
                { key: MAIN_SESSION_KEY, displayName: 'main', workspacePath: MAIN_WORKSPACE, updatedAt: new Date().toISOString() },
                { key: REVIEWER_SESSION_KEY, displayName: 'reviewer', workspacePath: REVIEWER_WORKSPACE, updatedAt: new Date().toISOString() },
              ],
            },
          },
        },
        hostApi: {
          ...baseHostApiMocks(),
          [stableStringify(['chat', 'loadAcpSession', { sessionKey: REVIEWER_SESSION_KEY, workspaceRoot: REVIEWER_WORKSPACE, cwd: REVIEWER_WORKSPACE }])]: {
            success: true,
            generation: 1,
          },
          [stableStringify(['chat', 'loadAcpSession', { sessionKey: REVIEWER_SESSION_KEY, workspaceRoot: DEFAULT_WORKSPACE, cwd: DEFAULT_WORKSPACE }])]: {
            success: true,
            generation: 1,
          },
          [stableStringify(['sessions', 'summaries', { sessionKeys: [MAIN_SESSION_KEY, REVIEWER_SESSION_KEY] }])]: {
            summaries: [
              { sessionKey: MAIN_SESSION_KEY, workspacePath: MAIN_WORKSPACE },
              { sessionKey: REVIEWER_SESSION_KEY, workspacePath: REVIEWER_WORKSPACE },
            ],
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: {
                success: true,
                agents: [
                  {
                    id: 'main',
                    name: 'main',
                    workspace: MAIN_WORKSPACE,
                    mainSessionKey: MAIN_SESSION_KEY,
                  },
                  {
                    id: 'reviewer',
                    name: 'reviewer',
                    workspace: REVIEWER_WORKSPACE,
                    mainSessionKey: REVIEWER_SESSION_KEY,
                    modelDisplay: 'mock-model',
                  },
                ],
              },
            },
          },
        },
      });
      await installAcpPromptFailureMock(app, error, partialReply);

      const page = await openChat(app, REVIEWER_SESSION_KEY);
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('chat-composer-agent')).toHaveText('reviewer');
      await page.getByTestId('chat-composer-input').fill('Trigger send failure in reviewer chat');
      await page.getByTestId('chat-composer-send').click();

      const partialOutput = page.getByText(partialReply);
      const errorBanner = page.getByTestId('acp-error-banner');
      await expect(partialOutput).toBeVisible({ timeout: 30_000 });
      await expect(errorBanner).toBeVisible({ timeout: 30_000 });
      await expect(errorBanner).toContainText('Failed to send prompt');
      await expect(errorBanner).toContainText(error);
      await expect(page.locator('[data-testid="acp-chat-timeline"] + [data-testid="acp-error-banner"]')).toBeVisible();
    } finally {
      await closeElectronApp(app);
    }
  });

  test('explains an ACP reconnect timeout and displays its concrete protocol detail', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const detail = 'ACP did not reconnect to Gateway within 60s (-32000): authentication unavailable';
    try {
      await installAcpChatMocks(app);
      await installAcpPromptFailureMock(app, detail, undefined, 'ACP_GATEWAY_RECONNECT_TIMEOUT');
      const page = await openChat(app, MAIN_SESSION_KEY);
      await page.getByTestId('chat-composer-input').fill('Send immediately after Gateway restart');
      await page.getByTestId('chat-composer-send').click();
      const error = page.getByTestId('acp-error-banner');
      await expect(error).toBeVisible();
      await expect(error).toContainText('Timed out waiting for the conversation connection to recover. Please try again.');
      await expect(error).toContainText(detail);
      await expect(page.getByTestId('chat-composer-send')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('hides heartbeat-only ClawX sessions from the sidebar without hiding normal sessions', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const updatedAt = new Date().toISOString();

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789, pid: 12345 },
        gatewayRpc: {
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [
                {
                  key: 'agent:main:heartbeat',
                  displayName: 'ClawX',
                  lastMessagePreview: '[OpenClaw heartbeat poll]',
                  updatedAt,
                },
                {
                  key: 'agent:main:session-1710000000000',
                  displayName: 'ClawX',
                  derivedTitle: 'ClawX',
                  lastMessagePreview: 'Summarize the repository structure',
                  updatedAt,
                },
              ],
            },
          },
        },
        hostApi: baseHostApiMocks(),
      });

      const page = await openChat(app);

      await expect(page.getByTestId(defaultWorkspaceSessionGroupTestId())).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('sidebar-session-agent:main:heartbeat')).toHaveCount(0);
      await expect(page.getByTestId('sidebar-session-agent:main:session-1710000000000')).toBeVisible();
    } finally {
      await closeElectronApp(app);
    }
  });

});
