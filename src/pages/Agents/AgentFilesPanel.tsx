import { lazy, Suspense, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { SplitPanelLayout } from '@/components/ui/split-panel-layout';
import { AGENT_CONTEXT_FILES, type AgentWorkspaceSnapshot } from '@/lib/agent-workspace';
import { cn } from '@/lib/utils';
import type { FilePreviewTarget } from '@/components/file-preview/types';

const WorkspacePreview = lazy(() => import('@/components/file-preview/FilePreviewSurface').then(module => ({ default: module.FilePreviewSurface })));
const contextFileNames = new Set<string>(AGENT_CONTEXT_FILES);

export function AgentFilesPanel({ workspace, active, revision, editingStyle, onEdit, editor, editorActions, navigationHeader }: {
  workspace?: AgentWorkspaceSnapshot;
  active: boolean;
  revision: number;
  editingStyle: boolean;
  onEdit?: () => void;
  editor: ReactNode;
  editorActions: ReactNode;
  navigationHeader?: ReactNode;
}) {
  const { t } = useTranslation('agents');
  const { t: tChat } = useTranslation('chat');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const [memoryExpanded, setMemoryExpanded] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const folderRef = useRef<HTMLButtonElement>(null);
  const lastFileRef = useRef<HTMLButtonElement | null>(null);
  const returnToTree = useRef(false);
  const memoryId = useId();
  const files = workspace?.files ?? [];
  const contextFiles = files.filter(file => contextFileNames.has(file.fileName));
  const memoryFiles = files.filter(file => !contextFileNames.has(file.fileName));
  const selectedFile = files.find(file => file.filePath === selectedPath) ?? files.find(file => file.fileName === 'SOUL.md') ?? files[0] ?? null;
  const selectedSoul = selectedFile?.fileName === 'SOUL.md';
  const hasMemoryDirectory = !!workspace?.memoryDirectory || !!workspace?.memoryError || memoryFiles.length > 0;
  const visibleFiles = memoryExpanded ? files : contextFiles;
  const treeTabStop = focusedPath === 'memory' && hasMemoryDirectory ? 'memory'
    : visibleFiles.some(file => file.filePath === focusedPath) ? focusedPath
    : visibleFiles.find(file => file.filePath === selectedFile?.filePath)?.filePath ?? contextFiles[0]?.filePath ?? 'memory';

  useEffect(() => {
    if (!showPreview && returnToTree.current) {
      returnToTree.current = false;
      lastFileRef.current?.focus();
    }
  }, [showPreview]);

  const backToFiles = () => { returnToTree.current = true; setShowPreview(false); };
  const treeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'));
    const row = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="treeitem"]');
    if (!row) return;
    const index = rows.indexOf(row);
    let next: HTMLButtonElement | undefined;
    if (event.key === 'ArrowDown') next = rows[Math.min(index + 1, rows.length - 1)];
    if (event.key === 'ArrowUp') next = rows[Math.max(index - 1, 0)];
    if (event.key === 'Home') next = rows[0];
    if (event.key === 'End') next = rows.at(-1);
    if (event.key === 'ArrowRight' && row === folderRef.current) {
      if (memoryExpanded) next = rows[index + 1];
      else setMemoryExpanded(true);
      event.preventDefault();
    }
    if (event.key === 'ArrowLeft') {
      if (row === folderRef.current) setMemoryExpanded(false);
      else if (row.getAttribute('aria-level') === '2') next = folderRef.current ?? undefined;
      event.preventDefault();
    }
    if (next) { event.preventDefault(); next.focus(); }
  };
  const renderFile = (file: FilePreviewTarget, nested = false) => {
    const selected = selectedFile?.filePath === file.filePath;
    return <Button key={file.filePath} type="button" role="treeitem" aria-level={nested ? 2 : 1} aria-selected={selected}
      aria-label={t('profile.viewFile', { file: file.fileName })} title={file.fileName}
      tabIndex={treeTabStop === file.filePath ? 0 : -1}
      variant="ghost" size="sm" className={cn('h-9 w-full justify-start gap-1.5 pr-2 text-left font-normal focus-visible:ring-inset focus-visible:ring-offset-0', nested ? 'pl-10' : 'pl-7', selected && 'bg-accent hover:bg-accent dark:hover:bg-accent')}
      onFocus={() => setFocusedPath(file.filePath)} onClick={event => { lastFileRef.current = event.currentTarget; setSelectedPath(file.filePath); setShowPreview(true); }}>
      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="min-w-0 truncate">{file.fileName}</span>
    </Button>;
  };
  const backButton = <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 sm:hidden" data-testid="agent-files-back"
    aria-label={tChat('workspace.browseFiles')} title={tChat('workspace.browseFiles')} onClick={backToFiles}><ArrowLeft className="h-4 w-4" /></Button>;

  return <SplitPanelLayout label={t('detailTabs.profile')} navigationTestId="agent-files-navigation" listTestId="agent-file-list"
    navigationHeader={navigationHeader}
    detailTestId="agent-file-preview" detailLayout="preview" compactView={showPreview ? 'detail' : 'navigation'}
    navigation={<div role="tree" aria-label={t('detailTabs.profile')} onKeyDown={treeKeyDown} className="space-y-1">
      {contextFiles.map(file => renderFile(file))}
      {hasMemoryDirectory && <>
        <Button ref={folderRef} type="button" role="treeitem" aria-level={1} aria-expanded={memoryExpanded} aria-controls={memoryId}
          aria-owns={memoryExpanded ? memoryId : undefined} aria-label={t('profile.memoryTitle')} data-testid="agent-memory-folder"
          tabIndex={treeTabStop === 'memory' ? 0 : -1}
          variant="ghost" size="sm" className="h-9 w-full justify-start gap-1.5 px-2 text-left font-normal"
          onFocus={() => setFocusedPath('memory')} onClick={() => setMemoryExpanded(value => !value)}>
          {memoryExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
          {memoryExpanded ? <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" /> : <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />}
          <span className="truncate">memory</span>{!workspace?.memoryError && <span data-testid="agent-memory-count" className="ml-auto text-meta tabular-nums text-muted-foreground">{memoryFiles.length}</span>}
        </Button>
        {memoryExpanded && <div id={memoryId} role="group" className="space-y-1" data-testid="agent-memory-list">
          {memoryFiles.map(file => renderFile(file, true))}
          {!memoryFiles.length && <p className="px-3 py-2 text-sm text-muted-foreground">{t(workspace?.memoryError ? 'profile.memoryUnavailable' : 'profile.memoryHint')}</p>}
        </div>}
      </>}
      {!files.length && <p className="px-2 py-2 text-sm text-muted-foreground">{t(workspace === undefined ? 'profile.loadingFiles' : workspace.error ? 'profile.filesUnavailable' : 'profile.noFiles')}</p>}
    </div>}>
    {selectedFile ? <>
      {selectedSoul && workspace?.readOnly && <p className="shrink-0 border-b border-border px-3 py-2 text-sm text-muted-foreground">{t('profile.readOnlyStyle')}</p>}
      <Suspense fallback={<p className="p-5 text-sm text-muted-foreground">{t('profile.loadingFiles')}</p>}>
        <WorkspacePreview file={selectedFile} active={active} revision={revision} leadingHeader={backButton}
          bodyOverride={selectedSoul && editingStyle ? editor : undefined}
          trailingHeader={selectedSoul && !workspace?.readOnly && (editingStyle ? editorActions : <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5" disabled={!onEdit} onClick={onEdit}><Pencil className="h-3.5 w-3.5" />{t('profile.editStyle')}</Button>)} />
      </Suspense>
    </> : <div className="flex min-h-0 flex-1 flex-col"><div className="shrink-0 border-b border-border px-3 py-2 sm:hidden">{backButton}</div><div className="flex flex-1 items-center justify-center p-5"><p className="text-sm text-muted-foreground">{t(workspace === undefined ? 'profile.loadingFiles' : workspace.error ? 'profile.filesUnavailable' : 'profile.noFiles')}</p></div></div>}
  </SplitPanelLayout>;
}
