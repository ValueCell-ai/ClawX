import type { ElectronApplication, Page } from '@playwright/test';
import {
  closeElectronApp,
  expect,
  getStableWindow,
  installAttachmentHostFixture,
  test,
} from './fixtures/electron';
import { E2E_EXCLUSIVE_TAG } from './parallel-policy';

const MAIN_SESSION_KEY = 'agent:main:main';
const FILE_NAME = 'streamdown-preview.md';
const MARKDOWN_FIXTURE = [
  '---',
  'title: Preview metadata',
  '---',
  '',
  '# Static Streamdown Preview',
  '',
  'Visible Markdown body.',
  '',
  '## Heading 2',
  '',
  '### Heading 3',
  '',
  '#### Heading 4',
  '',
  '##### Heading 5',
  '',
  '###### Heading 6',
  '',
  '---',
  '',
  '- unordered one',
  '- unordered two',
  '',
  '1. ordered one',
  '2. ordered two',
  '',
  '- [x] task one',
  '- [ ] task two',
  '',
  '| Name | Value |',
  '| --- | --- |',
  '| alpha | beta |',
  '',
  'Price $5 to $10',
  '',
  '$$x^2$$',
  '',
  'https://example.com。后续',
  '',
  '```javascript',
  'const highlightedValue = 42;',
  'const secondLine = highlightedValue + 1;',
  'return secondLine;',
  '```',
  '',
  '```mermaid',
  'graph TD',
  '  A --> B',
  '```',
].join('\n');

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

test.describe('Markdown file preview', { tag: E2E_EXCLUSIVE_TAG }, () => {
  test('renders workspace Markdown through static Streamdown', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      const fixture = await installAttachmentHostFixture(app, {
        sessions: [{ key: MAIN_SESSION_KEY, title: 'Markdown preview session' }],
      });
      await fixture.createWorkspaceFile(FILE_NAME, MARKDOWN_FIXTURE);
      await fixture.setSessionReplay(MAIN_SESSION_KEY, []);
      await fixture.setTranscriptResponses(MAIN_SESSION_KEY, [[]]);

      const page = await openChat(app);
      await page.getByTestId('chat-toolbar-workspace').click();

      const panel = page.getByTestId('artifact-panel');
      const workspaceTree = panel.getByTestId('workspace-tree');
      await expect(workspaceTree).toBeVisible();
      await workspaceTree.getByTitle(FILE_NAME, { exact: true }).click();

      const preview = panel.locator('.clawx-markdown-preview');
      await expect(preview).toBeVisible();
      await expect(preview.getByRole('heading', { name: 'Static Streamdown Preview' })).toBeVisible();
      await expect(preview.getByText('Visible Markdown body.')).toBeVisible();
      const metadata = preview.getByTestId('markdown-frontmatter');
      const metadataContent = metadata.getByTestId('markdown-frontmatter-content');
      await expect(metadata).toHaveAttribute('open', '');
      await expect(metadataContent).toBeVisible();
      await metadata.locator('summary').click();
      await expect(metadataContent).toBeHidden();
      await expect(metadataContent).toHaveText('title: Preview metadata');
      await metadata.locator('summary').click();
      await expect(metadataContent).toBeVisible();
      await expect(preview.getByText('Price $5 to $10', { exact: true })).toBeVisible();
      await expect(preview.locator('.katex')).toBeVisible();


      const cjkLink = preview.getByText('https://example.com', { exact: true });
      await expect(cjkLink).toBeVisible();
      await expect(cjkLink).toHaveText('https://example.com');
      await expect(cjkLink).not.toHaveAttribute('href');
      expect(await cjkLink.evaluate((element) => element.nextSibling?.textContent)).toBe('。后续');

      const javascriptBlock = preview.locator('[data-streamdown="code-block"][data-language="javascript"]');
      await expect(javascriptBlock).toContainText('const highlightedValue = 42;');
      await expect(javascriptBlock.locator('span[style*="--sdm-c"]').first()).toBeVisible();
      const copyButton = javascriptBlock.getByTitle('Copy code');
      await expect(copyButton).toBeVisible();
      await copyButton.click();
      await expect.poll(() => page.evaluate(async () => (
        await navigator.clipboard.readText()
      ).trim().replace(/\r\n?/g, '\n')))
        .toBe([
          'const highlightedValue = 42;',
          'const secondLine = highlightedValue + 1;',
          'return secondLine;',
        ].join('\n'));

      const mermaidBlock = preview.locator('[data-streamdown="code-block"][data-language="mermaid"]');
      await expect(mermaidBlock).toContainText('graph TD');
      await expect(mermaidBlock.locator('[data-streamdown="code-block-body"] svg')).toHaveCount(0);
      await expect(preview.locator('[data-streamdown="mermaid"]')).toHaveCount(0);
    } finally {
      await closeElectronApp(app);
    }
  });
});
