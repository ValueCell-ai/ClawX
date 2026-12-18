import { closeElectronApp, expect, getStableWindow, test } from './fixtures/electron';

const alphaModelRef = 'custom-alpha123/model-alpha';
const betaModelRef = 'custom-beta5678/provider/model-beta';

test.describe('ClawX chat model picker', () => {
  test('keeps model selections independent across conversations and workspaces', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await app.evaluate(async ({ app: _app }, refs) => {
        const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');

        const reviewerKey = 'agent:reviewer:primary';
        const sessionModels = new Map<string, string>([[reviewerKey, refs.betaModelRef]]);
        const sessionLevels = new Map<string, string>();
        const profile = (modelRef?: string, selectedLevel?: string) => {
          const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
          const withLevels = (ids: string[], defaultLevel: string) => ({
            levels: ids.map(id => ({ id, label: id })), defaultLevel, selectedLevel,
          });
          if (modelRef?.endsWith('/gpt-6.3-astra')) return withLevels(efforts, 'medium');
          if (modelRef?.endsWith('/qwen4-max')) return withLevels(['off', 'low', 'high', 'xhigh', 'ultra'], 'high');
          if (modelRef?.endsWith('/deepseek-v4.1-flash-1017')) return withLevels(['off', 'minimal', ...efforts], 'off');
          return {
            levels: modelRef === refs.betaModelRef ? [{ id: 'high', label: 'on' }] : [
              { id: 'off', label: 'off' }, { id: 'high', label: 'high' }, { id: 'adaptive', label: 'adaptive' },
            ],
            defaultLevel: modelRef === refs.betaModelRef ? 'high' : 'off',
            selectedLevel,
          };
        };
        let freshMainSession: 'missing' | 'created' | null = null;
        const hostRequests: Array<{ path: string; method: string; body: unknown }> = [];
        const now = new Date().toISOString();
        let releaseProviderAccounts: (() => void) | undefined;
        const providerAccountsReady = new Promise<void>((resolve) => {
          releaseProviderAccounts = resolve;
        });
        const originalHostInvoke = (ipcMain as unknown as {
          _invokeHandlers?: Map<string, (event: unknown, request: unknown) => Promise<unknown>>;
        })._invokeHandlers?.get('host:invoke');
        const makeResponse = (id: unknown, data: unknown) => ({
          id: typeof id === 'string' ? id : undefined,
          ok: true,
          data,
        });

        const workspacePath = '/tmp/clawx-model-picker-workspace';
        const sessions = [
          { key: 'agent:main:main', displayName: 'First chat', workspacePath },
          { key: 'agent:main:sibling', displayName: 'Sibling chat', workspacePath },
          { key: 'agent:main:other', displayName: 'Other workspace chat', workspacePath: `${workspacePath}-other` },
          { key: reviewerKey, displayName: 'Reviewer chat', workspacePath },
        ];
        const agentsSnapshot = () => ({
          success: true,
          agents: [{
            id: 'main',
            name: 'Main',
            isDefault: true,
            modelDisplay: 'model-alpha',
            modelRef: refs.alphaModelRef,
            overrideModelRef: refs.alphaModelRef,
            inheritedModel: false,
            workspace: workspacePath,
            agentDir: '~/.openclaw/agents/main/agent',
            mainSessionKey: 'agent:main:main',
            channelTypes: [],
          }, {
            id: 'reviewer',
            name: 'Reviewer',
            modelDisplay: 'gpt-5.6',
            modelRef: 'openai/gpt-5.6',
            workspace: workspacePath,
            mainSessionKey: reviewerKey,
          }],
          defaultAgentId: 'main',
          defaultModelRef: refs.alphaModelRef,
          configuredChannelTypes: [],
          channelOwners: {},
          channelAccountOwners: {},
        });

        ipcMain.removeHandler('gateway:status');
        ipcMain.handle('gateway:status', async () => ({ state: 'running', port: 18789, pid: 12345 }));

        ipcMain.removeHandler('gateway:rpc');
        ipcMain.handle('gateway:rpc', async (_event: unknown, method: string, params: unknown) => {
          hostRequests.push({ path: `gateway:${method}`, method: 'RPC', body: params ?? null });
          if (method === 'sessions.list') {
            if (freshMainSession === 'missing') return { success: false, error: 'Session catalog not ready' };
            return { success: true, result: { sessions } };
          }
          return { success: true, result: {} };
        });

        ipcMain.removeHandler('host:invoke');
        ipcMain.handle('host:invoke', async (event: unknown, request: {
          id?: string;
          module?: string;
          action?: string;
          payload?: Record<string, unknown>;
        }) => {
          const body = request?.payload ?? null;
          hostRequests.push({
            path: `${request?.module ?? ''}:${request?.action ?? ''}`,
            method: 'HOST',
            body,
          });

          if (request?.module === 'gateway' && request.action === 'status') {
            return makeResponse(request.id, { state: 'running', port: 18789, pid: 12345, gatewayReady: true });
          }
          if (request?.module === 'settings' && request.action === 'getAll') {
            return makeResponse(request.id, {
              language: 'en',
              setupComplete: true,
              chatWorkspacePath: workspacePath,
              recentWorkspacePaths: [workspacePath],
            });
          }
          if (request?.module === 'files' && request.action === 'resolveWorkspaceContext') {
            const workspaceRoot = typeof body?.workspaceRoot === 'string' ? body.workspaceRoot.trim() : '';
            const executionCwd = typeof body?.executionCwd === 'string' ? body.executionCwd.trim() : '';
            if (!workspaceRoot || !executionCwd) {
              return makeResponse(request.id, { ok: false, error: 'outsideSandbox' });
            }
            return makeResponse(request.id, { ok: true, workspaceRoot, executionCwd });
          }
          if (request?.module === 'chat' && request.action === 'loadAcpSession') {
            return makeResponse(request.id, { success: true, generation: 1 });
          }
          if (request?.module === 'chat' && request.action === 'sendAcpPrompt') {
            return makeResponse(request.id, { success: true, generation: 1 });
          }
          if (request?.module === 'gateway' && request.action === 'rpc') {
            const method = typeof body?.method === 'string' ? body.method : '';
            const params = body?.params ?? null;
            hostRequests.push({ path: `gateway:${method}`, method: 'RPC', body: params });
            if (method === 'sessions.list') {
              if (freshMainSession === 'missing') return {
                id: request.id, ok: false, error: { code: 'INTERNAL', message: 'Session catalog not ready' },
              };
              return makeResponse(request.id, { sessions });
            }
            return makeResponse(request.id, {});
          }
          if (request?.module === 'agents' && request.action === 'list') {
            return makeResponse(request.id, agentsSnapshot());
          }
          if (request?.module === 'sessions' && request.action === 'getDraftThinking') {
            return makeResponse(request.id, profile(String(body?.modelRef)));
          }
          if (request?.module === 'sessions' && request.action === 'getModel') {
            if (freshMainSession === 'missing' && body?.sessionKey === 'agent:main:main') {
              return makeResponse(request.id, { modelRef: null, exists: false });
            }
            const key = String(body?.sessionKey);
            return makeResponse(request.id, {
              modelRef: sessionModels.get(key) ?? null, thinking: profile(sessionModels.get(key), sessionLevels.get(key)),
            });
          }
          if (request?.module === 'sessions' && request.action === 'setModel') {
            if ((globalThis as typeof globalThis & { __modelAdmissionPending?: boolean }).__modelAdmissionPending) {
              return { id: request.id, ok: false, error: {
                code: 'INTERNAL', message: 'Gateway is still preparing agents. Please wait before switching models.',
              } };
            }
            const key = String(body?.sessionKey);
            if (freshMainSession === 'missing' && key === 'agent:main:main') {
              if (!body?.createIfMissing) return {
                id: request.id, ok: false, error: { code: 'INTERNAL', message: 'Session no longer exists' },
              };
              freshMainSession = 'created';
            }
            if (typeof body?.modelRef === 'string') sessionModels.set(key, body.modelRef);
            else if (body?.modelRef === null) sessionModels.delete(key);
            if (typeof body?.thinkingLevel === 'string') sessionLevels.set(key, body.thinkingLevel);
            else if (body?.thinkingLevel === null) sessionLevels.delete(key);
            return makeResponse(request.id, {
              modelRef: sessionModels.get(key) ?? null, thinking: profile(sessionModels.get(key), sessionLevels.get(key)),
            });
          }
          if (request?.module === 'providers' && request.action === 'accounts') {
            await providerAccountsReady;
            return makeResponse(request.id, [
              {
                id: 'alpha1234',
                vendorId: 'custom',
                label: 'Alpha',
                authMode: 'api_key',
                baseUrl: 'http://127.0.0.1:1111/v1',
                model: 'model-alpha',
                metadata: { customModels: ['model-alpha', 'deepseek-v4.1-flash-1017', 'gpt-6.3-astra', 'qwen4-max'] },
                enabled: true,
                isDefault: true,
                createdAt: now,
                updatedAt: now,
              },
              {
                id: 'beta5678',
                vendorId: 'custom',
                label: 'Beta',
                authMode: 'api_key',
                baseUrl: 'http://127.0.0.1:2222/v1',
                model: refs.betaModelRef,
                enabled: true,
                isDefault: false,
                createdAt: now,
                updatedAt: now,
              },
              {
                id: 'openai-oauth',
                vendorId: 'openai',
                label: 'OpenAI',
                authMode: 'oauth_browser',
                model: 'openai/gpt-5.6',
                metadata: { customModels: ['gpt-5.5', 'openai/gpt-5.6'] },
                enabled: true,
                isDefault: false,
                createdAt: now,
                updatedAt: now,
              },
              {
                id: 'moonshot-api-key',
                vendorId: 'moonshot',
                label: 'Moonshot',
                authMode: 'api_key',
                model: 'moonshot/kimi-k2.7',
                metadata: { customModels: ['kimi-k2.6', 'moonshot/kimi-k2.7'] },
                enabled: true,
                isDefault: false,
                createdAt: now,
                updatedAt: now,
              },
            ]);
          }
          if (request?.module === 'providers' && request.action === 'list') {
            return makeResponse(request.id, [
              { id: 'alpha1234', type: 'custom', name: 'Alpha', enabled: true, hasKey: true, keyMasked: 'sk-***', createdAt: now, updatedAt: now },
              { id: 'beta5678', type: 'custom', name: 'Beta', enabled: true, hasKey: true, keyMasked: 'sk-***', createdAt: now, updatedAt: now },
            ]);
          }
          if (request?.module === 'providers' && request.action === 'accountKeyInfo') {
            return makeResponse(request.id, [
              { accountId: 'alpha1234', hasKey: true, keyMasked: 'sk-***' },
              { accountId: 'beta5678', hasKey: true, keyMasked: 'sk-***' },
              { accountId: 'moonshot-api-key', hasKey: true, keyMasked: 'sk-***' },
            ]);
          }
          if (request?.module === 'providers' && request.action === 'vendors') {
            return makeResponse(request.id, [
              { id: 'openai', name: 'OpenAI', supportedAuthModes: ['api_key', 'oauth_browser'] },
              { id: 'moonshot', name: 'Moonshot', supportedAuthModes: ['api_key'] },
            ]);
          }
          if (request?.module === 'providers' && request.action === 'getDefaultAccount') {
            return makeResponse(request.id, { accountId: 'alpha1234' });
          }

          return originalHostInvoke?.(event, request) ?? makeResponse(request?.id, {});
        });

        (globalThis as typeof globalThis & { __chatModelPickerRequests?: typeof hostRequests }).__chatModelPickerRequests = hostRequests;
        (globalThis as typeof globalThis & {
          __releaseChatModelProviders?: () => void;
        }).__releaseChatModelProviders = releaseProviderAccounts;
        (globalThis as typeof globalThis & {
          __prepareFreshMainSession?: () => void;
        }).__prepareFreshMainSession = () => {
          freshMainSession = 'missing';
          sessionModels.delete('agent:main:main');
          sessionLevels.delete('agent:main:main');
          hostRequests.length = 0;
        };
      }, { alphaModelRef, betaModelRef });

      const page = await getStableWindow(app);
      await page.reload();
      await expect(page.getByTestId('main-layout')).toBeVisible();
      await expect.poll(async () => app.evaluate(() => (
        (globalThis as typeof globalThis & {
          __chatModelPickerRequests?: Array<{ path: string }>;
        }).__chatModelPickerRequests?.some((request) => request.path === 'providers:accounts') ?? false
      ))).toBe(true);
      expect(await app.evaluate(() => (
        (globalThis as typeof globalThis & {
          __chatModelPickerRequests?: Array<{ path: string }>;
        }).__chatModelPickerRequests?.some((request) => request.path === 'agents:updateModel') ?? false
      ))).toBe(false);
      await app.evaluate(() => {
        (globalThis as typeof globalThis & {
          __releaseChatModelProviders?: () => void;
        }).__releaseChatModelProviders?.();
      });
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.webContents.send('gateway:status-changed', { state: 'running', port: 18789, pid: 12345, gatewayReady: true });
      });

      await page.getByTestId('sidebar-session-agent:main:main').click();
      await expect(page.getByTestId('chat-model-picker-button')).toHaveText(/model-alpha/);
      await expect(page.getByTestId('chat-model-picker-button')).not.toContainText('Alpha');
      await expect(page.getByTestId('chat-model-picker-current-icon')).toHaveAttribute('data-model-icon', 'fallback');
      await page.getByTestId('chat-model-picker-button').click();
      await expect(page.getByTestId('chat-model-picker-menu')).toBeVisible();
      await expect(page.getByTestId('chat-model-picker-follow-agent')).toHaveCount(0);
      await expect(page.getByTestId('chat-model-picker-menu')).not.toContainText('Follow Agent');
      const alphaOption = page.getByTestId('chat-model-picker-menu').getByRole('button', { name: 'model-alpha Alpha' });
      await expect(alphaOption).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('chat-model-picker-menu')).toContainText('provider/model-beta');
      await expect(page.getByTestId('chat-model-picker-menu')).toContainText('Beta');
      await expect(page.getByTestId('chat-model-picker-menu')).not.toContainText('provider/model-beta (Beta)');
      await expect(page.getByTestId('chat-model-picker-menu')).toContainText('gpt-5.6');
      await expect(page.getByTestId('chat-model-picker-menu')).not.toContainText('gpt-5.5');
      await expect(page.getByTestId('chat-model-picker-menu')).not.toContainText('openai/gpt-5.6');
      await expect(page.getByTestId('chat-model-picker-menu')).toContainText('kimi-k2.7');
      await expect(page.getByTestId('chat-model-picker-menu')).not.toContainText('kimi-k2.6');
      await expect(page.getByTestId('chat-model-picker-menu')).not.toContainText('moonshot/kimi-k2.7');
      const gptOption = page.getByTestId('chat-model-picker-menu').getByRole('button', { name: 'gpt-5.6 OpenAI' });
      await expect(gptOption.getByTestId('chat-model-picker-option-icon')).toHaveAttribute('data-model-icon', 'openai');
      const kimiOption = page.getByTestId('chat-model-picker-menu').getByRole('button', { name: 'kimi-k2.7 Moonshot' });
      await expect(kimiOption.getByTestId('chat-model-picker-option-icon')).toHaveAttribute('data-model-icon', 'kimi');
      // Selecting the effective default pins that concrete model to this session.
      await alphaOption.click();
      await expect.poll(() => app.evaluate((_electron, modelRef) => (
        (globalThis as typeof globalThis & {
          __chatModelPickerRequests?: Array<{ path: string; body: { sessionKey?: string; modelRef?: string | null } | null }>;
        }).__chatModelPickerRequests?.some((request) => request.path === 'sessions:setModel'
          && request.body?.sessionKey === 'agent:main:main'
          && request.body.modelRef === modelRef) ?? false
      ), alphaModelRef)).toBe(true);
      await expect(page.getByTestId('chat-model-picker-button')).toHaveText(/model-alpha/);
      await page.getByTestId('chat-model-picker-button').click();
      await expect(alphaOption).toHaveAttribute('aria-pressed', 'true');
      await app.evaluate(() => {
        (globalThis as typeof globalThis & { __modelAdmissionPending?: boolean }).__modelAdmissionPending = true;
      });
      await gptOption.click();
      await expect(page.getByText(/Failed to switch model:.*Gateway is still preparing agents/)).toBeVisible();
      await expect(page.getByTestId('chat-model-picker-button')).toHaveText(/model-alpha/);
      expect(await app.evaluate(() => (
        (globalThis as typeof globalThis & {
          __chatModelPickerRequests?: Array<{ path: string }>;
        }).__chatModelPickerRequests?.some((request) => request.path === 'agents:updateModel') ?? false
      ))).toBe(false);
      await app.evaluate(() => {
        (globalThis as typeof globalThis & { __modelAdmissionPending?: boolean }).__modelAdmissionPending = false;
      });
      await page.getByTestId('chat-model-picker-button').click();
      await expect(alphaOption).toHaveAttribute('aria-pressed', 'true');
      await expect(gptOption).toHaveAttribute('aria-pressed', 'false');
      await gptOption.click();
      await expect(page.getByTestId('chat-model-picker-button')).toHaveText(/gpt-5.6/);
      await expect(page.getByTestId('chat-model-picker-current-icon')).toHaveAttribute('data-model-icon', 'openai');
      const strength = page.getByRole('button', { name: 'Thinking strength' });
      const slider = page.getByRole('slider', { name: 'Thinking strength' });
      await test.step('offers the three Qwen4-Max efforts and switches back to off', async () => {
        await page.getByTestId('chat-model-picker-button').click();
        await page.getByTestId('chat-model-picker-menu').getByRole('button', { name: 'qwen4-max Alpha' }).click();
        await expect(strength).toHaveText(/High/);
        await strength.click();
        await expect(slider).toHaveAttribute('max', '4');
        await slider.press('Home');
        await expect(strength).toHaveText('Off');
        for (const label of ['Low', 'High', 'Extra high', 'Ultra']) {
          await slider.press('ArrowRight');
          await expect(strength).toHaveText(label);
        }
        await slider.press('Home');
        await expect(strength).toHaveText('Off');
        await page.keyboard.press('Escape');
      });
      await test.step('switches a DeepSeek Flash session from max to off', async () => {
        await page.getByTestId('chat-model-picker-button').click();
        await page.getByTestId('chat-model-picker-menu').getByRole('button', { name: 'deepseek-v4.1-flash-1017 Alpha' }).click();
        await strength.click();
        await expect(slider).toHaveAttribute('max', '7');
        await slider.press('End');
        await expect(strength).toHaveText('Ultra');
        await slider.press('ArrowLeft');
        await expect(strength).toHaveText('Max');
        await slider.press('Home');
        await expect(strength).toHaveText('Off');
        await page.keyboard.press('Escape');
      });
      await page.getByTestId('chat-model-picker-button').click();
      await page.getByTestId('chat-model-picker-menu').getByRole('button', { name: 'provider/model-beta Beta' }).click();
      await expect(page.getByTestId('chat-model-picker-button')).toHaveText(/provider\/model-beta/);
      await expect(page.getByTestId('chat-model-picker-button')).not.toContainText('Beta');
      await expect(page.getByTestId('chat-model-picker-current-icon')).toHaveAttribute('data-model-icon', 'fallback');

      await strength.click();
      await expect(slider).toHaveCount(0);
      await page.getByRole('button', { name: 'On', exact: true }).click();
      await expect(strength).toHaveText('On');
      await page.keyboard.press('Escape');

      const picker = page.getByTestId('chat-model-picker-button');
      for (const sibling of ['sibling', 'other']) {
        await page.getByTestId(`sidebar-session-agent:main:${sibling}`).click();
        await expect(picker).toHaveText(/model-alpha/);
        await picker.click();
        await expect(alphaOption).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('chat-model-picker-follow-agent')).toHaveCount(0);
        await picker.click();
      }
      await page.reload();
      await page.getByTestId('sidebar-session-agent:main:main').click();
      await expect(picker).toHaveText(/provider\/model-beta/);
      await picker.click();
      await expect(page.getByRole('button', { name: 'provider/model-beta Beta' })).toHaveAttribute('aria-pressed', 'true');
      await alphaOption.click();
      await expect(picker).toHaveText(/model-alpha/);

      await page.getByTestId('sidebar-new-chat').click();
      await picker.click();
      await expect(alphaOption).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('chat-model-picker-follow-agent')).toHaveCount(0);
      await gptOption.click();
      await expect(picker).toHaveText(/gpt-5.6/);
      await strength.click();
      await expect(slider).toHaveAttribute('max', '2');
      const track = await slider.boundingBox();
      if (!track) throw new Error('Thinking slider is not visible');
      const y = track.y + track.height / 2;
      await page.mouse.move(track.x + 8, y);
      await page.mouse.down();
      await page.mouse.move(track.x + track.width / 2, y, { steps: 5 });
      await expect(slider).toHaveAttribute('aria-valuetext', 'High');
      await expect(strength).toContainText('Default');
      await page.mouse.move(track.x + track.width - 8, y, { steps: 5 });
      await page.mouse.up();
      await expect(strength).toHaveText('Adaptive');
      await page.getByRole('button', { name: 'Default', exact: true }).click();
      await expect(strength).toContainText('Default');
      await slider.focus();
      await slider.press('End');
      await expect(strength).toHaveText('Adaptive');
      await page.keyboard.press('Escape');
      // Picking in an unsent draft must not create a Gateway conversation.
      expect(await app.evaluate(() => (
        (globalThis as typeof globalThis & {
          __chatModelPickerRequests?: Array<{ path: string; body: { createIfMissing?: boolean } | null }>;
        }).__chatModelPickerRequests?.some((r) => r.path === 'sessions:setModel' && r.body?.createIfMissing)
      ))).toBe(false);
      await page.locator('textarea').fill('Which model handles this first turn?');
      await page.getByTestId('chat-composer-send').click();
      await expect.poll(() => app.evaluate(() => (
        (globalThis as typeof globalThis & { __chatModelPickerRequests?: Array<{ path: string }> })
          .__chatModelPickerRequests?.some((r) => r.path === 'chat:sendAcpPrompt')
      ))).toBe(true);

      const requests = await app.evaluate(() => (
        (globalThis as typeof globalThis & { __chatModelPickerRequests?: Array<{ path: string; method: string; body: Record<string, unknown> | null }> }).__chatModelPickerRequests ?? []
      ));
      const firstPrompt = requests.findIndex((r) => r.path === 'chat:sendAcpPrompt');
      const draftKey = requests[firstPrompt].body?.sessionKey;
      expect(draftKey).toMatch(/^agent:main:session-/);
      expect(requests.slice(0, firstPrompt)).toContainEqual({
        path: 'sessions:setModel', method: 'HOST',
        body: { sessionKey: draftKey, modelRef: 'openai/gpt-5.6', thinkingLevel: 'adaptive', createIfMissing: true },
      });
      expect(requests).toContainEqual({
        path: 'sessions:setModel',
        method: 'HOST',
        body: { sessionKey: 'agent:main:main', modelRef: betaModelRef },
      });
      expect(requests).toContainEqual({
        path: 'sessions:setModel',
        method: 'HOST',
        body: { sessionKey: 'agent:main:main', modelRef: alphaModelRef },
      });
      expect(requests.some((request) => request.path === 'sessions:setModel' && request.body?.modelRef === null)).toBe(false);
      expect(requests.some((request) =>
        request.path === 'agents:updateModel'
        || request.path === '/api/gateway/restart'
        || request.path === '/api/gateway/start'
        || request.path === 'gateway:restart'
        || request.path === 'gateway:start'
        || request.path === 'gateway:config.patch'
      )).toBe(false);

      await test.step('selects a model for the mentioned conversation when sending from a local draft', async () => {
        await page.getByTestId('sidebar-new-chat').click();
        await picker.click();
        await kimiOption.click();
        await expect(picker).toHaveText(/kimi-k2.7/);

        const selectReviewer = async () => {
          await page.getByTestId('chat-composer-agent').click();
          await page.getByRole('button', { name: 'Reviewer gpt-5.6' }).click();
        };
        await selectReviewer();
        await expect(picker).toHaveText(/provider\/model-beta/);
        await picker.click();
        await expect(page.getByRole('button', { name: 'provider/model-beta Beta' })).toHaveAttribute('aria-pressed', 'true');
        await expect(gptOption).toHaveAttribute('aria-pressed', 'false');
        await expect(page.getByTestId('chat-model-picker-follow-agent')).toHaveCount(0);
        await gptOption.click();
        await expect(picker).toHaveText(/gpt-5.6/);
        await page.getByRole('button', { name: '@Reviewer', exact: true }).click();
        await expect(picker).toHaveText(/kimi-k2.7/);
        await selectReviewer();
        await expect(picker).toHaveText(/gpt-5.6/);
        await page.getByTestId('chat-composer-input').fill('Please review this change.');
        await page.getByTestId('chat-composer-send').click();

        const routedRequests = () => app.evaluate((_electron, since) => (
          (globalThis as typeof globalThis & {
            __chatModelPickerRequests?: Array<{ path: string; body: Record<string, unknown> | null }>;
          }).__chatModelPickerRequests?.slice(since) ?? []
        ), requests.length);
        await expect.poll(async () => (await routedRequests())
          .filter((r) => r.path === 'chat:sendAcpPrompt')
          .map((r) => r.body?.sessionKey)).toEqual(['agent:reviewer:primary']);
        const routed = await routedRequests();
        const promptIndex = routed.findIndex((r) => r.path === 'chat:sendAcpPrompt');
        expect(routed.filter((r) => r.path === 'sessions:setModel').map((r) => r.body)).toEqual([
          { sessionKey: 'agent:reviewer:primary', modelRef: 'openai/gpt-5.6' },
        ]);
        expect(routed.findIndex((r) => r.path === 'sessions:setModel')).toBeLessThan(promptIndex);
      });

      await test.step('keeps an automatically prepared first conversation as a draft until prompt dispatch', async () => {
        await app.evaluate(() => {
          (globalThis as typeof globalThis & { __prepareFreshMainSession?: () => void }).__prepareFreshMainSession?.();
        });
        await page.reload();
        const startupRequests = () => app.evaluate(() => (
          (globalThis as typeof globalThis & {
            __chatModelPickerRequests?: Array<{ path: string; body: Record<string, unknown> | null }>;
          }).__chatModelPickerRequests ?? []
        ));
        await expect.poll(async () => (await startupRequests()).some((request) => (
          request.path === 'chat:loadAcpSession'
          && request.body?.sessionKey === 'agent:main:main'
          && request.body?.createIfMissing === true
        ))).toBe(true);
        // Unsent local drafts stay out of the persisted conversation list.
        await expect(page.getByTestId('sidebar-session-agent:main:main')).toHaveCount(0);
        await expect(picker).toHaveText(/model-alpha/);
        await picker.click();
        await page.getByTestId('chat-model-picker-menu').getByRole('button', { name: 'gpt-6.3-astra Alpha' }).click();
        await expect(picker).toHaveText(/gpt-6.3-astra/);
        await strength.click();
        await expect(slider).toHaveAttribute('max', '5');
        await expect(slider).toHaveAttribute('aria-valuetext', /Medium/);
        await slider.press('End');
        await expect(strength).toHaveText('Ultra');
        await slider.press('ArrowLeft');
        await expect(strength).toHaveText('Max');
        await page.keyboard.press('Escape');
        expect((await startupRequests()).filter((request) => request.path === 'sessions:setModel')).toEqual([]);

        await page.getByTestId('chat-composer-input').fill('Use my selection for this first turn.');
        await page.getByTestId('chat-composer-send').click();
        await expect.poll(async () => (await startupRequests()).some((request) => request.path === 'chat:sendAcpPrompt')).toBe(true);
        const startup = await startupRequests();
        const firstPrompt = startup.findIndex((request) => request.path === 'chat:sendAcpPrompt');
        const modelWrite = startup.findIndex((request) => request.path === 'sessions:setModel');
        expect(modelWrite).toBeGreaterThanOrEqual(0);
        expect(modelWrite).toBeLessThan(firstPrompt);
        expect(startup[modelWrite].body).toEqual({
          sessionKey: 'agent:main:main', modelRef: 'custom-alpha123/gpt-6.3-astra', thinkingLevel: 'max', createIfMissing: true,
        });
        await page.reload();
        await expect(picker).toHaveText(/gpt-6.3-astra/);
        await expect(strength).toHaveText('Max');
      });

    } finally {
      await closeElectronApp(app);
    }
  });
});
