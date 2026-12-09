import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { I18N_RESOURCES } from '../../shared/i18n/resources';
import { settleFloatingSurface } from './fixtures/floating-ui';
import { navigateToSection } from './fixtures/navigation';
import { closeElectronApp, expect, getRecordedHostInvocations, getStableWindow, installIpcMocks, test } from './fixtures/electron';

for (const language of ['en', 'zh', 'ja', 'ru'] as const) {
  test(`assistant work style, shared reader and inline models in ${language}`, async ({ launchElectronApp }, testInfo) => {
    const app = await launchElectronApp({ skipSetup: true });
    const text = I18N_RESOURCES[language].agents;
    try {
      // Match the file service's write root on macOS (/var may alias /private/var).
      const userData = await realpath(await app.evaluate(({ app }) => app.getPath('userData')));
      await app.evaluate(({ app }, path) => app.setPath('userData', path), userData);
      const candidate = join(userData, 'assistant-fixture');
      await mkdir(candidate, { recursive: true });
      const root = await realpath(candidate);
      const originalStyle = '# Working style\n\nUse primary sources.\n\nPreserve all existing rules.';
      const plannerStyle = 'Plan the work clearly and keep track of open decisions.';
      for (const id of ['main', 'research', 'planner']) {
        await mkdir(join(root, id), { recursive: true });
        await writeFile(join(root, id, 'SOUL.md'), id === 'planner' ? plannerStyle : originalStyle);
        await writeFile(join(root, id, 'AGENTS.md'), '# Operating rules\n\nVerify important results.');
        await writeFile(join(root, id, 'USER.md'), '# User\n\nFixture preferences.');
        await writeFile(join(root, id, 'IDENTITY.md'), '# Identity\n\nFixture identity.');
        await writeFile(join(root, id, 'MEMORY.md'), '# Memory\n\nFixture memory belongs to this assistant.');
      }
      const modelA = 'custom-12345678/model-alpha';
      const modelB = 'custom-12345678/model-beta';
      const agent = (id: string, name: string) => ({ id, name, isDefault: id === 'main', workspace: join(root, id), agentDir: join(root, 'state', id), mainSessionKey: `agent:${id}:main`, modelDisplay: 'model-alpha', modelRef: modelA, overrideModelRef: null, inheritedModel: true, channelTypes: [] });
      const main = agent('main', 'Main Agent');
      const research = agent('research', 'Researcher');
      const planner = { ...agent('planner', 'Planner'), modelRef: modelB, overrideModelRef: modelB, modelDisplay: 'model-beta', inheritedModel: false };
      const snapshot = { success: true, agents: [main, research], defaultAgentId: 'main', defaultModelRef: modelA, configuredChannelTypes: [], channelOwners: {}, channelAccountOwners: {} };
      const modelSnapshot = { ...snapshot, agents: [{ ...main, modelRef: modelB, overrideModelRef: modelB, modelDisplay: 'model-beta', inheritedModel: false }, research] };
      const key = (module: string, action: string, payload: unknown = null) => JSON.stringify([module, action, payload]);
      await installIpcMocks(app, {
        gatewayStatus: { state: 'stopped', port: 18789 },
        recordHostInvocations: true,
        hostApi: {
          [key('settings', 'getAll')]: { language, theme: 'light', setupComplete: true, chatWorkspacePath: main.workspace },
          [key('agents', 'list')]: snapshot,
          [key('agents', 'updateModel', { id: 'main', modelRef: modelB })]: modelSnapshot,
          [key('agents', 'create', { name: 'Planner', inheritWorkspace: true, instructions: plannerStyle, modelRef: modelB })]: { ...modelSnapshot, agents: [...modelSnapshot.agents, planner] },
          [key('channels', 'accounts')]: { success: true, channels: [{ channelType: 'telegram', defaultAccountId: 'one', status: 'connected', accounts: [{ accountId: 'one', name: 'First', agentId: 'main' }, { accountId: 'two', name: 'Second', agentId: 'main' }, { accountId: 'three', name: 'Third', agentId: 'main' }] }] },
          [key('providers', 'accounts')]: [{ id: 'custom-12345678', vendorId: 'custom', label: 'Research Lab', authMode: 'local', enabled: true, model: 'model-alpha', metadata: { customModels: ['model-alpha', 'model-beta', 'gpt-5.5'] }, updatedAt: '2026-10-31' }],
          [key('providers', 'vendors')]: [{ id: 'custom', name: 'Custom' }],
          [key('providers', 'accountKeyInfo')]: [],
          [key('providers', 'getDefaultAccount')]: { accountId: 'custom-12345678' },
          [key('providers', 'list')]: [],
        },
      });
      const page = await getStableWindow(app);
      await page.reload();
      await navigateToSection(page, 'agents');
      const card = page.getByTestId('agent-card-main');
      await expect(card).not.toContainText('Use primary sources.');
      await expect(card.getByTestId('agent-model-icon-main')).toBeVisible();
      await expect(card).toContainText(/Research Lab\s*\/\s*model-alpha/);
      await expect(card).toContainText(text.settingsDialog.modelLabel);
      await expect(card).toContainText(text.detailTabs.directory);
      await expect(card).toContainText(text.profile.channelsTitle);
      await expect(card).toContainText('First');
      await expect(card).toContainText(text.card.moreAccounts.replace('{{count}}', '1'));
      await expect(card.locator('dd[title]')).toHaveCount(2);
      await expect(card.locator('dd[title]').last()).toHaveAttribute('title', /Third/);
      await expect(card.getByTestId('agent-details-button-main')).toBeVisible();
      await expect(card.getByTestId('agent-start-main')).toBeVisible();
      await expect(card.getByTestId('agent-start-main')).toHaveCSS('font-size', '14px');
      const manageButton = card.getByTestId('agent-details-button-main');
      const startButton = card.getByTestId('agent-start-main');
      for (const property of ['background-color', 'color', 'border-top-color', 'border-top-width', 'border-radius', 'height']) {
        const value = await manageButton.evaluate((button, property) => getComputedStyle(button).getPropertyValue(property), property);
        await expect(startButton).toHaveCSS(property, value);
      }
      const otherCard = page.getByTestId('agent-card-research');
      const mainBox = await card.boundingBox();
      const otherBox = await otherCard.boundingBox();
      expect(mainBox!.y).toBeCloseTo(otherBox!.y, 0);
      const mainTitle = await card.getByRole('heading', { level: 2 }).boundingBox();
      const otherTitle = await otherCard.getByRole('heading', { level: 2 }).boundingBox();
      expect(mainTitle!.y).toBeCloseTo(otherTitle!.y, 0);
      for (const action of ['details-button', 'start']) {
        const mainAction = await page.getByTestId(`agent-${action}-main`).boundingBox();
        const otherAction = await page.getByTestId(`agent-${action}-research`).boundingBox();
        expect(mainAction!.y).toBeCloseTo(otherAction!.y, 0);
        expect(mainBox!.y + mainBox!.height - mainAction!.y - mainAction!.height).toBeCloseTo(17, 0);
      }
      const more = page.getByTestId('agent-menu-research');
      await more.focus();
      await expect(more).toHaveCSS('opacity', '1');
      await more.press('Enter');
      await expect(page.getByTestId('agent-delete-research')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      const trigger = page.getByTestId('agent-manage-main');
      await trigger.click();
      const dialog = page.getByTestId('agent-detail-dialog');
      const detailContent = page.getByTestId('agent-detail-content');
      await expect(dialog).toBeVisible();
      await settleFloatingSurface(dialog);
      await expect(dialog.getByLabel(text.settingsDialog.nameLabel)).not.toHaveAttribute('readonly');
      await expect(dialog.getByLabel(text.settingsDialog.nameLabel)).toBeEnabled();
      await expect(dialog.getByTestId('agent-model-picker-button')).toContainText('model-alpha');
      await expect(dialog.getByTestId('agent-model-picker-button')).toContainText('Research Lab');
      await expect(dialog.getByTestId('agent-model-picker-button')).toContainText(/Research Lab\s*\/\s*model-alpha/);
      await expect(dialog.locator('#agent-model-ref')).toHaveCount(0);
      const nameBackground = await dialog.getByLabel(text.settingsDialog.nameLabel).evaluate(el => getComputedStyle(el).backgroundColor);
      await expect(dialog.getByTestId('agent-model-picker-button')).toHaveCSS('background-color', nameBackground);
      const nameColor = await dialog.getByLabel(text.settingsDialog.nameLabel).evaluate(el => getComputedStyle(el).color);
      await expect(dialog.getByText(main.workspace, { exact: true })).toHaveCSS('color', nameColor);
      const nameLabelStyle = await dialog.locator('label[for="agent-settings-name"]').evaluate(el => {
        const style = getComputedStyle(el);
        return { color: style.color, fontSize: style.fontSize, fontWeight: style.fontWeight };
      });
      for (const label of [dialog.locator('#agent-model-title'), dialog.getByRole('heading', { name: text.detailTabs.directory })]) {
        await expect(label).toHaveCSS('color', nameLabelStyle.color);
        await expect(label).toHaveCSS('font-size', nameLabelStyle.fontSize);
        await expect(label).toHaveCSS('font-weight', nameLabelStyle.fontWeight);
      }
      const nameLabelBox = await dialog.locator('label[for="agent-settings-name"]').boundingBox();
      const nameInputBox = await dialog.getByLabel(text.settingsDialog.nameLabel).boundingBox();
      const modelLabelBox = await dialog.locator('#agent-model-title').boundingBox();
      const modelInputBox = await dialog.getByTestId('agent-model-picker-button').boundingBox();
      expect(nameInputBox!.x).toBeGreaterThan(nameLabelBox!.x);
      expect(modelInputBox!.x).toBeCloseTo(nameInputBox!.x, 0);
      expect(modelLabelBox!.x).toBeCloseTo(nameLabelBox!.x, 0);
      await expect(dialog.getByTestId('agent-model-legacy-hint')).toBeVisible();
      await expect(dialog.getByTestId('agent-tab-overview')).toHaveAttribute('data-state', 'active');
      await expect(dialog.getByTestId('agent-tab-profile')).toBeVisible();
      const tabBounds = await Promise.all(['overview', 'profile'].map(tab => dialog.getByTestId(`agent-tab-${tab}`).boundingBox()));
      await expect(dialog.getByText('Use primary sources.', { exact: true })).not.toBeVisible();
      await expect(dialog.getByRole('heading', { name: text.profile.channelsTitle })).toBeVisible();
      await expect(dialog.getByText('Telegram · First')).toBeVisible();
      await expect(dialog.getByText('Telegram · Second')).toBeVisible();
      expect((await getRecordedHostInvocations(app)).filter(call => call.module === 'agents' && ['create', 'updateModel'].includes(call.action))).toHaveLength(0);
      await dialog.getByTestId('agent-tab-profile').click();
      for (const [index, tab] of ['overview', 'profile'].entries()) {
        expect(await dialog.getByTestId(`agent-tab-${tab}`).boundingBox()).toEqual(tabBounds[index]);
      }
      const files = dialog.getByRole('tree', { name: text.detailTabs.profile });
      const fileList = dialog.getByTestId('agent-file-list');
      const preview = dialog.getByTestId('agent-file-preview');
      const soul = files.getByRole('treeitem', { name: text.profile.viewFile.replace('{{file}}', 'SOUL.md'), exact: true });
      await expect(dialog).toHaveCSS('max-width', '768px');
      await expect(preview.getByTestId('file-preview-filename')).toHaveText('SOUL.md');
      await expect(preview).toContainText('Preserve all existing rules.');
      await expect(soul).toHaveAttribute('aria-selected', 'true');
      await expect(dialog.getByTestId('agent-file-reader')).toHaveCount(0);
      await expect(dialog.getByTestId('agent-files-refresh')).toHaveCount(0);
      const mainHeaderBox = await dialog.getByRole('heading', { name: main.name, exact: true }).locator('..').locator('..').boundingBox();
      const initialPreviewHeader = await preview.getByTestId('file-preview-header').boundingBox();
      expect(initialPreviewHeader!.y).toBeCloseTo(mainHeaderBox!.y + mainHeaderBox!.height, 0);
      await expect(dialog.getByTestId('agent-memory-folder')).toHaveCount(0);
      const emptyHeight = (await dialog.boundingBox())!.height;
      const noteNames = Array.from({ length: 60 }, (_, index) => {
        const date = new Date(Date.UTC(2026, 8, index + 1)).toISOString().slice(0, 10);
        return `${date}${index === 59 ? '-research-and-follow-up-with-a-long-filename' : ''}.md`;
      });
      await mkdir(join(main.workspace, 'memory'));
      await Promise.all(noteNames.map(fileName => writeFile(join(main.workspace, 'memory', fileName), `# Daily memory\n\nFixture daily note: ${fileName}`)));
      await dialog.getByTestId('agent-tab-overview').click();
      await dialog.getByTestId('agent-tab-profile').click();
      const folder = dialog.getByTestId('agent-memory-folder');
      await expect(folder.getByText('memory', { exact: true })).toBeVisible();
      await expect(dialog.getByTestId('agent-memory-count')).toHaveText(String(noteNames.length));
      await expect(folder).toHaveAttribute('aria-expanded', 'false');
      await folder.focus();
      await folder.press('ArrowRight');
      await expect(folder).toHaveAttribute('aria-expanded', 'true');
      const memoryList = dialog.getByTestId('agent-memory-list');
      await expect(memoryList.getByRole('treeitem')).toHaveCount(noteNames.length);
      await expect(memoryList.getByRole('treeitem').first()).toContainText(noteNames.at(-1)!);
      await expect(memoryList.getByRole('treeitem').last()).toContainText(noteNames[0]);
      await expect(memoryList.getByRole('treeitem').first()).toHaveAttribute('title', noteNames.at(-1)!);
      expect((await dialog.boundingBox())!.height).toBeCloseTo(emptyHeight, 0);
      expect(await fileList.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      expect(await detailContent.evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true);
      const treeBox = await dialog.getByTestId('agent-files-navigation').boundingBox();
      const previewBox = await preview.boundingBox();
      expect(treeBox!.x + treeBox!.width).toBeCloseTo(previewBox!.x, 0);
      await folder.press('End');
      const oldestNote = memoryList.getByRole('treeitem').last();
      await expect(oldestNote).toBeFocused();
      const noteScroll = await fileList.evaluate(element => element.scrollTop);
      await oldestNote.press('Enter');
      await expect(preview.getByTestId('file-preview-filename')).toHaveText(noteNames[0]);
      await expect(preview).toContainText(`Fixture daily note: ${noteNames[0]}`);
      expect(await fileList.evaluate(element => element.scrollTop)).toBe(noteScroll);
      await expect(dialog.getByTestId('agent-file-reader')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(1);
      if (language === 'ru') {
        const originalViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
        await page.setViewportSize({ width: 560, height: 650 });
        await page.evaluate(() => document.documentElement.classList.add('dark'));
        const back = dialog.getByTestId('agent-files-back');
        await expect(back).toBeVisible();
        await expect(files).toBeHidden();
        await back.click();
        await expect(files).toBeVisible();
        await expect(oldestNote).toBeFocused();
        await expect(preview).toBeHidden();
        const narrowScroll = await fileList.evaluate(element => element.scrollTop);
        await page.screenshot({ path: testInfo.outputPath('assistant-file-tree-narrow-dark.png'), animations: 'disabled' });
        await oldestNote.click();
        await expect(preview).toBeVisible();
        await expect(files).toBeHidden();
        await expect(preview.getByTestId('file-preview-filename')).toHaveText(noteNames[0]);
        await expect(back).toBeInViewport();
        await expect(dialog.locator('footer')).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath('assistant-file-preview-narrow-dark.png'), animations: 'disabled' });
        await back.click();
        expect(await fileList.evaluate(element => element.scrollTop)).toBe(narrowScroll);
        await page.setViewportSize(originalViewport);
        await page.evaluate(() => document.documentElement.classList.remove('dark'));
      }
      await soul.click();
      await expect(preview.getByTestId('file-preview-filename')).toHaveText('SOUL.md');
      await expect(preview.getByRole('button', { name: text.profile.editStyle })).toHaveCSS('border-top-width', '1px');
      const memory = files.getByRole('treeitem', { name: text.profile.viewFile.replace('{{file}}', 'MEMORY.md'), exact: true });
      await memory.click();
      await expect(preview.getByTestId('file-preview-filename')).toHaveText('MEMORY.md');
      await expect(preview).toContainText('Fixture memory belongs to this assistant.');
      await preview.getByTestId('file-preview-actions').click();
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(dialog).toBeVisible();
      await expect(preview.getByTestId('file-preview-filename')).toHaveText('MEMORY.md');
      await page.screenshot({ path: testInfo.outputPath(`assistant-file-tree-${language}.png`), animations: 'disabled' });
      await dialog.getByTestId('agent-tab-overview').click();
      for (const [index, tab] of ['overview', 'profile'].entries()) {
        expect(await dialog.getByTestId(`agent-tab-${tab}`).boundingBox()).toEqual(tabBounds[index]);
      }
      const modelSelect = dialog.getByTestId('agent-model-picker-button');
      await modelSelect.click();
      const modelMenu = page.getByTestId('agent-model-picker-menu');
      await expect(modelMenu).toHaveCSS('animation-name', 'clawx-floating-in');
      await settleFloatingSurface(modelMenu);
      expect(await modelMenu.evaluate(element => !!element.closest('[data-testid="agent-detail-dialog"]'))).toBe(true);
      const modelList = modelMenu.locator('.clawx-scroll-fade');
      await modelList.evaluate(element => { element.style.maxHeight = '50px'; element.scrollTop = 0; });
      await modelList.hover();
      await page.mouse.wheel(0, 120);
      await expect.poll(() => modelList.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await modelList.evaluate(element => { element.style.maxHeight = ''; element.scrollTop = 0; });
      await expect(modelMenu.getByRole('group', { name: 'Research Lab', exact: true })).toBeVisible();
      await expect(modelMenu.getByRole('menuitemradio')).toHaveText(['model-alpha', 'model-beta', 'gpt-5.5']);
      await expect(modelMenu.getByRole('menuitemradio', { name: 'gpt-5.5', exact: true }).getByTestId('agent-model-picker-option-icon')).toHaveAttribute('data-model-icon', 'openai');
      expect((await modelMenu.getByRole('menuitemradio').first().boundingBox())!.height).toBe(28);
      const triggerId = await modelSelect.getAttribute('id');
      expect(triggerId).toBeTruthy();
      await expect(modelMenu).toHaveAttribute('aria-labelledby', triggerId!);
      await page.keyboard.press('Escape');
      await expect(modelMenu).toHaveCount(0);
      await expect(modelSelect).toBeFocused();
      expect((await getRecordedHostInvocations(app)).filter(call => call.module === 'agents' && call.action === 'updateModel')).toHaveLength(0);
      await modelSelect.press('ArrowDown');
      await settleFloatingSurface(modelMenu);
      await page.keyboard.press('End');
      await expect(modelMenu.getByRole('menuitemradio', { name: 'gpt-5.5', exact: true })).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(modelMenu.getByRole('menuitemradio', { name: 'model-beta', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(modelMenu).toHaveCount(0);
      await expect(modelSelect).toContainText('model-beta');
      await expect(modelSelect).toBeFocused();
      await expect(dialog.getByTestId('agent-model-legacy-hint')).toHaveCount(0);
      expect((await getRecordedHostInvocations(app)).filter(call => call.module === 'agents' && call.action === 'updateModel')).toHaveLength(0);
      await expect(dialog.getByTestId('agent-overview-save')).toBeEnabled();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(dialog.getByTestId('agent-tab-capabilities')).toHaveCount(0);
      await dialog.getByTestId('agent-tab-profile').click();
      await soul.click();
      const fileHeader = preview.getByTestId('file-preview-header');
      const originalHeader = await fileHeader.elementHandle();
      const originalTitle = await fileHeader.getByRole('heading').getAttribute('aria-description');
      const originalHeaderBox = await fileHeader.boundingBox();
      const bodyBox = await preview.getByTestId('file-preview-content').boundingBox();
      const previewInsets = await preview.locator('.clawx-markdown-preview').evaluate(element => ({ left: parseFloat(getComputedStyle(element).paddingLeft), top: parseFloat(getComputedStyle(element).paddingTop) }));
      await expect(dialog.getByRole('button', { name: text.profile.editStyle, exact: true })).toHaveCSS('font-size', '14px');
      await dialog.getByRole('button', { name: text.profile.editStyle, exact: true }).click();
      const editor = dialog.getByTestId('agent-style-editor');
      await expect(editor).toHaveAccessibleName(`${text.profile.workStyle} · SOUL.md`);
      await expect(editor).toHaveValue(originalStyle);
      expect(await fileHeader.evaluate((element, original) => element === original, originalHeader)).toBe(true);
      await expect(fileHeader.getByRole('heading')).toHaveAttribute('aria-description', originalTitle!);
      const editingHeaderBox = await fileHeader.boundingBox();
      const editorBox = await editor.boundingBox();
      expect(editingHeaderBox!.y).toBeCloseTo(originalHeaderBox!.y, 0);
      expect(editingHeaderBox!.height).toBeCloseTo(originalHeaderBox!.height, 0);
      expect(editorBox!.x - bodyBox!.x).toBeCloseTo(previewInsets.left, 0);
      expect(editorBox!.y - bodyBox!.y).toBeCloseTo(previewInsets.top, 0);
      const updatedStyle = '# Working style\n\nInvestigate carefully.\n\nPreserve all existing rules.';
      await editor.fill(updatedStyle);
      await files.getByRole('treeitem', { name: text.profile.viewFile.replace('{{file}}', 'AGENTS.md'), exact: true }).click();
      await expect(editor).toHaveCount(0);
      await expect(dialog.getByTestId('agent-tab-profile')).toHaveAttribute('data-state', 'active');
      await soul.click();
      await expect(editor).toHaveValue(updatedStyle);
      await dialog.getByTestId('agent-tab-overview').click();
      await expect(editor).toBeHidden();
      await dialog.getByTestId('agent-tab-profile').click();
      await expect(editor).toHaveValue(updatedStyle);
      if (language === 'en') {
        await writeFile(join(main.workspace, 'SOUL.md'), 'Changed by another editor');
        await dialog.getByRole('button', { name: I18N_RESOURCES[language].common.actions.save, exact: true }).click();
        await expect(editor).toHaveValue(updatedStyle);
        await expect(dialog.getByRole('button', { name: text.profile.reloadStyle, exact: true })).toBeVisible();
        expect(await readFile(join(main.workspace, 'SOUL.md'), 'utf8')).toBe('Changed by another editor');
        await dialog.getByRole('button', { name: text.profile.reloadStyle, exact: true }).click();
        await expect(editor).toHaveValue('Changed by another editor');
        await editor.fill(updatedStyle);
      }
      await dialog.getByRole('button', { name: I18N_RESOURCES[language].common.actions.save, exact: true }).click();
      await expect(editor).toHaveCount(0);
      expect(await readFile(join(main.workspace, 'SOUL.md'), 'utf8')).toBe(updatedStyle);
      await expect(preview).toContainText('Investigate carefully.');
      if (language === 'ru') {
        await page.setViewportSize({ width: 960, height: 650 });
        await page.evaluate(() => document.documentElement.classList.add('dark'));
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const bounds = await dialog.boundingBox();
        expect(bounds!.height).toBeLessThanOrEqual(650 * 0.85 + 1);
      }
      await page.screenshot({ path: testInfo.outputPath(`assistant-details-${language}.png`), animations: 'disabled' });
      await dialog.getByTestId('agent-tab-overview').click();
      await expect(modelSelect).toContainText('model-beta');
      await dialog.getByTestId('agent-overview-save').click();
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      expect((await getRecordedHostInvocations(app)).some(call => call.module === 'agents' && call.action === 'updateModel' && call.payload?.modelRef === modelB)).toBe(true);
      await expect(card).not.toContainText('Investigate carefully.');
      await page.getByTestId('agents-add-button').click();
      const create = page.getByTestId('add-agent-dialog');
      await expect(create).toHaveCSS('max-width', '576px');
      await expect(create).not.toHaveAttribute('aria-describedby');
      await expect(create.locator('p')).toHaveCount(0);
      await expect(create.getByRole('switch', { name: text.createDialog.inheritWorkspaceLabel })).toBeVisible();
      await expect(create.getByText(text.createDialog.instructionsHint)).toHaveCount(0);
      await expect(create.getByText(text.createDialog.boundaryHint)).toHaveCount(0);
      await expect(create.locator('footer')).toBeVisible();
      await expect(create.locator('footer button[type=submit]')).toHaveAttribute('form', 'create-agent-form');
      await create.getByLabel(text.createDialog.nameLabel, { exact: true }).fill('Planner');
      await create.getByTestId('agent-create-instructions').fill(plannerStyle);
      const createModel = create.getByTestId('agent-create-model-picker-button');
      await expect(createModel).toContainText('model-beta');
      await expect(createModel).toContainText('Research Lab');
      await expect(createModel).toContainText(/Research Lab\s*\/\s*model-beta/);
      await createModel.click();
      const createMenu = page.getByTestId('agent-create-model-picker-menu');
      expect(await createMenu.evaluate(element => !!element.closest('[role="dialog"]'))).toBe(true);
      await expect(createMenu.getByRole('group', { name: 'Research Lab', exact: true })).toBeVisible();
      await settleFloatingSurface(createMenu);
      const createMenuBounds = await createMenu.boundingBox();
      const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      expect(createMenuBounds!.x).toBeGreaterThanOrEqual(0);
      expect(createMenuBounds!.x + createMenuBounds!.width).toBeLessThanOrEqual(viewport.width);
      expect(createMenuBounds!.y + createMenuBounds!.height).toBeLessThanOrEqual(viewport.height);
      await page.keyboard.press('Escape');
      await expect(createModel).toBeFocused();
      await create.getByRole('switch').click();
      await page.screenshot({ path: testInfo.outputPath(`assistant-create-${language}.png`), animations: 'disabled' });
      await create.getByRole('button', { name: text.createDialog.submit, exact: true }).click();
      await expect(create).toHaveCount(0);
      await expect(page.getByTestId('agent-card-planner')).toContainText('model-beta');
      const calls = await getRecordedHostInvocations(app);
      expect(calls.some(call => call.module === 'agents' && call.action === 'create' && call.payload?.instructions === plannerStyle && call.payload?.inheritWorkspace === true && call.payload?.modelRef === modelB)).toBe(true);
      expect(calls.some(call => call.action === 'sendAcpPrompt')).toBe(false);
      await page.screenshot({ path: testInfo.outputPath(`assistants-${language}.png`), animations: 'disabled' });
    } finally { await closeElectronApp(app); }
  });
}
