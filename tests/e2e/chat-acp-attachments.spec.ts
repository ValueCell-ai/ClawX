import type { ElectronApplication, Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import * as XLSX from 'xlsx';
import {
  closeElectronApp,
  expect,
  getRecordedLegacyIpcInvocations,
  getStableWindow,
  installAttachmentHostFixture,
  test,
  type RecordedHostInvocation,
} from './fixtures/electron';
import { E2E_EXCLUSIVE_TAG } from './parallel-policy';
import {
  executeInWebBrowserGuest,
  getWebBrowserMainSnapshot,
} from './fixtures/web-browser';

const MAIN_SESSION_KEY = 'agent:main:main';
const OTHER_SESSION_KEY = 'agent:main:other';
const PROMPT = 'Create the budget spreadsheet';
const REPLY = 'This is the budget_sample.xlsx file in the current directory.';

type AcpSessionUpdate = Record<string, unknown> & { sessionUpdate: string };

function workbookBytes(): Uint8Array {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['Category', 'Budget'],
    ['Operations', 1200],
  ]), 'Budget');
  return XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
}

function reportedFlowUpdates(): AcpSessionUpdate[] {
  return [{
    sessionUpdate: 'agent_message',
    messageId: 'budget-reply',
    content: [{ type: 'text', text: REPLY }],
  }];
}

function userUpdate(messageId: string, text: string): AcpSessionUpdate {
  return {
    sessionUpdate: 'user_message',
    messageId,
    content: [{ type: 'text', text }],
  };
}

function resourceUpdate(input: {
  messageId: string;
  uri: string;
  name: string;
  mimeType: string;
  text?: string;
}): AcpSessionUpdate {
  return {
    sessionUpdate: 'agent_message',
    messageId: input.messageId,
    content: [
      ...(input.text ? [{ type: 'text', text: input.text }] : []),
      {
        type: 'resource_link',
        uri: input.uri,
        name: input.name,
        mimeType: input.mimeType,
      },
    ],
  };
}

function filesActionCalls(
  calls: RecordedHostInvocation[],
  action: 'listAttachmentOpenHandlers' | 'openAttachmentWith' | 'revealAttachment',
): RecordedHostInvocation[] {
  return calls.filter((call) => call.module === 'files' && call.action === action);
}

function resolvedAttachmentRefs(calls: RecordedHostInvocation[]): Record<string, unknown>[] {
  return calls
    .filter((call) => call.module === 'files' && call.action === 'resolveAttachment')
    .map((call) => call.payload?.ref)
    .filter((ref): ref is Record<string, unknown> => ref != null);
}

async function openChat(app: ElectronApplication): Promise<Page> {
  const page = await getStableWindow(app);
  try {
    await page.reload();
  } catch (error) {
    if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
  }
  await expect(page.getByTestId('main-layout')).toBeVisible();
  await expect(page.getByTestId('chat-page')).toBeVisible();
  await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();
  return page;
}

test.describe('ACP media attachments', () => {
  test('keeps a user directory attachment available for system open', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const directoryPath = await fixture.createWorkspaceDirectory('高铁发票');
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [{
        sessionUpdate: 'user_message',
        messageId: 'user-directory',
        content: [
          { type: 'text', text: 'Process these train invoices.' },
          {
            type: 'resource_link',
            uri: directoryPath,
            name: '高铁发票',
            mimeType: 'application/x-directory',
          },
        ],
      }]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const attachment = page.getByRole('button', { name: 'Open 高铁发票', exact: true });
      await expect(attachment).toBeEnabled({ timeout: 30_000 });
      await expect(page.getByText('Attachment unavailable')).toHaveCount(0);
      await attachment.click();

      await expect.poll(async () => (await fixture.getShellInvocations()).filter(
        (call) => call.action === 'openPath',
      ).map((call) => call.payload)).toEqual([{ path: directoryPath }]);
      await expect(page.getByTestId('artifact-panel')).toHaveCount(0);
      await expect(page.getByTestId('acp-attachment-open-with-trigger')).toHaveCount(0);
      expect(await getRecordedLegacyIpcInvocations(app)).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('sends a dropped native image from its canonical source path', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const imageBytes = Uint8Array.from(Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ));
      const sourcePath = await fixture.createWorkspaceFile('direct-source.png', imageBytes);
      await fixture.setSessionReplay(MAIN_SESSION_KEY, []);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      // Electron resolves the native path from a disk-backed File.
      await page.evaluate(() => {
        const picker = document.createElement('input');
        picker.type = 'file';
        picker.id = 'clawx-e2e-drop-source';
        picker.hidden = true;
        document.body.append(picker);
      });
      await page.locator('#clawx-e2e-drop-source').setInputFiles(sourcePath);
      await page.evaluate(() => {
        const target = document.querySelector('[data-testid="chat-composer-input"]');
        if (!target) throw new Error('Missing chat composer input');
        const picker = document.querySelector<HTMLInputElement>('#clawx-e2e-drop-source');
        const file = picker?.files?.[0];
        if (!picker || !file) throw new Error('Missing native drop source');
        picker.remove();
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        target.dispatchEvent(new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }));
      });

      await expect(page.getByAltText('direct-source.png', { exact: true })).toBeVisible();
      await page.getByTestId('chat-composer-input').fill('Read this source directly');
      await page.getByTestId('chat-composer-send').click();

      await expect.poll(async () => {
        const request = (await fixture.getHostInvocations()).find((entry) => (
          entry.module === 'chat'
          && entry.action === 'sendAcpPrompt'
          && entry.payload?.message === 'Read this source directly'
        ));
        const media = request?.payload?.media;
        return Array.isArray(media)
          && media.length === 1
          && (media[0] as Record<string, unknown>).filePath === sourcePath;
      }).toBe(true);
      expect((await fixture.getHostInvocations()).some((request) => (
        request.module === 'files'
        && request.action === 'stagePaths'
        && Array.isArray(request.payload?.filePaths)
        && request.payload.filePaths[0] === sourcePath
      ))).toBe(true);
      expect(await getRecordedLegacyIpcInvocations(app)).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('opens a local HTML attachment in the right-side Preview tab', async ({ launchElectronApp }) => {
    // Electron's webview support is unstable on Linux.
    test.skip(process.platform !== 'win32' && process.platform !== 'darwin');

    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const htmlPath = await fixture.createWorkspaceFile(
        'browser demo.html',
        '<!doctype html><title>Attachment Browser Demo</title><h1>Demo</h1>',
      );
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('html-browser-user', 'Show the HTML page'),
        resourceUpdate({
          messageId: 'html-browser-reply',
          uri: htmlPath,
          name: 'browser demo.html',
          mimeType: 'text/html',
          text: 'The HTML page is ready.',
        }),
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const attachment = page.getByRole('button', { name: 'Preview browser demo.html', exact: true });
      await expect(attachment).toBeEnabled({ timeout: 30_000 });
      await attachment.click();

      const expectedUrl = pathToFileURL(htmlPath).href;
      const panel = page.getByTestId('artifact-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByTestId('artifact-panel-tab-preview')).toHaveAttribute('aria-selected', 'true');
      await expect(panel.getByTestId('artifact-panel-tab-web-browser')).toHaveCount(0);
      await expect(page.getByTestId('html-preview-host')).toHaveAttribute('aria-hidden', 'false');
      await expect(panel.getByTestId('html-preview-open-external')).toBeVisible();
      await expect(panel.getByTestId('file-preview-fullscreen-toggle')).toHaveCount(0);
      await expect(page.getByTestId('html-preview-webview')).toBeVisible();
      await expect.poll(async () => (await fixture.getHostInvocations()).some((request) => (
        request.module === 'webBrowser'
        && request.action === 'navigate'
        && request.payload?.url === expectedUrl
      ))).toBe(true);
      await expect(page.getByTestId('web-browser-address-display')).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('routes preview, open-with, and reveal through isolated typed host actions', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const spreadsheetPath = await fixture.createWorkspaceFile('open-with-budget.xlsx', workbookBytes());
      const nativeIcon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      await fixture.setOpenHandlersResult({
        ok: true,
        platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
        handlers: [
          { handlerId: 'app-alpha', name: 'Alpha Sheets', isDefault: false },
          { handlerId: 'app-default', name: 'Zulu Sheets', iconDataUrl: nativeIcon, isDefault: true },
        ],
      });
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('open-with-user', 'Show the open-with budget'),
        resourceUpdate({
          messageId: 'open-with-reply',
          uri: spreadsheetPath,
          name: 'Open with budget.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          text: 'The open-with budget is ready.',
        }),
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const preview = page.getByRole('button', { name: 'Preview Open with budget.xlsx', exact: true });
      const trigger = page.getByRole('button', { name: 'Open Open with budget.xlsx with', exact: true });
      await expect(preview).toBeEnabled({ timeout: 30_000 });
      await expect(trigger).toBeEnabled();
      await expect(trigger).toHaveCSS('align-self', 'auto');
      await expect(trigger).toHaveCSS('border-left-width', '0px');
      await expect.poll(async () => {
        const resolveCall = (await fixture.getHostInvocations()).find((call) => (
          call.module === 'files'
          && call.action === 'resolveAttachment'
          && (call.payload?.ref as Record<string, unknown> | undefined)?.uri === spreadsheetPath
        ));
        return resolveCall?.payload?.ref ?? null;
      }).not.toBeNull();
      await trigger.click();
      const menu = page.getByTestId('acp-attachment-open-with-menu');
      await expect(menu).toBeVisible();
      const revealLabel = process.platform === 'darwin'
        ? 'Show in Finder'
        : process.platform === 'win32'
          ? 'Show in File Explorer'
          : 'Show in file manager';
      await expect(page.getByRole('menuitem', { name: revealLabel, exact: true })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: revealLabel, exact: true })).toHaveCSS('height', '28px');

      if (process.platform === 'darwin' || process.platform === 'win32') {
        await expect.poll(async () => filesActionCalls(
          await fixture.getHostInvocations(),
          'listAttachmentOpenHandlers',
        )).toHaveLength(1);
        const openWithRef = filesActionCalls(
          await fixture.getHostInvocations(),
          'listAttachmentOpenHandlers',
        )[0].payload as Record<string, unknown>;
        expect(openWithRef).toMatchObject({
          sessionKey: MAIN_SESSION_KEY,
          uri: spreadsheetPath,
          generation: expect.any(Number),
        });
        expect(resolvedAttachmentRefs(await fixture.getHostInvocations())).toContainEqual(openWithRef);
        const appRows = page.getByTestId('acp-attachment-open-with-app');
        await expect(appRows).toHaveCount(2);
        await expect(appRows.nth(0)).toHaveCSS('height', '28px');
        await expect(appRows.nth(1)).toHaveCSS('height', '28px');
        await expect(appRows.nth(0)).toHaveText('Zulu Sheets');
        await expect(appRows.nth(1)).toHaveText('Alpha Sheets');
        await expect(appRows.nth(0).getByTestId('acp-attachment-open-with-native-icon')).toHaveAttribute('src', nativeIcon);
        await expect(appRows.nth(0).getByTestId('acp-attachment-open-with-native-icon')).toHaveCSS('width', '20px');
        await expect(appRows.nth(0).getByTestId('acp-attachment-open-with-native-icon')).toHaveCSS('height', '20px');
        await expect(appRows.nth(1).getByTestId('acp-attachment-open-with-generic-icon')).toBeVisible();
        await expect(appRows.nth(1).getByTestId('acp-attachment-open-with-generic-icon')).toHaveCSS('width', '20px');
        await expect(appRows.nth(1).getByTestId('acp-attachment-open-with-generic-icon')).toHaveCSS('height', '20px');

        await page.getByRole('menuitem', { name: 'Alpha Sheets', exact: true }).click();
        await expect.poll(async () => filesActionCalls(
          await fixture.getHostInvocations(),
          'openAttachmentWith',
        ).map((call) => call.payload)).toEqual([{ ref: openWithRef, handlerId: 'app-alpha' }]);
        await expect(page.getByTestId('artifact-panel')).toHaveCount(0);
        await trigger.click();
      } else {
        await expect(menu.getByRole('menuitem')).toHaveCount(1);
        await expect(page.getByTestId('acp-attachment-open-with-app')).toHaveCount(0);
        expect(filesActionCalls(await fixture.getHostInvocations(), 'listAttachmentOpenHandlers')).toEqual([]);
      }

      await page.getByRole('menuitem', { name: revealLabel, exact: true }).click();
      await expect.poll(async () => filesActionCalls(
        await fixture.getHostInvocations(),
        'revealAttachment',
      )).toHaveLength(1);
      const revealRef = filesActionCalls(
        await fixture.getHostInvocations(),
        'revealAttachment',
      )[0].payload as Record<string, unknown>;
      expect(revealRef).toMatchObject({
        sessionKey: MAIN_SESSION_KEY,
        uri: spreadsheetPath,
        generation: expect.any(Number),
      });
      expect(resolvedAttachmentRefs(await fixture.getHostInvocations())).toContainEqual(revealRef);
      await expect(page.getByTestId('artifact-panel')).toHaveCount(0);

      await fixture.clearInvocations();
      await preview.click();
      const panel = page.getByTestId('artifact-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByText('Operations')).toBeVisible({ timeout: 30_000 });
      const previewCalls = await fixture.getHostInvocations();
      expect(filesActionCalls(previewCalls, 'openAttachmentWith')).toEqual([]);
      expect(filesActionCalls(previewCalls, 'revealAttachment')).toEqual([]);
      expect(await getRecordedLegacyIpcInvocations(app)).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('previews local HTML while blocking every link and popup', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const htmlPath = await fixture.createWorkspaceFile(
        'inline-preview.html',
        '<!doctype html><html><body><a id="external" href="https://example.com/from-html">External</a></body></html>',
      );
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('html-preview-user', 'Show the HTML file'),
        resourceUpdate({
          messageId: 'html-preview-reply',
          uri: htmlPath,
          name: 'inline-preview.html',
          mimeType: 'text/html',
        }),
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const attachment = page.getByRole('button', { name: 'Preview inline-preview.html', exact: true });
      await expect(attachment).toBeEnabled({ timeout: 30_000 });
      await attachment.click();
      await expect(page.getByTestId('artifact-panel-tab-preview')).toBeVisible();
      await expect(page.getByTestId('artifact-panel-tab-web-browser')).toHaveCount(0);

      await expect.poll(() => getWebBrowserMainSnapshot(app)).toMatchObject({
        url: pathToFileURL(htmlPath).href,
        matchingGuestCount: 1,
      });
      const guestId = (await getWebBrowserMainSnapshot(app)).guestId;
      if (!guestId) throw new Error('HTML preview guest was not created');
      const linkPolicy = await executeInWebBrowserGuest<{
        pointerEvents: string;
        textDecorationLine: string;
        color: string;
        parentColor: string;
        popupBlocked: boolean;
      }>(
        app,
        guestId,
        `(() => {
          const link = document.querySelector('#external');
          if (!(link instanceof HTMLAnchorElement) || !link.parentElement) {
            throw new Error('Expected external link');
          }
          const style = getComputedStyle(link);
          return {
            pointerEvents: style.pointerEvents,
            textDecorationLine: style.textDecorationLine,
            color: style.color,
            parentColor: getComputedStyle(link.parentElement).color,
            popupBlocked: window.open('https://example.com/popup') === null,
          };
        })()`,
      );
      expect(linkPolicy).toEqual({
        pointerEvents: 'none',
        textDecorationLine: 'none',
        color: linkPolicy.parentColor,
        parentColor: linkPolicy.parentColor,
        popupBlocked: true,
      });
      await expect(getWebBrowserMainSnapshot(app)).resolves.toMatchObject({
        url: pathToFileURL(htmlPath).href,
        matchingGuestCount: 1,
      });
      expect(await fixture.getShellInvocations()).toEqual([]);
      expect(await getRecordedLegacyIpcInvocations(app)).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('silently degrades failed application discovery to reveal', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const pdfPath = await fixture.createWorkspaceFile('discovery-failure.pdf', '%PDF-1.4\n');
      await fixture.setOpenHandlersResult({ ok: false, error: 'operationFailed' });
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('discovery-user', 'Show the PDF'),
        resourceUpdate({
          messageId: 'discovery-reply',
          uri: pdfPath,
          name: 'Discovery failure.pdf',
          mimeType: 'application/pdf',
        }),
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const trigger = page.getByRole('button', { name: 'Open Discovery failure.pdf with', exact: true });
      await expect(trigger).toBeEnabled({ timeout: 30_000 });
      await fixture.clearInvocations();
      await trigger.click();

      const revealLabel = process.platform === 'darwin'
        ? 'Show in Finder'
        : process.platform === 'win32'
          ? 'Show in File Explorer'
          : 'Show in file manager';
      await expect(page.getByRole('menuitem', { name: revealLabel, exact: true })).toBeVisible();
      await expect(page.getByTestId('acp-attachment-open-with-loading')).toHaveCount(0);
      await expect(page.getByTestId('acp-attachment-open-with-app')).toHaveCount(0);
      await expect(page.getByText('Could not open attachment with the selected application')).toHaveCount(0);
      if (process.platform === 'linux') {
        expect(filesActionCalls(await fixture.getHostInvocations(), 'listAttachmentOpenHandlers')).toEqual([]);
      } else {
        await expect.poll(async () => filesActionCalls(
          await fixture.getHostInvocations(),
          'listAttachmentOpenHandlers',
        )).toHaveLength(1);
      }
      expect(await getRecordedLegacyIpcInvocations(app)).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('does not expose open-with for user, remote, unavailable, or system-open attachments', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const userPath = await fixture.createWorkspaceFile('user-report.pdf', '%PDF-1.4\n');
      const zipPath = await fixture.createWorkspaceFile('system-open.zip', Uint8Array.from([80, 75, 3, 4]));
      const missingPath = `${fixture.workspaceDir}/missing-report.pdf`;
      await fixture.registerStagedAttachment('stage-user-report', userPath, '/Users/test/Documents/user-report.pdf');
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        {
          sessionUpdate: 'user_message',
          messageId: 'ineligible-user',
          content: [{
            type: 'resource_link',
            uri: userPath,
            name: 'User report.pdf',
            mimeType: 'application/pdf',
            _meta: { clawx: { stagingId: 'stage-user-report' } },
          }],
        },
        {
          sessionUpdate: 'agent_message',
          messageId: 'ineligible-reply',
          content: [
            { type: 'text', text: 'Reference: [External reference](https://example.test/reference)' },
            { type: 'resource_link', uri: 'https://example.test/remote-report.pdf', name: 'Remote report.pdf', mimeType: 'application/pdf' },
            { type: 'resource_link', uri: missingPath, name: 'Missing report.pdf', mimeType: 'application/pdf' },
            { type: 'resource_link', uri: zipPath, name: 'System open.zip', mimeType: 'application/zip' },
          ],
        },
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      await expect(page.getByText('User report.pdf')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Remote report.pdf')).toBeVisible();
      await expect(page.getByText('Missing report.pdf')).toBeVisible();
      await expect(page.getByText('System open.zip')).toBeVisible();
      const externalReference = page.getByText('External reference', { exact: true });
      await expect(externalReference).toBeVisible();
      await expect(externalReference).not.toHaveAttribute('href');
      await expect(page.getByRole('link', { name: 'External reference' })).toHaveCount(0);
      for (const name of ['User report.pdf', 'Remote report.pdf', 'Missing report.pdf', 'System open.zip']) {
        await expect(page.getByRole('button', { name: `Open ${name} with`, exact: true })).toHaveCount(0);
      }
      await expect(page.getByTestId('acp-attachment-open-with-trigger')).toHaveCount(0);
      expect(filesActionCalls(await fixture.getHostInvocations(), 'listAttachmentOpenHandlers')).toEqual([]);
      expect(await getRecordedLegacyIpcInvocations(app)).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('renders user image thumbnails and actionable file paths', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const imageBytes = Uint8Array.from(Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ));
      const imagePath = await fixture.createWorkspaceFile('uploads/photo.png', imageBytes);
      const notesPath = await fixture.createWorkspaceFile('uploads/notes.txt', 'Preview this user attachment.');
      const displayImagePath = '/Users/test/Pictures/photo.png';
      const displayNotesPath = '/Users/test/Documents/a/very/long/path/notes.txt';
      await fixture.registerStagedAttachment('stage-photo', imagePath, displayImagePath);
      await fixture.registerStagedAttachment('stage-notes', notesPath, displayNotesPath);
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [{
        sessionUpdate: 'user_message',
        messageId: 'user-attachments',
        content: [
          { type: 'text', text: 'Review these files.' },
          {
            type: 'image',
            uri: imagePath,
            data: Buffer.from(imageBytes).toString('base64'),
            mimeType: 'image/png',
            _meta: { clawx: { stagingId: 'stage-photo', fileName: 'photo.png' } },
          },
          {
            type: 'resource_link',
            uri: notesPath,
            name: 'notes.txt',
            mimeType: 'text/plain',
            _meta: { clawx: { stagingId: 'stage-notes' } },
          },
        ],
      }]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const userMessage = page.getByTestId('acp-user-message');
      await expect(userMessage.getByText('Review these files.')).toBeVisible({ timeout: 30_000 });
      const thumbnail = page.getByTestId('acp-user-image-attachment');
      await expect(thumbnail).toBeVisible();
      await expect(thumbnail).toHaveAttribute('alt', 'photo.png');
      const [bubbleBox, thumbnailBox] = await Promise.all([
        userMessage.locator('.bg-message-user').first().boundingBox(),
        thumbnail.locator('..').boundingBox(),
      ]);
      expect(bubbleBox).not.toBeNull();
      expect(thumbnailBox).not.toBeNull();
      expect(Math.abs((bubbleBox!.x + bubbleBox!.width) - (thumbnailBox!.x + thumbnailBox!.width))).toBeLessThanOrEqual(1);
      await expect(page.getByTestId('acp-user-image-overlay')).toContainText('photo.png');

      const notes = page.getByRole('button', { name: 'Preview notes.txt' });
      await expect(notes).toContainText(displayNotesPath);
      await expect(notes).not.toContainText('text/plain');
      await notes.click();
      const panel = page.getByTestId('artifact-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByText('Preview this user attachment.')).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => (await fixture.getHostInvocations()).some((call) => (
        call.module === 'media'
        && call.action === 'thumbnails'
        && Array.isArray(call.payload?.paths)
        && (call.payload.paths as Array<Record<string, unknown>>).some((entry) => (
          (entry.attachmentFileRef as Record<string, unknown> | undefined)?.uri === imagePath
        ))
      ))).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('recovers assistant MEDIA for a user turn with a resource attachment', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const prompt = 'Create the attached-source report';
    const reply = 'The attached-source report is ready.';

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [
          { key: MAIN_SESSION_KEY, title: 'Main session' },
          { key: OTHER_SESSION_KEY, title: 'Other session' },
        ],
      });
      const sourcePath = await fixture.createWorkspaceFile('attached-source.xlsx', workbookBytes());
      const outputPath = await fixture.createWorkspaceFile('attached-output.xlsx', workbookBytes());
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        {
          sessionUpdate: 'user_message',
          messageId: 'attached-source-user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'resource_link',
              uri: sourcePath,
              name: 'attached-source.xlsx',
              mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            },
          ],
        },
        {
          sessionUpdate: 'agent_message',
          messageId: 'attached-source-reply',
          content: [{ type: 'text', text: reply }],
        },
      ]);
      const transcript = [
        {
          role: 'user',
          id: 'attached-source-transcript-user',
          content: `[Working directory: ${fixture.workspaceDir}]\n\n${prompt}\n[Resource link] ${sourcePath}`,
        },
        {
          role: 'assistant',
          id: 'attached-source-transcript-assistant',
          content: `${reply}\nMEDIA:${outputPath}`,
        },
      ];
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      await expect(page.getByText(prompt)).toBeVisible({ timeout: 30_000 });
      await fixture.waitForHistoryRequestCount(MAIN_SESSION_KEY, 1);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [transcript]);

      await page.getByTestId(`sidebar-session-${OTHER_SESSION_KEY}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();

      await expect(page.getByRole('button').filter({ hasText: 'attached-output.xlsx' })).toHaveCount(1, { timeout: 30_000 });
      await expect(page.getByText(/MEDIA:/)).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('renders canonical OpenClaw transcript media when assistant prose only names the path', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const prompt = 'Create the Markdown market report';
    const reply = 'Markdown 文件在这里：';

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [
          { key: MAIN_SESSION_KEY, title: 'Main session' },
          { key: OTHER_SESSION_KEY, title: 'Other session' },
        ],
      });
      const reportPath = await fixture.createWorkspaceFile('market-report.md', '# Market report\n');
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('structured-media-user', prompt),
        {
          sessionUpdate: 'agent_message',
          messageId: 'structured-media-reply',
          content: [{ type: 'text', text: `${reply}\n${reportPath}` }],
        },
      ]);
      const transcript = [
        { role: 'user', id: 'structured-transcript-user', content: prompt },
        {
          role: 'assistant',
          id: 'structured-transcript-assistant',
          content: `${reply}\n${reportPath}`,
          __openclaw: {
            media: [{
              path: reportPath,
              fileName: 'market-report.md',
              contentType: 'text/markdown',
              sizeBytes: 16,
            }],
          },
        },
      ];
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      await expect(page.getByText(reply)).toBeVisible({ timeout: 30_000 });
      await fixture.waitForHistoryRequestCount(MAIN_SESSION_KEY, 1);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [transcript]);
      await page.getByTestId(`sidebar-session-${OTHER_SESSION_KEY}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();

      const attachment = page.getByRole('button', { name: 'Preview market-report.md', exact: true });
      await expect(attachment).toBeEnabled();
      await expect.poll(async () => (await fixture.getHostInvocations()).some((call) => (
        call.module === 'files'
        && call.action === 'resolveAttachment'
        && call.payload?.name === 'market-report.md'
        && call.payload?.mimeType === 'text/markdown'
        && (call.payload?.ref as Record<string, unknown> | undefined)?.uri === reportPath
        && (call.payload?.ref as Record<string, unknown> | undefined)?.transcriptMessageId
          === 'structured-transcript-assistant'
      ))).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('recovers a message-tool spreadsheet delivery and restores one historical card', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [
          { key: MAIN_SESSION_KEY, title: 'Main session' },
          { key: OTHER_SESSION_KEY, title: 'Other session' },
        ],
      });
      const spreadsheetPath = await fixture.createWorkspaceFile('budget_sample.xlsx', workbookBytes());
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);
      await fixture.setPromptUpdates(PROMPT, reportedFlowUpdates());

      const page = await openChat(app);
      await fixture.waitForHistoryRequestCount(MAIN_SESSION_KEY, 1);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[
        { role: 'user', id: 'transcript-user-budget', content: PROMPT },
        {
          role: 'toolresult',
          toolName: 'message',
          content: 'Sent visible reply to the current source conversation via internal-ui.',
          details: {
            status: 'ok',
            deliveryStatus: 'sent',
            sourceReplyDeliveryMode: 'message_tool_only',
            sourceReplySink: 'internal-ui',
            sourceReply: {
              text: REPLY,
              mediaUrl: spreadsheetPath,
              mediaUrls: [spreadsheetPath],
            },
          },
        },
        { role: 'assistant', content: 'NO_REPLY' },
      ]]);

      await page.getByTestId('chat-composer-input').fill(PROMPT);
      await page.getByTestId('chat-composer-send').click();

      const turn = page.getByTestId('acp-assistant-turn').last();
      const prose = turn.getByText(REPLY);
      const attachment = turn.getByRole('button').filter({ hasText: 'budget_sample.xlsx' });
      await expect(prose).toBeVisible({ timeout: 30_000 });
      await fixture.waitForHistoryRequestCount(MAIN_SESSION_KEY, 2);
      await expect(attachment).toBeVisible();
      await expect(page.getByText(/MEDIA:/)).toHaveCount(0);
      await expect.poll(async () => prose.evaluate((node, card) => (
        Boolean(node.compareDocumentPosition(card as Node) & Node.DOCUMENT_POSITION_FOLLOWING)
      ), await attachment.elementHandle())).toBe(true);

      await attachment.click();
      const panel = page.getByTestId('artifact-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByTestId('artifact-panel-tab-preview')).toBeVisible();
      await expect(panel.getByTestId('artifact-panel-tab-web-browser')).toHaveCount(0);
      await expect(panel.getByText('Operations')).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => (await fixture.getHostInvocations()).some((call) => (
        call.module === 'files'
        && call.action === 'readAttachmentBinary'
        && call.payload?.ref
        && (call.payload.ref as Record<string, unknown>).uri === spreadsheetPath
      ))).toBe(true);

      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        { sessionUpdate: 'user_message', messageId: 'history-user-budget', content: [{ type: 'text', text: PROMPT }] },
        ...reportedFlowUpdates(),
      ]);
      await page.getByTestId(`sidebar-session-${OTHER_SESSION_KEY}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();

      await expect(page.getByRole('button').filter({ hasText: 'budget_sample.xlsx' })).toHaveCount(1, { timeout: 30_000 });
      await expect(page.getByText(/MEDIA:/)).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('renders native ACP resources without transcript evidence and prefers them over duplicate MEDIA evidence', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [
          { key: MAIN_SESSION_KEY, title: 'Main session' },
          { key: OTHER_SESSION_KEY, title: 'Other session' },
        ],
      });
      const spreadsheetPath = await fixture.createWorkspaceFile('native-budget.xlsx', workbookBytes());
      const replay = [
        userUpdate('native-user', 'Show the native budget'),
        resourceUpdate({
          messageId: 'native-reply',
          uri: spreadsheetPath,
          name: 'Native budget.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          text: 'The native ACP resource is ready.',
        }),
      ];
      await fixture.setSessionReplay(MAIN_SESSION_KEY, replay);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const nativeCard = page.getByRole('button', { name: 'Preview Native budget.xlsx', exact: true });
      await expect(nativeCard).toBeEnabled({ timeout: 30_000 });

      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[
        { role: 'user', id: 'native-transcript-user', content: 'Show the native budget' },
        {
          role: 'assistant',
          id: 'native-transcript-assistant',
          content: `MEDIA:${spreadsheetPath}\nThe native ACP resource is ready.`,
        },
      ]]);
      await page.getByTestId(`sidebar-session-${OTHER_SESSION_KEY}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await page.getByTestId(`sidebar-session-${MAIN_SESSION_KEY}`).click();

      await expect(page.getByRole('button', { name: 'Preview Native budget.xlsx', exact: true })).toHaveCount(1, { timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Preview native-budget.xlsx', exact: true })).toHaveCount(0);
      await expect(page.getByText(/MEDIA:/)).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('routes ZIP and HTTPS attachments through validated Main system-open operations', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const remoteUrl = 'https://example.test/files/remote-archive.zip';

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const zipPath = await fixture.createOpenClawMediaFile('exports/budget-archive.zip', Uint8Array.from([80, 75, 3, 4]));
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('open-user', 'Open the archives'),
        {
          sessionUpdate: 'agent_message',
          messageId: 'open-reply',
          content: [
            { type: 'text', text: 'Both archives are ready.' },
            { type: 'resource_link', uri: zipPath, name: 'budget-archive.zip', mimeType: 'application/zip' },
            { type: 'resource_link', uri: remoteUrl, name: 'remote-archive.zip', mimeType: 'application/zip' },
          ],
        },
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const localCard = page.getByRole('button').filter({ hasText: 'budget-archive.zip' });
      const remoteCard = page.getByRole('button').filter({ hasText: 'remote-archive.zip' });
      await expect(localCard).toBeEnabled({ timeout: 30_000 });
      await expect(remoteCard).toBeEnabled();
      await fixture.clearInvocations();

      await localCard.click();
      await expect.poll(async () => (await fixture.getShellInvocations()).some((call) => (
        call.action === 'openPath' && call.payload?.path === zipPath
      ))).toBe(true);
      await remoteCard.click();
      await expect.poll(async () => (await fixture.getShellInvocations()).some((call) => (
        call.action === 'openExternal' && call.payload?.url === remoteUrl
      ))).toBe(true);
      const hostCalls = await fixture.getHostInvocations();
      expect(hostCalls.filter((call) => call.module === 'files' && call.action === 'openAttachment')).toHaveLength(2);
      expect(await getRecordedLegacyIpcInvocations(app)).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('previews outside-workspace paths through attachment host APIs', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const outsidePath = await fixture.createOutsideFile('private.txt', 'not authorized');
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('outside-user', 'Show the private file'),
        resourceUpdate({
          messageId: 'outside-reply',
          uri: outsidePath,
          name: 'private.txt',
          mimeType: 'text/plain',
          text: 'The requested path is not in the workspace.',
        }),
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const outsideCard = page.getByRole('button', { name: 'Preview private.txt', exact: true });
      await expect(outsideCard).toBeEnabled({ timeout: 30_000 });
      await expect(outsideCard).toContainText(outsidePath);
      const calls = await fixture.getHostInvocations();
      expect(calls.some((call) => (
        call.module === 'files'
        && call.action === 'resolveAttachment'
        && call.payload?.ref
        && (call.payload.ref as Record<string, unknown>).uri === outsidePath
      ))).toBe(true);
      await fixture.clearInvocations();

      await outsideCard.click();
      const panel = page.getByTestId('artifact-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByText('not authorized')).toBeVisible({ timeout: 30_000 });
      const previewCalls = await fixture.getHostInvocations();
      expect(previewCalls.some((call) => (
        call.module === 'files'
        && call.action === 'readAttachmentText'
        && call.payload?.uri === outsidePath
      ))).toBe(true);
      expect(await fixture.getShellInvocations()).toEqual([]);
      expect((await getRecordedLegacyIpcInvocations(app)).filter((call) => (
        call.channel === 'file:readText'
        || call.channel === 'file:readBinary'
        || call.channel.startsWith('shell:')
      ))).toEqual([]);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('drops a delayed 1500 ms transcript retry after switching sessions', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const retryPrompt = 'Prepare the delayed attachment';

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [
          { key: MAIN_SESSION_KEY, title: 'Main session' },
          { key: OTHER_SESSION_KEY, title: 'Other session' },
        ],
      });
      const delayedPath = await fixture.createWorkspaceFile('delayed.txt', 'delayed attachment');
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);
      await fixture.setPromptUpdates(retryPrompt, [{
        sessionUpdate: 'agent_message',
        messageId: 'delayed-reply',
        content: [{ type: 'text', text: 'The attachment will arrive shortly.' }],
      }]);

      const page = await openChat(app);
      await fixture.waitForHistoryRequestCount(MAIN_SESSION_KEY, 1);
      // Drain duplicate startup transcript fetches (Strict Mode / remount) before
      // arming the deferred live retry response, otherwise an extra historical
      // read can consume the deferred slot and make the 1500ms gap look ~0ms.
      await fixture.waitForHistoryQuiet(MAIN_SESSION_KEY);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [
        [],
        {
          deferId: 'delayed-retry',
          messages: [
            { role: 'user', id: 'delayed-transcript-user', content: retryPrompt },
            {
              role: 'assistant',
              id: 'delayed-transcript-assistant',
              content: `MEDIA:${delayedPath}\nThe attachment will arrive shortly.`,
            },
          ],
        },
      ]);
      await fixture.clearHistoryRequestTimes(MAIN_SESSION_KEY);
      await expect(fixture.releaseTranscriptResponse('delayed-retry')).rejects.toThrow(
        'Deferred transcript response is not ready: delayed-retry',
      );
      await page.getByTestId('chat-composer-input').fill(retryPrompt);
      await page.getByTestId('chat-composer-send').click();

      const requestTimes = await fixture.waitForHistoryRequestCount(MAIN_SESSION_KEY, 2, 6_000);
      expect(requestTimes[1]! - requestTimes[0]!).toBeGreaterThanOrEqual(1_400);
      await fixture.waitForDeferredTranscriptReady('delayed-retry');
      await page.getByTestId(`sidebar-session-${OTHER_SESSION_KEY}`).click();
      await expect(page.getByTestId('acp-chat-empty-state')).toBeVisible();
      await fixture.releaseTranscriptResponse('delayed-retry');
      await fixture.waitForDeferredTranscriptCompleted('delayed-retry');

      await expect(page.getByRole('button').filter({ hasText: 'delayed.txt' })).toHaveCount(0);
      await expect(page.getByText('The attachment will arrive shortly.')).toHaveCount(0);
      expect((await fixture.getHostInvocations()).some((call) => (
        call.module === 'files'
        && (call.action === 'readAttachmentBinary' || call.action === 'openAttachment')
      ))).toBe(false);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('lifts an early attachment after later prose and before file activity', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const earlyPath = await fixture.createWorkspaceFile('early.txt', 'early attachment');
      await fixture.setSessionReplay(MAIN_SESSION_KEY, [
        userUpdate('ordering-user', 'Create the ordered output'),
        resourceUpdate({
          messageId: 'ordering-resource',
          uri: earlyPath,
          name: 'early.txt',
          mimeType: 'text/plain',
        }),
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'ordering-write',
          title: 'Write: activity.txt',
          status: 'in_progress',
          rawInput: { path: 'activity.txt', content: 'created' },
          content: [{ type: 'content', content: { type: 'text', text: 'Writing activity.txt' } }],
          locations: [],
        },
        {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'ordering-write',
          title: 'Write: activity.txt',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'Write complete' } }],
          locations: [],
        },
        {
          sessionUpdate: 'agent_message',
          messageId: 'ordering-prose',
          content: [{ type: 'text', text: 'The ordered output is complete.' }],
        },
      ]);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      const turn = page.getByTestId('acp-assistant-turn');
      const prose = turn.getByText('The ordered output is complete.');
      const attachment = turn.getByRole('button').filter({ hasText: 'early.txt' });
      const activity = turn.getByTestId('acp-turn-file-activity');
      await expect(prose).toBeVisible({ timeout: 30_000 });
      await expect(attachment).toBeEnabled();
      await expect(activity).toBeVisible();
      const attachmentHandle = await attachment.elementHandle();
      const activityHandle = await activity.elementHandle();
      if (!attachmentHandle || !activityHandle) throw new Error('Expected ordered attachment and activity elements');
      expect(await prose.evaluate((node, card) => (
        Boolean(node.compareDocumentPosition(card as Node) & Node.DOCUMENT_POSITION_FOLLOWING)
      ), attachmentHandle)).toBe(true);
      expect(await attachment.evaluate((node, summary) => (
        Boolean(node.compareDocumentPosition(summary as Node) & Node.DOCUMENT_POSITION_FOLLOWING)
      ), activityHandle)).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });
});

test.describe('pasted clipboard paths', { tag: E2E_EXCLUSIVE_TAG }, () => {
  const pastedImage = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ));

  async function publishClipboardFile(app: ElectronApplication, targetPath: string | null): Promise<void> {
    await app.evaluate(async ({ app: _app }, target: string | null) => {
      const { execFileSync } = process.mainModule!.require('node:child_process') as typeof import('node:child_process');
      const { clipboard } = process.mainModule!.require('electron') as typeof import('electron');
      clipboard.clear();
      if (process.platform === 'win32') {
        const systemRoot = process.env.SystemRoot || 'C:\\Windows';
        const powershell = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
        const script = target
          ? [
              'Add-Type -AssemblyName System.Windows.Forms',
              '$list = New-Object System.Collections.Specialized.StringCollection',
              `[void]$list.Add('${target.replace(/'/g, "''")}')`,
              '[System.Windows.Forms.Clipboard]::SetFileDropList($list)',
            ].join('; ')
          : [
              'Add-Type -AssemblyName System.Windows.Forms',
              '[System.Windows.Forms.Clipboard]::Clear()',
            ].join('; ');
        execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], {
          windowsHide: true,
          timeout: 8000,
        });
        return;
      }
      if (process.platform === 'darwin') {
        const body = target
          ? [
              `  const url = $.NSURL.fileURLWithPath(${JSON.stringify(target)});`,
              '  for (let attempt = 0; attempt < 5; attempt += 1) {',
              '    pasteboard.clearContents;',
              '    if (pasteboard.writeObjects($.NSArray.arrayWithObject(url))) return "ok";',
              '    $.NSThread.sleepForTimeInterval(0.2);',
              '  }',
              '  return "fail";',
            ].join('\n')
          : [
              '  pasteboard.clearContents;',
              '  return "ok";',
            ].join('\n');
        const script = [
          "ObjC.import('Foundation');",
          "ObjC.import('AppKit');",
          'function run() {',
          '  const pasteboard = $.NSPasteboard.generalPasteboard;',
          body,
          '}',
        ].join('\n');
        const stdout = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], {
          timeout: 8000,
          encoding: 'utf8',
        });
        if (!String(stdout).includes('ok')) {
          throw new Error('Could not publish the macOS file clipboard.');
        }
        return;
      }
      if (!target) return;
      const { pathToFileURL } = process.mainModule!.require('node:url') as typeof import('node:url');
      clipboard.writeBuffer('text/uri-list', Buffer.from(`${pathToFileURL(target).href}\n`));
    }, targetPath);
  }

  async function pasteComposerFile(
    page: Page,
    name: string,
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<void> {
    await page.evaluate(({ fileName, fileBytes, fileType }) => {
      const target = document.querySelector('[data-testid="chat-composer-input"]');
      if (!(target instanceof HTMLElement)) throw new Error('Missing chat composer input');
      const file = new File([new Uint8Array(fileBytes)], fileName, { type: fileType });
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: dataTransfer });
      target.dispatchEvent(event);
    }, { fileName: name, fileBytes: Array.from(bytes), fileType: mimeType });
  }

  test('recovers a pasted folder from the OS clipboard path', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      const directoryPath = await fixture.createWorkspaceDirectory('pasted-folder');
      await fixture.setSessionReplay(MAIN_SESSION_KEY, []);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);
      await publishClipboardFile(app, directoryPath);

      const page = await openChat(app);
      await pasteComposerFile(page, 'pasted-folder', new Uint8Array(), '');

      await expect(page.getByText('pasted-folder', { exact: true })).toBeVisible();
      await expect(page.getByText('Error', { exact: true })).toHaveCount(0);
      await expect.poll(async () => {
        const calls = await fixture.getHostInvocations();
        return calls.some((entry) => {
          const paths = entry.payload?.filePaths;
          return entry.module === 'files'
            && entry.action === 'stagePaths'
            && Array.isArray(paths)
            && paths.includes(directoryPath);
        });
      }).toBe(true);
      const calls = await fixture.getHostInvocations();
      expect(calls.some((entry) => entry.module === 'files' && entry.action === 'readClipboardPaths')).toBe(true);
      expect(calls.some((entry) => entry.module === 'files' && entry.action === 'stageBuffer')).toBe(false);
    } finally {
      await publishClipboardFile(app, null).catch(() => undefined);
      await closeElectronApp(app);
    }
  });

  test('stages a pasted screenshot when the clipboard has no file path', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Main session' }],
      });
      await fixture.setSessionReplay(MAIN_SESSION_KEY, []);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);
      await publishClipboardFile(app, null);

      const page = await openChat(app);
      await pasteComposerFile(page, 'image.png', pastedImage, 'image/png');

      await expect(page.getByText('image.png', { exact: true }).or(page.getByAltText('image.png', { exact: true }))).toBeVisible();
      await expect(page.getByText('Error', { exact: true })).toHaveCount(0);
      await expect.poll(async () => (
        await fixture.getHostInvocations()
      ).some((entry) => entry.module === 'files' && entry.action === 'stageBuffer')).toBe(true);
      const calls = await fixture.getHostInvocations();
      expect(calls.some((entry) => entry.module === 'files' && entry.action === 'stagePaths')).toBe(false);
    } finally {
      await publishClipboardFile(app, null).catch(() => undefined);
      await closeElectronApp(app);
    }
  });
});
