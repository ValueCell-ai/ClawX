/**
 * Recover filesystem paths for files copied from the OS file manager.
 *
 * Paste delivers a cloned File with no native path. Reading that blob fails
 * for directories (and is how a copied folder becomes the composer "Error"
 * chip). Drag-and-drop keeps the path, so paste has to read the OS file list.
 *
 * Electron 41 can read one Windows path from FileNameW. The full CF_HDROP list
 * is not available through clipboard.readBuffer, so multiple copied files are
 * read with the shell file-drop list. macOS uses the pasteboard file URLs, and
 * Linux uses text/uri-list plus the GNOME copied-files format.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const WINDOWS_FILE_DROP_SCRIPT = [
  '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false',
  '$OutputEncoding = [Console]::OutputEncoding',
  'Add-Type -AssemblyName System.Windows.Forms',
  'foreach ($file in [System.Windows.Forms.Clipboard]::GetFileDropList()) { [Console]::Out.WriteLine($file) }',
].join('; ');

export const MAC_FILE_DROP_SCRIPT = [
  "ObjC.import('Foundation');",
  "ObjC.import('AppKit');",
  'function run() {',
  '  const pasteboard = $.NSPasteboard.generalPasteboard;',
  '  const classes = $.NSArray.arrayWithObject($.NSURL);',
  '  const urls = pasteboard.readObjectsForClassesOptions(classes, null);',
  "  if (!urls) return '';",
  '  const count = Number(urls.count);',
  "  if (!Number.isFinite(count) || count < 1) return '';",
  '  const paths = [];',
  '  for (let index = 0; index < count; index += 1) {',
  '    const url = urls.objectAtIndex(index);',
  '    if (!url || !url.isFileURL) continue;',
  '    const filePath = ObjC.unwrap(url.path);',
  '    if (filePath) paths.push(String(filePath));',
  '  }',
  "  return paths.join('\\n');",
  '}',
].join('\n');

const HELPER_TIMEOUT_MS = 8_000;
const HELPER_MAX_BUFFER_BYTES = 1_048_576;

export type ClipboardFileSource = {
  availableFormats: () => string[];
  read: (format: string) => string;
  readBuffer: (format: string) => Uint8Array;
};

export type ReadClipboardFilePathsOptions = {
  expectedCount?: number;
  platform?: NodeJS.Platform;
  clipboard?: ClipboardFileSource;
  readWindowsFileDropList?: () => Promise<string[]>;
  readMacFileDropList?: () => Promise<string[]>;
  pathExists?: (candidate: string) => Promise<boolean>;
};

function stripTrailingNuls(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0) end -= 1;
  return value.slice(0, end);
}

function normalizeExpectedCount(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return 1;
  return Math.floor(value);
}

function hasFormat(formats: string[], name: string): boolean {
  const needle = name.toLowerCase();
  return formats.some((format) => format.toLowerCase() === needle);
}

function hasWindowsShellFileDrop(formats: string[]): boolean {
  return hasFormat(formats, 'FileNameW')
    || hasFormat(formats, 'FileName')
    || hasFormat(formats, 'CF_HDROP');
}

function hasMacFilePasteboard(formats: string[]): boolean {
  return hasFormat(formats, 'public.file-url')
    || hasFormat(formats, 'NSFilenamesPboardType');
}

function isAbsolutePath(candidate: string, platform: NodeJS.Platform): boolean {
  if (platform === 'win32') {
    return /^[a-zA-Z]:[\\/]/.test(candidate) || /^\\\\[^\\]/.test(candidate);
  }
  return candidate.startsWith('/') && !candidate.startsWith('//');
}

function stripTrailingSeparators(candidate: string, platform: NodeJS.Platform): string {
  const stripped = platform === 'win32'
    ? candidate.replace(/[\\/]+$/g, '')
    : candidate.replace(/\/+$/g, '');
  if (platform === 'win32' && /^[a-zA-Z]:$/.test(stripped)) return `${stripped}\\`;
  if (platform !== 'win32' && stripped === '') return '/';
  return stripped;
}

function pathKey(candidate: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    return path.win32.normalize(candidate).replace(/\//g, '\\').toLowerCase();
  }
  return path.posix.normalize(candidate);
}

export function sanitizeClipboardPaths(candidates: string[], platform: NodeJS.Platform): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const candidate of candidates) {
    const trimmed = stripTrailingSeparators(candidate.trim(), platform);
    if (!trimmed || !isAbsolutePath(trimmed, platform)) continue;
    const key = pathKey(trimmed, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    paths.push(trimmed);
  }
  return paths;
}

export function decodeFileNameW(buffer: Uint8Array): string[] {
  if (buffer.byteLength < 2) return [];
  const evenLength = buffer.byteLength - (buffer.byteLength % 2);
  const bytes = buffer.subarray(0, evenLength);
  let text = Buffer.from(bytes).toString('utf16le');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return stripTrailingNuls(text)
    .split('\u0000')
    .map((part) => part.trim())
    .filter(Boolean);
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, '\'')
    .replace(/&amp;/g, '&');
}

export function parseMacFilenameList(value: string): string[] {
  if (!value || value.includes('\u0000') || value.startsWith('bplist')) return [];
  const fromPlist = [...value.matchAll(/<string>([^<]*)<\/string>/g)]
    .map((match) => decodeXml(match[1] ?? '').trim())
    .filter(Boolean);
  if (fromPlist.length > 0) return fromPlist;
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/'));
}

export function parseGnomeCopiedFiles(value: string, platform: NodeJS.Platform): string[] {
  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const uris = /^(copy|cut)$/i.test(lines[0] ?? '') ? lines.slice(1) : lines;
  return parseFileUriList(uris.join('\n'), platform);
}

export function extractBinaryPlistPaths(buffer: Uint8Array): string[] {
  if (buffer.byteLength < 6) return [];
  if (Buffer.from(buffer.subarray(0, 6)).toString('utf8') !== 'bplist') return [];
  const paths: string[] = [];
  for (let index = 0; index < buffer.length; index += 1) {
    if (buffer[index] !== 0x2f) continue;
    let end = index + 1;
    while (end < buffer.length) {
      const byte = buffer[end] ?? 0;
      if (byte < 0x20 || byte === 0x7f) break;
      end += 1;
    }
    if (end - index < 2) continue;
    const text = Buffer.from(buffer.subarray(index, end)).toString('utf8');
    if (!text.includes('\uFFFD')) paths.push(text);
    index = end;
  }
  return paths;
}

export function parseFileUriList(value: string, platform: NodeJS.Platform): string[] {
  const paths: string[] = [];
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!trimmed.toLowerCase().startsWith('file:')) continue;
    try {
      paths.push(fileURLToPath(trimmed));
    } catch {
      // Ignore malformed file URIs. The FileNameW / file-drop fallbacks remain.
    }
  }
  return sanitizeClipboardPaths(paths, platform);
}

function safeFormats(clipboard: ClipboardFileSource): string[] {
  try {
    const formats = clipboard.availableFormats();
    return Array.isArray(formats) ? formats.filter((format) => typeof format === 'string') : [];
  } catch {
    return [];
  }
}

function safeRead(clipboard: ClipboardFileSource, format: string): string {
  try {
    const value = clipboard.read(format);
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

function safeReadBuffer(clipboard: ClipboardFileSource, format: string): Uint8Array {
  try {
    const value = clipboard.readBuffer(format);
    return value instanceof Uint8Array ? value : new Uint8Array();
  } catch {
    return new Uint8Array();
  }
}

function decodeClipboardText(buffer: Uint8Array): string {
  if (buffer.byteLength === 0) return '';
  const utf8 = stripTrailingNuls(Buffer.from(buffer).toString('utf8')).trim();
  if (utf8 && !utf8.includes('\uFFFD')) return utf8;
  return stripTrailingNuls(Buffer.from(buffer).toString('utf16le')).trim();
}

function readFormatText(clipboard: ClipboardFileSource, format: string): string {
  const text = stripTrailingNuls(safeRead(clipboard, format)).trim();
  if (text) return text;
  return decodeClipboardText(safeReadBuffer(clipboard, format));
}

function windowsHelperEnv(): NodeJS.ProcessEnv {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const env: NodeJS.ProcessEnv = {
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    PATH: [
      path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0'),
      path.win32.join(systemRoot, 'System32'),
      systemRoot,
    ].join(';'),
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
  };
  for (const key of ['TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'] as const) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function posixHelperEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  for (const key of ['HOME', 'TMPDIR', 'USER', 'LOGNAME', 'LANG', 'LC_ALL'] as const) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function windowsPowerShellPath(): string {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  return path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function defaultPathExists(candidate: string): Promise<boolean> {
  try {
    const fsPromises = await import('node:fs/promises');
    const info = await fsPromises.stat(candidate);
    return info.isFile() || info.isDirectory();
  } catch {
    return false;
  }
}

export async function readWindowsClipboardFileDropList(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  try {
    const { stdout } = await execFileAsync(windowsPowerShellPath(), [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-Command',
      WINDOWS_FILE_DROP_SCRIPT,
    ], {
      windowsHide: true,
      timeout: HELPER_TIMEOUT_MS,
      maxBuffer: HELPER_MAX_BUFFER_BYTES,
      encoding: 'utf8',
      shell: false,
      env: windowsHelperEnv(),
    });
    return stdout
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    console.error('[clipboard] Failed to read the Windows file drop list.');
    return [];
  }
}

export async function readMacClipboardFileDropList(): Promise<string[]> {
  if (process.platform !== 'darwin') return [];
  try {
    const { stdout } = await execFileAsync('/usr/bin/osascript', [
      '-l',
      'JavaScript',
      '-e',
      MAC_FILE_DROP_SCRIPT,
    ], {
      timeout: HELPER_TIMEOUT_MS,
      maxBuffer: HELPER_MAX_BUFFER_BYTES,
      encoding: 'utf8',
      shell: false,
      env: posixHelperEnv(),
    });
    return stdout
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    console.error('[clipboard] Failed to read the macOS file drop list.');
    return [];
  }
}

async function loadElectronClipboard(): Promise<ClipboardFileSource | null> {
  try {
    const electron = await import('electron') as { clipboard?: ClipboardFileSource };
    const clipboard = electron.clipboard;
    if (!clipboard?.availableFormats || !clipboard.read || !clipboard.readBuffer) return null;
    return clipboard;
  } catch {
    return null;
  }
}

async function keepExisting(
  candidates: string[],
  platform: NodeJS.Platform,
  pathExists: (candidate: string) => Promise<boolean>,
): Promise<string[]> {
  const existing: string[] = [];
  for (const candidate of sanitizeClipboardPaths(candidates, platform)) {
    if (await pathExists(candidate)) existing.push(candidate);
  }
  return existing;
}

function covers(paths: string[], expectedCount: number): boolean {
  return paths.length > 0 && paths.length >= expectedCount;
}

export async function readClipboardFilePaths(
  options: ReadClipboardFilePathsOptions = {},
): Promise<string[]> {
  const platform = options.platform ?? process.platform;
  const expectedCount = normalizeExpectedCount(options.expectedCount);
  const pathExists = options.pathExists ?? defaultPathExists;
  const clipboard = options.clipboard ?? await loadElectronClipboard();
  if (!clipboard) return [];

  const formats = safeFormats(clipboard);
  const candidates: string[] = [];
  if (hasFormat(formats, 'text/uri-list') || platform !== 'win32') {
    candidates.push(...parseFileUriList(readFormatText(clipboard, 'text/uri-list'), platform));
  }
  if (platform === 'linux') {
    candidates.push(...parseGnomeCopiedFiles(
      readFormatText(clipboard, 'x-special/gnome-copied-files'),
      platform,
    ));
  }
  const windowsFileFormats = formats.length === 0
    || hasWindowsShellFileDrop(formats)
    || hasFormat(formats, 'text/uri-list');
  if (platform === 'win32' && windowsFileFormats) {
    // FileNameW is the fast single-path format. text/uri-list is present for
    // Explorer copies on Electron 41, but read() is empty until Electron 45.
    candidates.push(...sanitizeClipboardPaths(decodeFileNameW(safeReadBuffer(clipboard, 'FileNameW')), platform));
  }
  if (platform === 'darwin') {
    candidates.push(...parseFileUriList(readFormatText(clipboard, 'public.file-url'), platform));
    const filenameBuffer = safeReadBuffer(clipboard, 'NSFilenamesPboardType');
    const filenamePaths = [
      safeRead(clipboard, 'NSFilenamesPboardType'),
      Buffer.from(filenameBuffer).toString('utf8'),
      Buffer.from(filenameBuffer).toString('utf16le'),
    ].flatMap((value) => parseMacFilenameList(value));
    candidates.push(...sanitizeClipboardPaths([
      ...filenamePaths,
      ...extractBinaryPlistPaths(filenameBuffer),
    ], platform));
  }

  const fastPaths = await keepExisting(candidates, platform, pathExists);
  if (covers(fastPaths, expectedCount)) return fastPaths;

  if (platform === 'win32' && (hasWindowsShellFileDrop(formats) || fastPaths.length > 0)) {
    const readList = options.readWindowsFileDropList
      ?? (process.platform === 'win32' ? readWindowsClipboardFileDropList : async () => []);
    const dropped = await keepExisting(await readList(), platform, pathExists);
    if (dropped.length > 0) return dropped;
  }

  if (platform === 'darwin' && (hasMacFilePasteboard(formats) || fastPaths.length > 0)) {
    const readList = options.readMacFileDropList
      ?? (process.platform === 'darwin' ? readMacClipboardFileDropList : async () => []);
    const dropped = await keepExisting(await readList(), platform, pathExists);
    if (dropped.length > 0) return dropped;
  }

  return fastPaths;
}
