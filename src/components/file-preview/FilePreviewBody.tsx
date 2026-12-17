/**
 * Inline file preview body.
 *
 * Renders the icon header (file name / path / save / revert) and a
 * minimal tabbed view for a single file. Documents (Markdown) render
 * their `preview` tab; code / other text files render `source`.
 *
 * The `mode` prop lets callers force a read-only preview surface.
 *
 * Used by:
 *   - The shared `FilePreviewSurface` inside skill details and Workspace.
 *
 * All sandbox / read-only / large-file / binary edge cases are handled
 * here so callers only pass a `FilePreviewTarget` and a `readOnly` flag.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { FileQuestion, FolderOpen, Save, ShieldAlert, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import {
  readTextFile,
  readAttachmentText,
  readWorkspaceText,
  statFile,
  statWorkspaceFile,
  writeTextFile,
} from '@/lib/file-preview-client';
import { getFilePreviewTargetIdentity, type FilePreviewTarget } from './types';
import { previewDisplayPath } from './build-preview-target';
import { isHtmlPreviewExt } from '@/lib/generated-files';
import {
  filePreviewKind,
  isFilePreviewWithinSizeLimit,
  richFilePreviewKind,
} from '@/lib/file-preview-capabilities';
import { FilePreviewIcon } from './file-card-utils';
import { formatFileSize } from './format';
import {
  confirmAndOpenFile,
  revealFile,
  shouldOfferDirectOpenFallback,
} from './open-file-utils';
import MarkdownPreview from './MarkdownPreview';
import ImageViewer from './ImageViewer';
import { HtmlPreviewAnchor } from '@/components/web-browser/WebBrowserAnchor';

const MonacoViewerLazy = lazy(() => import('./MonacoViewer'));
const PdfViewerLazy = lazy(() => import('./PdfViewer'));
const SheetViewerLazy = lazy(() => import('./SheetViewer'));
const DocxViewerLazy = lazy(() => import('./DocxViewer'));
const PptxViewerLazy = lazy(() => import('./PptxViewer'));

/**
 * Tab set for the body.
 *
 *   - 'full'    – default: preview / source as appropriate.
 *   - 'preview' – render-only and read-only.
 */
export type FilePreviewBodyMode = 'full' | 'preview';

export interface FilePreviewBodyProps {
  file: FilePreviewTarget;
  readOnly?: boolean;
  /** Compact mode reduces padding/font for use inside the side panel. */
  compact?: boolean;
  /** Flat, single-line heading for the shared workspace preview. */
  singleLineHeader?: boolean;
  /** Optional slot rendered to the LEFT of the header info (e.g. back button). */
  leadingHeader?: React.ReactNode;
  /** Optional slot rendered to the RIGHT of the header (extra actions). */
  trailingHeader?: React.ReactNode;
  /** Caller-owned draft editor in the same content viewport and file header. */
  bodyOverride?: React.ReactNode;
  /** Optional left padding override for headers rendered beneath native window chrome. */
  headerLeftInset?: number;
  /** Control whether the surface is editable. Default: 'full'. */
  mode?: FilePreviewBodyMode;
  /** When true, hide the file header (name / path / actions). */
  hideHeader?: boolean;
  /** Whether this preview surface is visible and may own the PPTX parser. */
  active?: boolean;
  initialPptxSlideIndex?: number;
  onPptxSlideIndexChange?: (index: number) => void;
}

type LoadState =
  | { identity: string; status: 'loading' }
  | { identity: string; status: 'ready'; content: string; size?: number; readOnly: boolean }
  | { identity: string; status: 'tooLarge'; size?: number }
  | { identity: string; status: 'binary' }
  | { identity: string; status: 'outsideSandbox' }
  | { identity: string; status: 'error'; message: string };

type Tab = 'source' | 'preview';

function tabsForFile(file: FilePreviewTarget): Tab[] {
  const previewKind = filePreviewKind(file);
  if (!previewKind) return [];
  const richPreview = richFilePreviewKind(file);
  const tabs: Tab[] = [];
  if (richPreview) {
    tabs.push('preview');
  } else if (file.contentType === 'document') {
    // Markdown / HTML / rich documents: rendered preview first.
    tabs.push('preview');
    if (isHtmlPreviewExt(file.ext)) {
      tabs.push('source');
    }
  } else if (file.contentType === 'code') {
    tabs.push('source');
  } else {
    tabs.push('source');
  }
  return tabs;
}

function pickInitialTab(tabs: Tab[], file: FilePreviewTarget): Tab {
  if (file.contentType === 'document' && tabs.includes('preview')) return 'preview';
  return tabs[0] ?? 'source';
}

export function FilePreviewBody({
  file,
  readOnly = false,
  compact = false,
  singleLineHeader = false,
  leadingHeader,
  trailingHeader,
  bodyOverride,
  headerLeftInset,
  mode = 'full',
  hideHeader = false,
  active = true,
  initialPptxSlideIndex,
  onPptxSlideIndexChange,
}: FilePreviewBodyProps) {
  const { t } = useTranslation('chat');
  const loadIdentity = getFilePreviewTargetIdentity(file);
  const displayPath = previewDisplayPath(file);
  const directory = displayPath.slice(0, Math.max(displayPath.lastIndexOf('/'), displayPath.lastIndexOf('\\')) + 1);
  const [storedState, setState] = useState<LoadState>({ identity: loadIdentity, status: 'loading' });
  const state: LoadState = storedState.identity === loadIdentity
    ? storedState
    : { identity: loadIdentity, status: 'loading' };
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<Tab>('source');
  const [size, setSize] = useState<number | undefined>(file.size);

  // Preview mode is for inspecting content, not editing it.
  const enforcedReadOnly = readOnly || !!file.attachmentFileRef || !!file.workspaceFileRef || mode === 'preview';
  const tabs = useMemo(() => tabsForFile(file), [file]);
  const unsupportedPreviewFormat = filePreviewKind(file) == null;
  const richPreview = richFilePreviewKind(file);
  // Binary document previews own their own loading
  // pipeline — we must not pipe them through `readTextFile` (which would
  // reject them as binary).
  const isRichDocumentPreview = richPreview === 'pdf'
    || richPreview === 'sheet'
    || richPreview === 'docx'
    || richPreview === 'pptx';
  const richPreviewLimitTarget = useMemo(() => (
    isRichDocumentPreview && richPreview
      ? { kind: 'rich' as const, richKind: richPreview }
      : null
  ), [isRichDocumentPreview, richPreview]);
  const handleOfficeTooLarge = useCallback((nextSize?: number) => {
    setSize(nextSize);
    setState({ identity: loadIdentity, status: 'tooLarge', size: nextSize });
  }, [loadIdentity]);

  useEffect(() => {
    let cancelled = false;
    setTab(pickInitialTab(tabs, file));
    setSize(file.size);

    if (unsupportedPreviewFormat) {
      setState({ identity: loadIdentity, status: 'ready', content: '', readOnly: enforcedReadOnly });
      setDraft(null);
      if (file.attachmentFileRef) {
        return () => {
          cancelled = true;
        };
      }
      void (file.workspaceFileRef
        ? statWorkspaceFile(file.workspaceFileRef)
        : statFile(file.filePath))
        .then((res) => {
          if (cancelled || !res.ok) return;
          setSize(res.size);
        })
        .catch(() => {
          // Ignore stat failures — unsupported preview still renders.
        });
      return () => {
        cancelled = true;
      };
    }

    if (isRichDocumentPreview) {
      // Binary rich viewers load bytes themselves through their authorized
      // Host API route; the body just needs to hand off control. For files
      // beyond the inline-preview ceiling we keep the existing
      // "direct open" fallback so users still have a way out.
      if (
        richPreviewLimitTarget
        && typeof file.size === 'number'
        && !isFilePreviewWithinSizeLimit(richPreviewLimitTarget, file.size)
      ) {
        setSize(file.size);
        setState({ identity: loadIdentity, status: 'tooLarge', size: file.size });
        setDraft(null);
        return () => {
          cancelled = true;
        };
      }
      setState({ identity: loadIdentity, status: 'loading' });
      setDraft(null);
      if (file.attachmentFileRef) {
        setState({ identity: loadIdentity, status: 'ready', content: '', readOnly: true });
        return () => {
          cancelled = true;
        };
      }
      void (file.workspaceFileRef
        ? statWorkspaceFile(file.workspaceFileRef)
        : statFile(file.filePath))
        .then((res) => {
          if (cancelled) return;
          if (
            res.ok
            && richPreviewLimitTarget
            && typeof res.size === 'number'
            && !isFilePreviewWithinSizeLimit(richPreviewLimitTarget, res.size)
          ) {
            setSize(res.size);
            setState({ identity: loadIdentity, status: 'tooLarge', size: res.size });
            return;
          }
          if (res.ok) setSize(res.size);
          setState({ identity: loadIdentity, status: 'ready', content: '', readOnly: enforcedReadOnly });
        })
        .catch(() => {
          if (cancelled) return;
          setState({ identity: loadIdentity, status: 'ready', content: '', readOnly: enforcedReadOnly });
        });
      return () => {
        cancelled = true;
      };
    }

    if (richPreview === 'image' || file.contentType === 'video' || file.contentType === 'audio') {
      setState({ identity: loadIdentity, status: 'ready', content: '', readOnly: enforcedReadOnly });
      setDraft(null);
      return () => {
        cancelled = true;
      };
    }

    setState({ identity: loadIdentity, status: 'loading' });
    (file.attachmentFileRef
      ? readAttachmentText(file.attachmentFileRef)
      : file.workspaceFileRef
      ? readWorkspaceText(file.workspaceFileRef)
      : readTextFile(file.filePath))
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          if (res.error === 'tooLarge') {
            setState({ identity: loadIdentity, status: 'tooLarge', size: res.size });
            return;
          }
          if (res.error === 'binary') {
            setState({ identity: loadIdentity, status: 'binary' });
            return;
          }
          if (res.error === 'outsideSandbox') {
            setState({ identity: loadIdentity, status: 'outsideSandbox' });
            return;
          }
          setState({ identity: loadIdentity, status: 'error', message: String(res.error ?? 'unknown') });
          return;
        }
        setState({
          identity: loadIdentity,
          status: 'ready',
          content: res.content ?? '',
          size: res.size,
          readOnly: enforcedReadOnly || !!res.readOnly,
        });
        setDraft(res.content ?? '');
        setSize(res.size);
      })
      .catch((err) => {
        if (cancelled) return;
        setState({
          identity: loadIdentity,
          status: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [file, loadIdentity, enforcedReadOnly, tabs, unsupportedPreviewFormat, isRichDocumentPreview, richPreview, richPreviewLimitTarget]);

  const effectiveReadOnly = state.status === 'ready' ? state.readOnly : true;
  const allowSystemActions = !file.attachmentFileRef && !file.workspaceFileRef;
  const dirty =
    state.status === 'ready' && !state.readOnly && draft != null && draft !== state.content;

  const handleSave = useCallback(async () => {
    if (!dirty || draft == null) return;
    setSaving(true);
    try {
      const res = await writeTextFile(file.filePath, draft);
      if (!res.ok) throw new Error(res.error ?? 'unknown');
      setState({ identity: loadIdentity, status: 'ready', content: draft, size, readOnly: false });
      toast.success(t('filePreview.toast.saved', 'Saved to disk'));
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      const localized =
        code === 'outsideSandbox'
          ? t('filePreview.errors.outsideSandbox', 'Path is outside the workspace; write denied')
          : code === 'readOnlyRoot'
            ? t('filePreview.errors.readOnlyRoot', 'This file is in a read-only location (such as a built-in skill) and cannot be edited')
            : t('filePreview.toast.saveFailed', { defaultValue: 'Save failed: {{error}}', error: code });
      toast.error(localized);
    } finally {
      setSaving(false);
    }
  }, [file, loadIdentity, dirty, draft, size, t]);

  const handleRevert = useCallback(() => {
    if (storedState.identity !== loadIdentity || storedState.status !== 'ready') return;
    setDraft(storedState.content);
  }, [storedState, loadIdentity]);

  const handleOpenInFinder = useCallback(() => {
    revealFile(file).catch(() => {
      toast.error(t('filePreview.errors.openInFinderFailed', 'Could not reveal in file manager'));
    });
  }, [file, t]);

  const handleOpenDirectly = useCallback(async () => {
    try {
      await confirmAndOpenFile({
        filePath: file.filePath,
        fileName: file.fileName,
        size,
        t,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast.error(t('filePreview.errors.openFailed', { defaultValue: 'Open failed: {{error}}', error: message }));
    }
  }, [file, size, t]);

  const renderUnsupportedFormat = () => {
    const directOpen = allowSystemActions && shouldOfferDirectOpenFallback(file.ext, size);
    return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-black/5 text-muted-foreground dark:bg-white/10"><FileQuestion className="h-6 w-6" /></div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-foreground">
          {directOpen
            ? t('filePreview.errors.largeBinaryOpenTitle', 'This file is too large for inline preview')
            : t('filePreview.errors.unsupportedFormatTitle', 'This file format is not supported for inline preview')}
        </p>
        {allowSystemActions && <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
          {directOpen
            ? t('filePreview.errors.largeBinaryOpenHint', {
              defaultValue: 'This file is {{size}}. ClawX does not provide an inline preview for it. You can confirm to open it directly in your system default app.',
              size: formatFileSize(size ?? 0) || '> 2MB',
            })
            : t(
              'filePreview.errors.unsupportedFormatHint',
              'Open this file in your file manager.',
            )}
        </p>}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {directOpen && (
          <Button size="sm" onClick={handleOpenDirectly}>
            {t('filePreview.actions.openDirectly', 'Open directly')}
          </Button>
        )}
        {allowSystemActions && <Button variant="outline" size="sm" onClick={handleOpenInFinder}>
          <FolderOpen className="mr-2 h-4 w-4" />
          {t('filePreview.actions.openInFinder', 'Show in file manager')}
        </Button>}
      </div>
    </div>
  );
  };

  const renderBody = () => {
    if (unsupportedPreviewFormat) {
      return renderUnsupportedFormat();
    }
    if (state.status === 'loading') {
      return (
        <div className="flex h-full items-center justify-center">
          <LoadingSpinner />
        </div>
      );
    }
    if (state.status === 'tooLarge') {
      const directOpen = allowSystemActions && shouldOfferDirectOpenFallback(file.ext, state.size ?? size);
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
          <p>
            {directOpen
              ? t('filePreview.errors.largeBinaryOpenHint', {
                defaultValue: 'This file is {{size}}. ClawX does not provide an inline preview for it. You can confirm to open it directly in your system default app.',
                size: formatFileSize(state.size ?? size ?? 0) || '> 2MB',
              })
              : t('filePreview.errors.tooLarge', {
                defaultValue: 'File is too large ({{size}}); preview disabled',
                size: formatFileSize(state.size ?? 0) || '> 2MB',
              })}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {directOpen && (
              <Button size="sm" onClick={handleOpenDirectly}>
                {t('filePreview.actions.openDirectly', 'Open directly')}
              </Button>
            )}
            {allowSystemActions && <Button variant="outline" size="sm" onClick={handleOpenInFinder}>
              <FolderOpen className="mr-2 h-4 w-4" />
              {t('filePreview.actions.openInFinder', 'Show in file manager')}
            </Button>}
          </div>
        </div>
      );
    }
    if (state.status === 'binary') {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
          <p>{t('filePreview.errors.binary', 'Binary files do not support text preview')}</p>
          {allowSystemActions && <Button variant="outline" size="sm" onClick={handleOpenInFinder}>
            <FolderOpen className="mr-2 h-4 w-4" />
            {t('filePreview.actions.openInFinder', 'Show in file manager')}
          </Button>}
        </div>
      );
    }
    if (state.status === 'outsideSandbox') {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10 text-amber-500">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-foreground">
              {t('filePreview.errors.outsideSandboxTitle', 'Unable to read this file')}
            </p>
            {allowSystemActions && <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              {t(
                'filePreview.errors.outsideSandboxHint',
                'ClawX cannot read this path. The file may have been moved, deleted, or may not be accessible to the current account. You can inspect it in your file manager.',
              )}
            </p>}
          </div>
          {allowSystemActions && <Button variant="outline" size="sm" onClick={handleOpenInFinder}>
            <FolderOpen className="mr-2 h-4 w-4" />
            {t('filePreview.actions.openInFinder', 'Show in file manager')}
          </Button>}
        </div>
      );
    }
    if (state.status === 'error') {
      const errMsg = state.message;
      const hint =
        errMsg === 'notFound'
          ? t('filePreview.errors.notFound', 'File not found')
          : t('filePreview.errors.loadFailed', { defaultValue: 'Load failed: {{error}}', error: errMsg });
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
          <p>{hint}</p>
          {allowSystemActions && <Button variant="outline" size="sm" onClick={handleOpenInFinder}>
            <FolderOpen className="mr-2 h-4 w-4" />
            {t('filePreview.actions.openInFinder', 'Show in file manager')}
          </Button>}
        </div>
      );
    }

    return (
      <div className="h-full min-h-0">
          {tabs.includes('source') && (
            <TabsContent value="source" className="m-0 h-full">
              {richPreview === 'image' ? (
                <ImageViewer
                  filePath={file.filePath}
                  fileName={file.fileName}
                  attachmentFileRef={file.attachmentFileRef}
                  workspaceFileRef={file.workspaceFileRef}
                />
              ) : (
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center">
                      <LoadingSpinner />
                    </div>
                  }
                >
                  <MonacoViewerLazy
                    filePath={file.filePath}
                    value={draft ?? ''}
                    readOnly={effectiveReadOnly}
                    onChange={effectiveReadOnly ? undefined : (next) => setDraft(next)}
                  />
                </Suspense>
              )}
            </TabsContent>
          )}
          {tabs.includes('preview') && (
            <TabsContent value="preview" forceMount={isHtmlPreviewExt(file.ext) ? true : undefined} className={cn('m-0 h-full overflow-auto', isHtmlPreviewExt(file.ext) && tab !== 'preview' && 'hidden')}>
              {richPreview === 'image' ? (
                <ImageViewer
                  filePath={file.filePath}
                  fileName={file.fileName}
                  attachmentFileRef={file.attachmentFileRef}
                  workspaceFileRef={file.workspaceFileRef}
                />
              ) : richPreview === 'pdf' ? (
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center">
                      <LoadingSpinner />
                    </div>
                  }
                >
                  <PdfViewerLazy
                    filePath={file.filePath}
                    fileName={file.fileName}
                    attachmentFileRef={file.attachmentFileRef}
                    workspaceFileRef={file.workspaceFileRef}
                  />
                </Suspense>
              ) : richPreview === 'sheet' ? (
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center">
                      <LoadingSpinner />
                    </div>
                  }
                >
                  <SheetViewerLazy
                    filePath={file.filePath}
                    fileName={file.fileName}
                    attachmentFileRef={file.attachmentFileRef}
                    workspaceFileRef={file.workspaceFileRef}
                  />
                </Suspense>
              ) : richPreview === 'docx' ? (
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center">
                      <LoadingSpinner />
                    </div>
                  }
                >
                  <DocxViewerLazy
                    filePath={file.filePath}
                    fileName={file.fileName}
                    attachmentFileRef={file.attachmentFileRef}
                    workspaceFileRef={file.workspaceFileRef}
                    onTooLarge={handleOfficeTooLarge}
                  />
                </Suspense>
              ) : richPreview === 'pptx' ? (
                // CSS hidden is insufficient: pptxviewjs@1.1.9 shares Renderer-global processor/ZIP state.
                // See harness/reference/office-document-preview.md#single-pptx-instance.
                active ? (
                  <Suspense
                    fallback={
                      <div className="flex h-full items-center justify-center">
                        <LoadingSpinner />
                      </div>
                    }
                  >
                    <PptxViewerLazy
                      filePath={file.filePath}
                      fileName={file.fileName}
                      attachmentFileRef={file.attachmentFileRef}
                      workspaceFileRef={file.workspaceFileRef}
                      onTooLarge={handleOfficeTooLarge}
                      initialSlideIndex={initialPptxSlideIndex}
                      onSlideIndexChange={onPptxSlideIndexChange}
                    />
                  </Suspense>
                ) : null
              ) : file.contentType === 'document' ? (
                isHtmlPreviewExt(file.ext) ? (
                  <HtmlPreviewAnchor file={file} active={active && tab === 'preview'} />
                ) : (
                  <MarkdownPreview source={draft ?? state.content} />
                )
              ) : (
                <div className="p-4 text-sm text-muted-foreground">
                  {t('filePreview.errors.noPreview', 'No preview available for this file')}
                </div>
              )}
            </TabsContent>
          )}
      </div>
    );
  };

  return (
    <Tabs
      value={tab}
      onValueChange={(next) => setTab(next as Tab)}
      className="flex h-full min-h-0 flex-col"
    >
      {!hideHeader && (
      <header
        data-testid="file-preview-header"
        className={
          singleLineHeader
            ? 'flex min-h-11 shrink-0 items-center justify-between gap-2 px-3 py-2'
            : compact
            ? 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-black/5 px-3 py-2 dark:border-white/10'
            : 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-black/5 px-5 py-3 dark:border-white/10'
        }
        style={headerLeftInset == null ? undefined : { paddingLeft: headerLeftInset }}
      >
        <div className={cn(
          'flex min-w-0 flex-1 items-center gap-2',
          !singleLineHeader && 'basis-40',
          singleLineHeader && leadingHeader && 'gap-1',
        )}>
          {leadingHeader}
          <FilePreviewIcon
            contentType={file.contentType}
            mimeType={file.mimeType}
            ext={file.ext}
            className={cn("shrink-0 text-muted-foreground", singleLineHeader ? "h-4 w-4" : "h-5 w-5")}
          />
          {singleLineHeader ? (
            <h2 aria-label={file.fileName} aria-description={displayPath} className="flex min-w-0 flex-1 overflow-hidden whitespace-nowrap text-xs">
              {directory && <span data-testid="file-preview-directory" className="min-w-0 truncate font-normal text-muted-foreground">{directory}</span>}
              <span data-testid="file-preview-filename" className="max-w-full shrink-0 truncate font-medium text-foreground">{file.fileName}</span>
            </h2>
          ) : (
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">{file.fileName}</h2>
              <p className="truncate text-xs text-muted-foreground" title={previewDisplayPath(file)}>{previewDisplayPath(file)}</p>
            </div>
          )}
        </div>
        <div className={cn("flex items-center gap-1", singleLineHeader ? "min-w-0 max-w-[65%]" : "max-w-full shrink-0 overflow-x-auto")}>
          {state.status === 'ready' && tabs.length > 1 && (
            <TabsList className={singleLineHeader ? "h-7 min-w-0 justify-start overflow-x-auto" : "h-8 shrink-0"} data-testid="file-preview-view-tabs">
              {tabs.map((id) => (
                <TabsTrigger key={id} value={id} className="shrink-0 px-2.5 py-1 text-xs">
                  {id === 'source' && t('filePreview.tabs.source', 'Source')}
                  {id === 'preview' && t('filePreview.tabs.preview', 'Preview')}
                </TabsTrigger>
              ))}
            </TabsList>
          )}
          {!effectiveReadOnly && state.status === 'ready' && (
            <>
              <Button variant="ghost" size="sm" onClick={handleRevert} disabled={!dirty || saving}>
                <Undo2 className="mr-1 h-3.5 w-3.5" />
                {t('filePreview.actions.revert', 'Revert')}
              </Button>
              <Button size="sm" onClick={handleSave} disabled={!dirty || saving}>
                <Save className="mr-1 h-3.5 w-3.5" />
                {saving ? t('filePreview.actions.saving', 'Saving...') : t('filePreview.actions.save', 'Save')}
              </Button>
            </>
          )}
          {trailingHeader}
        </div>
      </header>
      )}
      <div data-testid="file-preview-content" className="min-h-0 flex-1">{bodyOverride ?? renderBody()}</div>
    </Tabs>
  );
}

export default FilePreviewBody;
