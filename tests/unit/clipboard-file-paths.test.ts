// @vitest-environment node

import { Buffer } from 'node:buffer';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  decodeFileNameW,
  extractBinaryPlistPaths,
  MAC_FILE_DROP_SCRIPT,
  parseFileUriList,
  parseGnomeCopiedFiles,
  parseMacFilenameList,
  readClipboardFilePaths,
  type ClipboardFileSource,
} from '../../electron/utils/clipboard-file-paths';

const exists = async () => true;

function clipboard(overrides: Partial<ClipboardFileSource> & { formats?: string[] } = {}): ClipboardFileSource {
  const formats = overrides.formats ?? ['FileNameW', 'text/uri-list'];
  return {
    availableFormats: overrides.availableFormats ?? (() => formats),
    read: overrides.read ?? (() => ''),
    readBuffer: overrides.readBuffer ?? (() => new Uint8Array()),
  };
}

describe('clipboard file paths', () => {
  it('imports AppKit before using NSPasteboard', () => {
    const foundation = MAC_FILE_DROP_SCRIPT.indexOf("ObjC.import('Foundation')");
    const appKit = MAC_FILE_DROP_SCRIPT.indexOf("ObjC.import('AppKit')");
    const pasteboard = MAC_FILE_DROP_SCRIPT.indexOf('NSPasteboard');
    expect(foundation).toBeGreaterThanOrEqual(0);
    expect(appKit).toBeGreaterThan(foundation);
    expect(pasteboard).toBeGreaterThan(appKit);
  });

  it('decodes a Windows FileNameW path', () => {
    const filePath = 'C:\\Users\\me\\芯片';
    expect(decodeFileNameW(Buffer.from(`${filePath}\0`, 'utf16le'))).toEqual([filePath]);
  });

  it('parses host file URIs and ignores comments', () => {
    const target = process.platform === 'win32' ? 'C:\\data\\chippo' : '/data/chippo';
    const uri = pathToFileURL(target).href;
    expect(parseFileUriList(`# comment\n${uri}\nhttps://example.com\n`, process.platform)).toEqual([target]);
  });

  it('parses macOS filename plists', () => {
    const plist = `<?xml version="1.0"?>
<plist><array><string>/Users/me/chippo</string><string>/Users/me/a &amp; b.txt</string></array></plist>`;
    expect(parseMacFilenameList(plist)).toEqual(['/Users/me/chippo', '/Users/me/a & b.txt']);
    expect(parseMacFilenameList('bplist00junk')).toEqual([]);
  });

  it('stages one copied folder from FileNameW without reading the full drop list', async () => {
    const readWindowsFileDropList = vi.fn(async () => ['C:\\ignored']);
    const filePath = 'C:\\Users\\me\\chippo';
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'win32',
      pathExists: exists,
      readWindowsFileDropList,
      clipboard: clipboard({
        readBuffer: (format) => (
          format === 'FileNameW' ? Buffer.from(`${filePath}\0`, 'utf16le') : new Uint8Array()
        ),
      }),
    })).resolves.toEqual([filePath]);
    expect(readWindowsFileDropList).not.toHaveBeenCalled();
  });

  it('reads every copied Windows file when FileNameW only has the first path', async () => {
    const dropped = ['C:\\Users\\me\\a.txt', 'C:\\Users\\me\\b.txt'];
    const readWindowsFileDropList = vi.fn(async () => dropped);
    await expect(readClipboardFilePaths({
      expectedCount: 2,
      platform: 'win32',
      pathExists: exists,
      readWindowsFileDropList,
      clipboard: clipboard({
        readBuffer: () => Buffer.from('C:\\Users\\me\\a.txt\0', 'utf16le'),
      }),
    })).resolves.toEqual(dropped);
    expect(readWindowsFileDropList).toHaveBeenCalledOnce();
  });

  it('does not touch the file clipboard for a screenshot', async () => {
    const readWindowsFileDropList = vi.fn(async () => ['C:\\should-not-read']);
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'win32',
      pathExists: exists,
      readWindowsFileDropList,
      clipboard: clipboard({
        formats: ['image/png'],
        read: () => '',
        readBuffer: () => new Uint8Array(),
      }),
    })).resolves.toEqual([]);
    expect(readWindowsFileDropList).not.toHaveBeenCalled();
  });

  it('drops missing paths and duplicate Windows casings', async () => {
    const pathExists = vi.fn(async (candidate: string) => candidate.toLowerCase() === 'c:\\users\\me\\chippo');
    const readWindowsFileDropList = vi.fn(async () => ['C:\\should-not-read']);
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'win32',
      pathExists,
      readWindowsFileDropList,
      clipboard: clipboard({
        formats: ['FileNameW'],
        readBuffer: () => Buffer.from('C:\\Users\\me\\chippo\0c:\\users\\me\\chippo\0C:\\Users\\me\\missing\0', 'utf16le'),
      }),
    })).resolves.toEqual(['C:\\Users\\me\\chippo']);
    expect(readWindowsFileDropList).not.toHaveBeenCalled();
    expect(pathExists).toHaveBeenCalledWith('C:\\Users\\me\\missing');
  });

  it('does not launch PowerShell for a URI list that has no file-drop format', async () => {
    const readWindowsFileDropList = vi.fn(async () => ['C:\\should-not-read']);
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'win32',
      pathExists: exists,
      readWindowsFileDropList,
      clipboard: clipboard({
        formats: ['text/uri-list', 'image/png'],
        read: () => '',
        readBuffer: () => new Uint8Array(),
      }),
    })).resolves.toEqual([]);
    expect(readWindowsFileDropList).not.toHaveBeenCalled();
  });

  it('does not launch the macOS helper when the filename list already covers the paste', async () => {
    const readMacFileDropList = vi.fn(async () => ['/Users/me/other']);
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'darwin',
      pathExists: exists,
      readMacFileDropList,
      clipboard: clipboard({
        formats: ['NSFilenamesPboardType'],
        read: (format) => (
          format === 'NSFilenamesPboardType'
            ? '<plist><array><string>/Users/me/chippo</string></array></plist>'
            : ''
        ),
      }),
    })).resolves.toEqual(['/Users/me/chippo']);
    expect(readMacFileDropList).not.toHaveBeenCalled();
  });

  it('reads the full macOS file list when the filename list is short', async () => {
    const dropped = ['/Users/me/a.txt', '/Users/me/b.txt'];
    const readMacFileDropList = vi.fn(async () => dropped);
    await expect(readClipboardFilePaths({
      expectedCount: 2,
      platform: 'darwin',
      pathExists: exists,
      readMacFileDropList,
      clipboard: clipboard({
        formats: ['NSFilenamesPboardType'],
        read: (format) => (
          format === 'NSFilenamesPboardType'
            ? '<plist><array><string>/Users/me/a.txt</string></array></plist>'
            : ''
        ),
      }),
    })).resolves.toEqual(dropped);
    expect(readMacFileDropList).toHaveBeenCalledOnce();
  });

  it.skipIf(process.platform === 'win32')('reads one macOS file URL without the pasteboard helper', async () => {
    const readMacFileDropList = vi.fn(async () => ['/Users/me/other']);
    const uri = pathToFileURL('/Users/me/chippo').href;
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'darwin',
      pathExists: exists,
      readMacFileDropList,
      clipboard: clipboard({
        formats: ['public.file-url'],
        read: (format) => (format === 'public.file-url' ? uri : ''),
      }),
    })).resolves.toEqual(['/Users/me/chippo']);
    expect(readMacFileDropList).not.toHaveBeenCalled();
  });

  it('recovers absolute paths embedded in a binary filename plist', () => {
    const filePath = '/Users/me/芯片';
    const bytes = Buffer.concat([
      Buffer.from('bplist00'),
      Buffer.from([0x00, 0x10]),
      Buffer.from(filePath, 'utf8'),
      Buffer.from([0x00]),
    ]);
    expect(extractBinaryPlistPaths(bytes)).toEqual([filePath]);
    expect(extractBinaryPlistPaths(Buffer.from('not-a-plist'))).toEqual([]);
  });

  it('parses a GNOME copied-files list', () => {
    const target = process.platform === 'win32' ? 'C:\\data\\chippo' : '/home/me/chippo';
    const uri = pathToFileURL(target).href;
    expect(parseGnomeCopiedFiles(`cut\n${uri}\n# note\nhttps://example.com\n`, process.platform)).toEqual([target]);
  });

  it.skipIf(process.platform === 'win32')('reads a Linux folder from the GNOME copied-files format', async () => {
    const target = '/home/me/chippo';
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'linux',
      pathExists: exists,
      clipboard: clipboard({
        formats: ['x-special/gnome-copied-files'],
        read: (format) => (
          format === 'x-special/gnome-copied-files'
            ? `copy\n${pathToFileURL(target).href}\n`
            : ''
        ),
      }),
    })).resolves.toEqual([target]);
  });

  it('reads a macOS folder paste from the filename plist', async () => {
    await expect(readClipboardFilePaths({
      expectedCount: 1,
      platform: 'darwin',
      pathExists: exists,
      clipboard: clipboard({
        formats: ['NSFilenamesPboardType'],
        read: (format) => (
          format === 'NSFilenamesPboardType'
            ? '<plist><array><string>/Users/me/chippo</string></array></plist>'
            : ''
        ),
      }),
    })).resolves.toEqual(['/Users/me/chippo']);
  });
});
