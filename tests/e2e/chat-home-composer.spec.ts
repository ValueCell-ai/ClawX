import { settleFloatingSurface } from './fixtures/floating-ui';
import { expectMenuSelection } from './fixtures/menu-selection';
import { closeElectronApp, expect, getStableWindow, installIpcMocks, test } from './fixtures/electron';

const skillNames = ['docx', 'xlsx', 'pptx', 'pdf', 'computer-use', 'skill-creator'];
// Long labels and an incomplete skill catalog exercise the narrow, disabled state.
const locale = { language: 'ru', heading: 'Что хотите сделать сегодня?', legacy: 'Встроенные и расширения', labels: ['Документы', 'Таблицы', 'Презентации', 'PDF', 'Управление ПК', 'Создание навыков'] };

test('home shortcuts preserve drafts and remain usable in narrow windows', async ({ launchElectronApp }) => {
  const app = await launchElectronApp({ skipSetup: true });
  try {
    const availableSkills = skillNames.filter(name => name !== 'pptx' && name !== 'computer-use');
    await installIpcMocks(app, {
      gatewayStatus: { state: 'running', gatewayReady: true, port: 18789 },
      gatewayRpc: { '["sessions.list",{}]': { success: true, result: { sessions: [] } } },
      hostApi: {
        '["/api/settings","GET"]': { language: locale.language, setupComplete: true, devModeUnlocked: true, theme: 'dark' },
        '["/api/agents","GET"]': {
          success: true,
          agents: [{ id: 'main', name: 'Main', workspace: '~/.openclaw/workspace', mainSessionKey: 'agent:main:main', modelRef: 'custom-alpha123/model-alpha' }],
          defaultAgentId: 'main', defaultModelRef: 'custom-alpha123/model-alpha',
        },
        '["/api/skills/quick-access","POST"]': {
          success: true,
          skills: [
            ...availableSkills.map(name => ({ name, description: `Original ${name} description`, source: 'openclaw', sourceLabel: 'OpenClaw', manifestPath: `/tmp/skills/${name}/SKILL.md`, baseDir: `/tmp/skills/${name}` })),
            { name: 'legacy-report', description: 'Original legacy description', source: 'legacy', sourceLabel: 'Legacy', manifestPath: '/tmp/legacy/report/SKILL.md', baseDir: '/tmp/legacy/report' },
            { name: 'workspace-note', description: '', source: 'workspace', sourceLabel: 'Workspace', manifestPath: '/tmp/workspace/note/SKILL.md', baseDir: '/tmp/workspace/note' },
          ],
        },
      },
    });
    await app.evaluate(async () => {
      const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
      type Request = { id: string; module: string; action: string; payload?: Record<string, unknown> };
      const original = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, request: Request) => Promise<unknown>> })._invokeHandlers.get('host:invoke')!;
      const prompts: unknown[] = [];
      let releaseSkills!: () => void;
      const skillsReady = new Promise<void>(resolve => { releaseSkills = resolve; });
      const skillGate = { requests: 0, release: () => releaseSkills() };
      (globalThis as unknown as { homeSkillGate: typeof skillGate }).homeSkillGate = skillGate;
      (globalThis as unknown as { homeTestPrompts: unknown[] }).homeTestPrompts = prompts;
      ipcMain.removeHandler('host:invoke');
      ipcMain.handle('host:invoke', async (event: unknown, request: Request) => {
        if (request.module === 'skills' && request.action === 'quickAccess') {
          skillGate.requests += 1;
          await skillsReady;
        }
        const respond = (data: unknown) => ({ id: request.id, ok: true, data });
        if (request.module === 'chat' && request.action === 'loadAcpSession') return respond({ success: true, generation: 1 });
        if (request.module === 'chat' && request.action === 'sendAcpPrompt') {
          prompts.push(request.payload);
          return respond({ success: true, stopReason: 'end_turn' });
        }
        if (request.module === 'providers' && request.action === 'accounts') {
          return respond(['alpha123', 'beta123'].map(id => ({ id, vendorId: 'custom', label: id, authMode: 'api_key', model: `model-${id === 'alpha123' ? 'alpha' : 'beta'}`, metadata: id === 'alpha123' ? { customModels: ['model-alpha', 'model-alpha-fast'] } : {}, enabled: true, baseUrl: 'http://localhost:1111/v1' })));
        }
        if (request.module === 'providers' && request.action === 'list') {
          return respond(['alpha123', 'beta123'].map(id => ({ id, type: 'custom', name: id, enabled: true, hasKey: true })));
        }
        if (request.module === 'providers' && request.action === 'accountKeyInfo') {
          return respond(['alpha123', 'beta123'].map(accountId => ({ accountId, hasKey: true })));
        }
        if (request.module === 'providers' && request.action === 'vendors') return respond([]);
        if (request.module === 'providers' && request.action === 'getDefaultAccount') return respond({ accountId: 'alpha123' });
        return original(event, request);
      });
    });
    const page = await getStableWindow(app);
    await page.reload();
    await page.getByTestId('sidebar-new-chat').click();
    const input = page.getByTestId('chat-composer-input');
    const heading = page.getByRole('heading', { name: locale.heading });
    await expect(heading).toBeVisible();
    await expect(input).toBeEnabled();
    for (const name of skillNames) {
      await expect(page.getByTestId(`chat-home-skill-${name}`)).toBeVisible();
      await expect(page.getByTestId(`chat-home-skill-${name}`)).toBeDisabled();
    }
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { homeSkillGate: { requests: number } }).homeSkillGate.requests)).toBeGreaterThan(0);
    await app.evaluate(() => (globalThis as unknown as { homeSkillGate: { release: () => void } }).homeSkillGate.release());
    await expect(page.getByTestId('chat-home-skill-docx')).toBeEnabled();
    await page.getByTestId('chat-composer-skill').click();
    const skillMenu = page.getByTestId('chat-skill-picker-menu');
    await settleFloatingSurface(skillMenu);
    const docxOption = page.getByTestId('chat-composer-skill-option-docx');
    const legacyOption = page.getByTestId('chat-composer-skill-option-legacy-report');
    const workspaceOption = page.getByTestId('chat-composer-skill-option-workspace-note');
    const docxDescription = docxOption.getByTestId('chat-composer-skill-option-docx-description');
    await expect(docxDescription).toHaveText('Original docx description');
    await expect(page.getByTestId('chat-composer-skill-option-workspace-note-description')).toHaveCount(0);
    const skillSearch = skillMenu.getByRole('combobox');
    await expect(skillSearch).toBeFocused();
    await expect(docxOption).toHaveAttribute('aria-selected', 'true');
    await skillSearch.press('ArrowUp');
    await expect(workspaceOption).toHaveAttribute('aria-selected', 'true');
    await expect(workspaceOption).toBeInViewport();
    await skillSearch.press('ArrowDown');
    await expect(docxOption).toHaveAttribute('aria-selected', 'true');
    await expect(docxOption.locator('[data-slot="menu-selection-indicator"]')).toBeVisible();
    await skillSearch.fill(locale.legacy);
    await expect(legacyOption).toBeVisible();
    await expect(docxOption).toHaveCount(0);
    await skillSearch.press('Escape');
    await expect(input).toBeFocused();
    await page.getByTestId('chat-composer-skill').click();
    await expect(skillSearch).toHaveValue('');
    await skillSearch.fill('docx');
    await skillSearch.press('Enter');
    await expect(page.getByTestId('chat-composer-skill-token')).toHaveText('/docx');
    await expect(input).toBeFocused();
    const requestsBeforeNewChat = await app.evaluate(() => (globalThis as unknown as { homeSkillGate: { requests: number } }).homeSkillGate.requests);
    // New drafts reuse the same resolved catalog, without another Host request.
    await page.getByTestId('sidebar-new-chat').click();
    await expect(page.getByTestId('chat-home-skill-docx')).toBeEnabled();
    expect(await app.evaluate(() => (globalThis as unknown as { homeSkillGate: { requests: number } }).homeSkillGate.requests)).toBe(requestsBeforeNewChat);
    for (const [index, name] of skillNames.entries()) {
      const shortcut = page.getByTestId(`chat-home-skill-${name}`);
      await expect(shortcut).toHaveText(locale.labels[index]);
      if (!availableSkills.includes(name)) { await expect(shortcut).toBeVisible(); await expect(shortcut).toBeDisabled(); continue; }
      // Shortcut focus/caret restoration runs in a frame. Finish it before
      // Playwright selects all text for the next fill operation.
      await input.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      await input.fill('Keep my draft');
      await shortcut.click();
      await expect(input).toHaveText(`/${name}  Keep my draft`);
      await expect(input).toBeFocused();
      await shortcut.click();
      await expect(input).toHaveText(`/${name}  Keep my draft`);
    }
    expect(await app.evaluate(() => (globalThis as unknown as { homeTestPrompts: unknown[] }).homeTestPrompts)).toEqual([]);
    const model = page.getByTestId('chat-model-picker-button');
    const voice = page.getByTestId('chat-composer-voice');
    await expect(model).toBeVisible();
    await expect(voice).toBeVisible();
    await page.getByTestId('chat-workspace-selector').click();
    await expect(page.getByTestId('chat-workspace-menu')).toBeVisible();
    await expectMenuSelection(page.getByTestId('chat-workspace-menu').locator('[aria-current="true"]'));
    await page.keyboard.press('Escape');
    await model.click();
    await expect(page.getByTestId('chat-model-picker-menu')).toBeVisible();
    const modelMenu = page.getByTestId('chat-model-picker-menu');
    await settleFloatingSurface(modelMenu);
    await expectMenuSelection(modelMenu.locator('[aria-current="true"]'));
    await page.keyboard.press('Escape');
    await expect(modelMenu).toHaveCount(0);
    // Narrow windows must retain the skill controls, model, dictation and footer.
    for (const width of [900, 700]) {
      await page.setViewportSize({ width, height: 650 });
      for (const name of skillNames) {
        await expect(page.getByTestId(`chat-home-skill-${name}`)).toBeInViewport();
      }
      await expect(page.getByTestId('chat-composer-send')).toBeInViewport();
      await expect(voice).toBeInViewport();
      await expect(page.getByTestId('chat-composer-footer')).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await model.click();
      await settleFloatingSurface(modelMenu);
      await expect(modelMenu).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(modelMenu).toHaveCount(0);
    }
    await input.fill('A test task');
    await page.getByTestId('chat-composer-send').click();
    await expect(page.getByTestId('acp-chat-empty-state')).toHaveCount(0);
    await expect(input).toHaveText('');
    await input.fill('Next draft');
    await expect(input).toHaveText('Next draft');
  } finally {
    await closeElectronApp(app);
  }
});
