import type { Locator } from '@playwright/test';
import { I18N_RESOURCES } from '../../shared/i18n/resources';
import { navigateToSection } from './fixtures/navigation';
import { completeSetup, expect, test } from './fixtures/electron';

const unsupportedChannelTypes = [
  'signal',
  'imessage',
  'matrix',
  'line',
  'msteams',
  'googlechat',
  'mattermost',
];

const channelsResponse = {
  success: true,
  channels: [
    {
      channelType: 'feishu',
      defaultAccountId: 'default',
      status: 'connected',
      accounts: [],
    },
    {
      channelType: 'wechat',
      defaultAccountId: 'alpha-im-bot',
      status: 'connected',
      accounts: [
        { accountId: 'alpha-im-bot', name: 'alpha-im-bot', configured: true, status: 'connected', isDefault: true },
        { accountId: 'beta-im-bot', name: 'Marketing', configured: true, status: 'disconnected', isDefault: false },
      ],
    },
    ...unsupportedChannelTypes.map((channelType) => ({
      channelType,
      defaultAccountId: 'default',
      status: 'connected',
      accounts: [{
        accountId: 'default',
        name: `unsupported-${channelType}`,
        configured: true,
        status: 'connected',
        isDefault: true,
      }],
    })),
  ],
};

function measureSetupLayout(dialog: Locator) {
  return dialog.evaluate((element) => {
    const footer = element.querySelector('footer');
    return {
      size: { width: element.offsetWidth, height: element.offsetHeight },
      footerInset: footer ? element.offsetHeight - footer.offsetTop - footer.offsetHeight : null,
    };
  });
}

test.describe('ClawX supported channel catalog', () => {
  test('limits the catalog to supported apps and shows WhatsApp pairing steps with its QR code', async ({ electronApp, page }) => {
    await electronApp.evaluate(({ ipcMain }, response) => {
      const originalHostInvoke = (ipcMain as unknown as {
        _invokeHandlers?: Map<string, (event: unknown, request: unknown) => Promise<unknown>>;
      })._invokeHandlers?.get('host:invoke');
      const respond = (id: unknown, data: unknown) => ({
        id: typeof id === 'string' ? id : undefined,
        ok: true,
        data,
      });

      ipcMain.removeHandler('host:invoke');
      ipcMain.handle('host:invoke', async (event, request: {
        id?: string;
        module?: string;
        action?: string;
      }) => {
        if (request?.module === 'channels' && request.action === 'accounts') {
          return respond(request.id, response);
        }
        if (request?.module === 'agents' && request.action === 'list') {
          return respond(request.id, { success: true, agents: [] });
        }
        if (request?.module === 'channels' && request.action === 'startLogin') {
          event.sender.send('channel:whatsapp-qr', {
            qr: 'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E',
          });
          return respond(request.id, { success: true });
        }
        if (request?.module === 'channels' && request.action === 'cancelLogin') {
          return respond(request.id, { success: true });
        }
        return originalHostInvoke?.(event, request) ?? respond(request?.id, {});
      });
    }, channelsResponse);

    await completeSetup(page);
    await navigateToSection(page, 'channels');

    const channelsPage = page.getByTestId('channels-page');
    await expect(channelsPage).toBeVisible();
    await expect(channelsPage.getByText('Feishu / Lark')).toBeVisible();
    await expect(channelsPage.getByText('Telegram', { exact: true })).toHaveCount(0);
    const alpha = page.getByTestId('channel-account-wechat-alpha-im-bot');
    await expect(alpha.getByText('alpha-im-bot')).toHaveCSS('font-size', '14px');
    await expect(alpha.getByText('Connected', { exact: true })).toBeVisible();
    const beta = page.getByTestId('channel-account-wechat-beta-im-bot');
    await expect(beta.getByText('Marketing')).toBeVisible();
    await expect(beta.getByText('beta-im-bot')).toBeVisible();
    await expect(beta.getByText('Disconnected', { exact: true })).toBeVisible();
    await alpha.getByRole('button', { name: 'Scan again' }).click();
    const scan = page.getByRole('dialog', { name: 'Reconnect WeChat' });
    await expect(scan.getByRole('button', { name: 'Generate QR Code' })).toBeVisible();
    await expect(scan.locator('footer').getByRole('link', { name: 'WeChat setup guide' })).toBeVisible();
    await scan.getByRole('button', { name: 'Close' }).click();
    await expect(scan).toBeHidden();

    const feishu = channelsPage.getByTestId('channel-group-feishu').getByRole('button', { name: 'Feishu / Lark' });
    await feishu.click();
    await page.getByRole('menuitem', { name: 'Add Account' }).click();
    const feishuDialog = page.getByRole('dialog', { name: 'Configure Feishu / Lark' });
    await expect(feishuDialog.getByRole('button', { name: 'Validate Configuration' })).toBeVisible();
    expect((await measureSetupLayout(feishuDialog)).footerInset).toBe(0);
    const guides = I18N_RESOURCES.en.channels.meta;
    await expect(feishuDialog.locator('footer').getByRole('link', { name: 'Feishu / Lark setup guide' })).toHaveAttribute('href', guides.feishu.docsUrl);
    await feishuDialog.getByRole('button', { name: 'Close' }).click();
    await expect(feishu).toBeFocused();

    const add = channelsPage.getByRole('button', { name: 'Add Account', exact: true });
    await add.click();
    const dialog = page.getByRole('dialog', { name: 'Add Account' });
    for (const name of unsupportedChannelTypes) {
      await expect(dialog.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    const telegram = dialog.getByRole('button', { name: 'Telegram' });
    const accountId = dialog.locator('#account-id');
    await dialog.getByRole('button', { name: 'Feishu / Lark' }).click();
    await expect(accountId).toHaveValue(/^feishu-/);
    await accountId.fill('team-inbox');
    await dialog.getByRole('button', { name: 'WeChat' }).click();
    await expect(accountId).toHaveCount(0);
    await telegram.click();
    await expect(accountId).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Feishu / Lark' }).click();
    await expect(accountId).toHaveValue('team-inbox');
    const validate = dialog.getByRole('button', { name: 'Validate Configuration' });
    for (const name of ['QQ Bot', 'DingTalk', 'WeCom']) {
      await dialog.getByRole('button', { name, exact: true }).click();
      await expect(validate).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Save & Connect' })).toBeVisible();
    }
    await telegram.click();
    await expect(validate).toBeVisible();
    const guide = dialog.getByRole('link', { name: 'Telegram setup guide' });
    await expect(guide).toHaveAttribute('href', guides.telegram.docsUrl);
    await expect(guide).toHaveCSS('border-top-style', 'solid');
    await expect(guide).toHaveCSS('border-top-width', '1px');
    await expect(dialog.getByText(/TELEGRAM_BOT_TOKEN/)).toHaveCount(0);
    await expect(dialog.getByText(/@BotFather/)).toBeVisible();
    await expect(dialog.getByText(/@userinfobot/)).toBeVisible();
    await expect(dialog.locator('#allowedUsers')).toHaveAccessibleDescription(/@userinfobot/);
    const setupLayout = await measureSetupLayout(dialog);
    expect(setupLayout.footerInset).toBe(0);
    await dialog.locator('#botToken').fill('telegram-draft');
    await dialog.getByRole('button', { name: 'Discord' }).click();
    await expect(validate).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Discord setup guide' })).toHaveAttribute('href', guides.discord.docsUrl);
    await expect(dialog.getByRole('region', { name: 'Before you connect' })).toContainText(guides.discord.prerequisites);
    await expect(dialog.getByText(guides.discord.fields.guildId.description)).toBeVisible();
    await expect(dialog.getByText(guides.discord.fields.channelId.description)).toBeVisible();
    await expect(dialog.locator('#token')).toHaveValue('');
    await telegram.click();
    await expect(dialog.locator('#botToken')).toHaveValue('telegram-draft');
    await dialog.getByRole('button', { name: 'WhatsApp' }).click();
    const detail = dialog.getByTestId('channel-setup-detail');
    const qrLayout = { size: setupLayout.size, footerInset: null };
    expect(await measureSetupLayout(dialog)).toEqual(qrLayout);
    await expect(dialog.getByRole('link', { name: 'WhatsApp setup guide' })).toHaveAttribute('href', guides.whatsapp.docsUrl);
    await expect(dialog.getByRole('heading', { name: 'Before you connect' })).toHaveCount(0);
    await expect(dialog.getByText(/Linked devices/)).toHaveCount(0);
    await detail.getByRole('button', { name: 'Generate QR Code' }).click();
    await expect(dialog.getByRole('img', { name: 'Scan this QR code with WhatsApp' })).toBeVisible();
    await expect(dialog.getByText(/Linked devices.*Link a device/)).toBeVisible();
    expect(await measureSetupLayout(dialog)).toEqual(qrLayout);
    await expect(detail.getByRole('button', { name: 'Refresh QR code' })).toBeVisible();
    await telegram.click();
    await expect(dialog.locator('#botToken')).toHaveValue('telegram-draft');
    expect(await measureSetupLayout(dialog)).toEqual(setupLayout);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await expect(add).toBeFocused();

    await navigateToSection(page, 'general');
    await page.getByRole('button', { name: '中文', exact: true }).click();
    await navigateToSection(page, 'channels');
    await expect(channelsPage.getByRole('button', { name: '微信', exact: true })).toBeVisible();
    await expect(channelsPage.getByRole('button', { name: '飞书 / Lark', exact: true })).toBeVisible();
    await channelsPage.getByRole('button', { name: '添加账号', exact: true }).click();
    const localizedDialog = page.getByRole('dialog', { name: '添加账号' });
    await localizedDialog.getByRole('button', { name: 'Telegram' }).click();
    await expect(localizedDialog.locator('#botToken')).toHaveAccessibleDescription(I18N_RESOURCES.zh.channels.meta.telegram.fields.botToken.description);
    for (const name of ['钉钉', '企业微信', 'QQ 机器人']) {
      await localizedDialog.getByRole('button', { name, exact: true }).click();
      await expect(localizedDialog.getByRole('heading', { name, exact: true })).toBeVisible();
      await expect(localizedDialog.getByRole('link', { name: `${name} 接入指南` })).toBeVisible();
      if (name === '企业微信') {
        await expect(localizedDialog.getByRole('region', { name: '前置条件' })).toContainText('在企业微信管理后台开启消息接收');
      }
    }
  });
});
