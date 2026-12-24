# ClawX Application Icons

This directory contains the application icons for all supported platforms.

## Required Files

| File | Platform | Description |
|------|----------|-------------|
| `icon.svg` | Source | macOS application and Linux icons |
| `icon-plain.svg` | Source | Blue mark shared by the Windows application and tray |
| `windows-tile.svg` | Source | Rounded background for the Windows application icon |
| `icon.icns` | macOS | Apple Icon Image format |
| `icon.ico` | Windows | Application, taskbar, tray, shortcut and installer icon |
| `icon.png` | All | 512x512 PNG fallback |
| `16x16.png` - `512x512.png` | Linux | PNG set for Linux |
| `tray-icon-template.svg` | Source | macOS tray icon template source |
| `tray-icon-Template.png` | macOS | 22x22 status bar icon (note: "Template" suffix required) |

## Generating Icons

After installing project dependencies, run `pnpm run icons --windows-only` at the
repository root to regenerate just the Windows ICO file. Use `pnpm run icons`
to regenerate all platforms. The Windows generator adjusts the mark's stroke
weight for smaller frames. Check the tray and taskbar at 100%, 125% and 150%
display scale on light and dark backgrounds. Commit the generated files
alongside the sources.

### macOS Tray Icon
- **Format**: Single-color (black) on transparent background
- **Size**: 22x22 pixels (system automatically handles @2x retina)
- **Naming**: Must end with "Template.png" for automatic template mode
- **Design**: Simplified monochrome version of main icon (ClawX logo)
- **Source**: Use `tray-icon-template.svg` as the source
- **Important**: Must be pure black (#000000) on transparent background - no gradients or colors
