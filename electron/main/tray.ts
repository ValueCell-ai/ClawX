/**
 * System Tray Management
 * Creates and manages the system tray icon and menu
 */
import { Tray, Menu, BrowserWindow, app, nativeImage } from 'electron';
import { join } from 'path';
import type { MenuLabels } from '@shared/i18n/resources';

let tray: Tray | null = null;
// The native menus are built before the window and tray exist at startup.
let trayMenu: { menu: Menu; tooltip: string } | undefined;

function applyTrayMenu(): void {
  if (!tray || !trayMenu) return;
  tray.setToolTip(trayMenu.tooltip);
  tray.setContextMenu(trayMenu.menu);
}

/**
 * Resolve the icons directory path (works in both dev and packaged mode)
 */
function getIconsDir(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'resources', 'icons');
  }
  return join(__dirname, '../../resources/icons');
}

/**
 * Create system tray icon and menu
 */
export function createTray(mainWindow: BrowserWindow): Tray {
  // Use platform-appropriate icon for system tray
  const iconsDir = getIconsDir();
  let iconPath: string;

  if (process.platform === 'win32') {
    // Windows: use .ico for best quality in system tray
    iconPath = join(iconsDir, 'icon.ico');
  } else if (process.platform === 'darwin') {
    // macOS: use Template.png for proper status bar icon
    // The "Template" suffix tells macOS to treat it as a template image
    iconPath = join(iconsDir, 'tray-icon-Template.png');
  } else {
    // Linux: use 32x32 PNG
    iconPath = join(iconsDir, '32x32.png');
  }

  let icon = nativeImage.createFromPath(iconPath);

  // Fallback to icon.png if platform-specific icon not found
  if (icon.isEmpty()) {
    icon = nativeImage.createFromPath(join(iconsDir, 'icon.png'));
    // Still try to set as template for macOS
    if (process.platform === 'darwin') {
      icon.setTemplateImage(true);
    }
  }

  // Note: Using "Template" suffix in filename automatically marks it as template image
  // But we can also explicitly set it for safety
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true);
  }
  
  tray = new Tray(icon);
  
  applyTrayMenu();

  // Click to toggle the window (Windows/Linux)
  tray.on('click', () => {
    if (mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // Double-click to show window (Windows)
  tray.on('double-click', () => {
    if (mainWindow.isDestroyed()) return;
    mainWindow.show();
    mainWindow.focus();
  });

  return tray;
}

export function updateTrayMenu(
  labels: MenuLabels['tray'] & { quit: string },
  getMainWindow: () => BrowserWindow | null,
): void {
  const navigate = (path: string) => {
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.show();
    win.webContents.send('navigate', path);
  };

  const contextMenu = Menu.buildFromTemplate([
    {
      id: 'tray-show',
      label: labels.show,
      click: () => {
        const win = getMainWindow();
        if (!win || win.isDestroyed()) return;
        win.show();
        win.focus();
      },
    },
    {
      type: 'separator',
    },
    {
      label: labels.gatewayStatus,
      enabled: false,
    },
    {
      label: `  ${labels.running}`,
      type: 'checkbox',
      checked: true,
      enabled: false,
    },
    {
      type: 'separator',
    },
    {
      label: labels.quickActions,
      submenu: [
        { label: labels.openChat, click: () => navigate('/') },
        { label: labels.openSettings, click: () => navigate('/settings') },
      ],
    },
    {
      type: 'separator',
    },
    {
      label: labels.checkForUpdates,
      click: () => {
        const win = getMainWindow();
        if (!win || win.isDestroyed()) return;
        win.webContents.send('update:check');
      },
    },
    {
      type: 'separator',
    },
    {
      label: labels.quit,
      click: () => {
        app.quit();
      },
    },
  ]);
  
  trayMenu = { menu: contextMenu, tooltip: labels.tooltip };
  applyTrayMenu();
}

/**
 * Update tray tooltip with Gateway status
 */
export function updateTrayStatus(status: string): void {
  if (tray) {
    tray.setToolTip(`ClawX - ${status}`);
  }
}

/**
 * Destroy tray icon
 */
export function destroyTray(): void {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}
