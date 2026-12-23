/**
 * Chat Input Component
 * Lexical composer with send button and universal file upload support.
 * Enter to send, Shift+Enter for new line.
 * Supports: native file picker, clipboard paste, drag & drop.
 * Files are staged through the typed Host API and included as local media
 * references in the ACP session/prompt request.
 */
import {
  useState, useRef, useEffect, useCallback, useMemo,
  type SetStateAction,
} from 'react';
import { CircleAlert, SendHorizontal, Square, X, Paperclip, FileText, Film, Music, FileArchive, File, FolderOpen, Loader2, Bot, ChevronDown } from 'lucide-react';
import { Button, ghostButtonHoverBackground } from '@/components/ui/button';
import * as DropdownMenu from '@/components/ui/dropdown-menu';
import { hasFloatingSurface } from '@/components/ui/floating-ui';
import { Popover, PopoverTrigger } from '@/components/ui/popover';
import { MenuSelectionIndicator } from '@/components/ui/menu-selection';
import { menuOptionStateClass } from '@/components/ui/menu-selection-styles';
import { ComposerEditor, type ComposerEditorHandle } from '@/components/composer/ComposerEditor';
import { availableChatCommands } from '@/components/composer/chat-commands';
import { ComposerSkillPopoverContent } from '@/components/composer/ComposerSkillPopover';
import { SkillIcon } from '@/components/skills/SkillIcon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hostApi } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import { useGatewayStore } from '@/stores/gateway';
import { useSettingsStore } from '@/stores/settings';
import { useAgentsStore } from '@/stores/agents';
import { useChatStore } from '@/stores/chat';
import { EMPTY_DRAFT_ATTACHMENTS, useComposerDraftStore, type FailedPrompt } from '@/stores/composer-drafts';
import type { FileAttachment } from '@/types/attachment';
export type { FileAttachment } from '@/types/attachment';
import { useArtifactPanel } from '@/stores/artifact-panel';
import { buildPreviewTarget } from '@/components/file-preview/build-preview-target';
import { useProviderStore } from '@/stores/providers';
import { buildConfiguredModelOptions, formatModelRefLabel } from '@/lib/model-options';
import { getSessionModelSelectionError, readSessionModel, useSessionModel } from './session-model';
import { getPromptSessionKey, getPromptWorkspacePath } from '@/stores/chat/session-key-utils';
import type { AgentSummary } from '@/types/agent';
import type { QuickAccessSkill } from '@/types/skill';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { rendererExtensionRegistry } from '@/extensions/registry';
import { collectDroppedFiles, collectPastedFileNames, orderClipboardPathsForPaste } from '@/lib/collect-dropped-files';
import { fetchQuickAccessSkills, getCachedQuickAccessSkills } from '@/lib/quick-access-skills';
import { DEFAULT_WORKSPACE_CWD, isDefaultWorkspacePath, normalizeWorkspacePath } from '@/lib/workspace-context';
import type { AcpCurrentPlan } from '@/lib/acp/current-plan';
import { useVoiceDictation } from '@/hooks/useVoiceDictation';
import { VoiceDictationButton } from '@/components/voice/VoiceDictationButton';
import { MicrophonePermissionDialog } from '@/components/voice/MicrophonePermissionDialog';
import type { AsrMicrophoneAccessResult } from '@shared/host-api/contract';
import { ModelIcon } from '@/components/common/ModelIcon';
import { ModelPicker } from '@/components/common/ModelPicker';
import { ThinkingStrengthPicker } from './ThinkingStrengthPicker';
import { getThinkingStrengthLabels } from './thinking-strength-labels';
import { AcpSessionPlan } from './AcpSessionPlan';
import { AcpSubagentSessions, type AcpSubagentSession } from './AcpSubagentSessions';

// ── Types ────────────────────────────────────────────────────────

export interface ChatWorkspaceOption {
  path: string;
  label: string;
}

type ComposerExpandedPanel = 'subagents' | 'plan' | null;

interface ChatInputProps {
  availableCommands?: readonly unknown[];
  welcome?: boolean;
  onSend: (text: string, attachments?: FileAttachment[], targetAgentId?: string | null) => void | Promise<boolean | { error: string }>;
  onSelectAgent?: (agentId: string) => void;
  agentSelectionRequired?: boolean;
  onStop?: () => void;
  isPromptInTimeline?: (id: string) => boolean;
  draft?: string;
  draftKey?: string;
  onDraftChange?: (update: SetStateAction<string>) => void;
  disabled?: boolean;
  /** Permit editing while the initial destination is still being resolved. */
  sendDisabled?: boolean;
  sending?: boolean;
  statusOnly?: boolean;
  imageGenerating?: boolean;
  workspaceLabel?: string;
  workspacePath?: string;
  workspaceOptions?: ChatWorkspaceOption[];
  workspaceReadOnly?: boolean;
  onSelectWorkspace?: (path: string) => void;
  contextUsage?: unknown;
  currentPlan?: AcpCurrentPlan | null;
  subagentSessions?: AcpSubagentSession[];
  onSelectSubagent?: (sessionKey: string) => void;
}

// ── Helpers ──────────────────────────────────────────────────────

const DIRECTORY_MIME_TYPE = 'application/x-directory';

type ContextUsage = {
  used: number;
  size: number;
  percent: number;
};

function getContextUsage(value: unknown, modelContextWindow?: number): ContextUsage | null {
  if (!value || typeof value !== 'object') return null;
  const { used, size: reportedSize } = value as Record<string, unknown>;
  if (
    typeof used !== 'number'
    || typeof reportedSize !== 'number'
    || !Number.isFinite(used)
    || !Number.isFinite(reportedSize)
    || used < 0
    || reportedSize <= 0
  ) return null;

  const size = typeof modelContextWindow === 'number'
    && Number.isFinite(modelContextWindow)
    && modelContextWindow > 0
    ? Math.floor(modelContextWindow)
    : reportedSize;
  return {
    used,
    size,
    percent: Math.min(100, Math.max(0, (used / size) * 100)),
  };
}

function createContextTokenFormatter(locale?: string) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return (tokens: number) => {
    const thousands = tokens / 1_000;
    return thousands > 0 && thousands < 0.1
      ? `< ${number.format(0.1)} K`
      : `${number.format(thousands)} K`;
  };
}

function ContextUsageIndicator({
  usage,
  label,
}: {
  usage: ContextUsage;
  label: string;
}) {
  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  const roundedPercent = Math.round(usage.percent);
  const strokeDashoffset = circumference * (1 - usage.percent / 100);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="progressbar"
          tabIndex={0}
          data-testid="chat-composer-context-usage"
          data-percent={roundedPercent}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={roundedPercent}
          aria-valuetext={label}
          className="inline-flex shrink-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
        >
          <svg viewBox="0 0 20 20" className="size-5 text-primary" aria-hidden="true">
            <circle cx="10" cy="10" r={radius} fill="none" stroke="currentColor" strokeWidth="2" className="text-black/10 dark:text-white/15" />
            <circle
              cx="10"
              cy="10"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              transform="rotate(-90 10 10)"
            />
          </svg>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function FileIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  if (mimeType === DIRECTORY_MIME_TYPE) return <FolderOpen className={className} />;
  if (mimeType.startsWith('video/')) return <Film className={className} />;
  if (mimeType.startsWith('audio/')) return <Music className={className} />;
  if (mimeType.startsWith('text/') || mimeType === 'application/json' || mimeType === 'application/xml') return <FileText className={className} />;
  if (mimeType.includes('zip') || mimeType.includes('compressed') || mimeType.includes('archive') || mimeType.includes('tar') || mimeType.includes('rar') || mimeType.includes('7z')) return <FileArchive className={className} />;
  if (mimeType === 'application/pdf') return <FileText className={className} />;
  return <File className={className} />;
}

/**
 * Read a browser File object as base64 string (without the data URL prefix).
 */
function readFileAsBase64(file: globalThis.File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      if (!dataUrl || !dataUrl.includes(',')) {
        reject(new Error(`Invalid data URL from FileReader for ${file.name}`));
        return;
      }
      const base64 = dataUrl.split(',')[1];
      if (!base64) {
        reject(new Error(`Empty base64 data for ${file.name}`));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

// ── Component ────────────────────────────────────────────────────

export function ChatInput({
  availableCommands,
  welcome = false,
  onSend,
  onSelectAgent,
  agentSelectionRequired = false,
  onStop,
  isPromptInTimeline,
  draft,
  draftKey,
  onDraftChange,
  disabled = false,
  sendDisabled = false,
  sending = false,
  statusOnly = false,
  imageGenerating = false,
  workspaceLabel,
  workspacePath,
  workspaceOptions = [],
  workspaceReadOnly = false,
  onSelectWorkspace,
  contextUsage,
  currentPlan,
  subagentSessions = [],
  onSelectSubagent,
}: ChatInputProps) {
  const { t, i18n } = useTranslation(['chat', 'skills']);
  const [uncontrolledInput, setUncontrolledInput] = useState('');
  const input = onDraftChange ? (draft ?? '') : uncontrolledInput;
  const setInput = useCallback((update: SetStateAction<string>) => {
    if (onDraftChange) onDraftChange(update);
    else setUncontrolledInput(update);
  }, [onDraftChange]);
  const [localAttachments, setLocalAttachments] = useState<FileAttachment[]>([]);
  const draftAttachments = useComposerDraftStore(state => draftKey ? state.attachments[draftKey] ?? EMPTY_DRAFT_ATTACHMENTS : EMPTY_DRAFT_ATTACHMENTS);
  const attachments = draftKey ? draftAttachments : localAttachments;
  const setAttachments = useCallback((update: SetStateAction<FileAttachment[]>) => {
    if (draftKey) useComposerDraftStore.getState().setAttachments(draftKey, update);
    else setLocalAttachments(update);
  }, [draftKey]);
  const updateAttachment = useCallback((id: string, update: Partial<FileAttachment>) => {
    if (draftKey) useComposerDraftStore.getState().updateAttachment(id, update);
    else setLocalAttachments(items => items.map(item => item.id === id ? { ...item, ...update } : item));
  }, [draftKey]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [quickSkills, setQuickSkills] = useState<QuickAccessSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [loadedSkillsScope, setLoadedSkillsScope] = useState('');
  const skillsRequestRef = useRef(0);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [admitting, setAdmitting] = useState(false);
  const [clipboardRecoveryCounts, setClipboardRecoveryCounts] = useState<Record<string, number>>({});
  const admissionInFlight = useRef(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const chatCommands = useMemo(() => availableChatCommands(availableCommands), [availableCommands]);
  const clipboardRecoveryPending = useRef(new Map<string, number>());
  const contextUsageSourceRef = useRef<{ value: unknown; modelRef: string | null } | undefined>(undefined);
  const gatewayStatus = useGatewayStore((s) => s.status);
  const devModeUnlocked = useSettingsStore((s) => s.devModeUnlocked);
  const agents = useAgentsStore((s) => s.agents);
  const defaultModelRef = useAgentsStore((s) => s.defaultModelRef);
  const providerAccounts = useProviderStore((s) => s.accounts);
  const providerStatuses = useProviderStore((s) => s.statuses);
  const providerDefaultAccountId = useProviderStore((s) => s.defaultAccountId);
  const providerVendors = useProviderStore((s) => s.vendors);
  const refreshProviderSnapshot = useProviderStore((s) => s.refreshProviderSnapshot);
  const currentAgentId = useChatStore((s) => agentSelectionRequired ? '' : s.currentAgentId);
  const currentSessionKey = useChatStore((s) => s.currentSessionKey);
  const failedPrompts = useComposerDraftStore((s) => s.failedPrompts[currentSessionKey]);
  const submissionPending = useComposerDraftStore((s) => !!s.submissions[currentSessionKey]?.length);
  const sessions = useChatStore((s) => s.sessions);
  const composerSessionRef = useRef(currentSessionKey);
  composerSessionRef.current = currentSessionKey;
  const currentAgent = useMemo(
    () => (agents ?? []).find((agent) => agent.id === currentAgentId) ?? null,
    [agents, currentAgentId],
  );
  const currentAgentName = agentSelectionRequired ? t('composer.executionAgentTitle') : currentAgent?.name ?? currentAgentId;
  const agentPickerLabel = agentSelectionRequired ? currentAgentName : t('composer.executionAgent', { agent: currentAgentName });
  const modelOptions = useMemo(
    () => buildConfiguredModelOptions(
      providerAccounts,
      providerStatuses,
      providerVendors,
      providerDefaultAccountId,
    ),
    [providerAccounts, providerDefaultAccountId, providerStatuses, providerVendors],
  );
  const currentSession = sessions?.find((session) => session.key === currentSessionKey);
  const agentModelRef = currentAgent?.modelRef || defaultModelRef;
  const sessionModel = useSessionModel(currentSessionKey, currentSession,
    gatewayStatus.state === 'running' && gatewayStatus.gatewayReady !== false, sending, agentModelRef);
  const effectiveModelRef = sessionModel.value?.modelRef || sessionModel.value?.effectiveModelRef || agentModelRef;
  const thinking = sessionModel.thinking;
  const thinkingLabels = thinking?.levels.length ? getThinkingStrengthLabels(thinking, t) : undefined;
  const hasModelPickerContent = modelOptions.length > 0 || !!thinkingLabels || sessionModel.thinkingLoading;
  const currentModelLabel = useMemo(() => {
    const matchedOption = modelOptions.find((option) => option.modelRef === effectiveModelRef);
    return matchedOption?.modelId || (effectiveModelRef ? formatModelRefLabel(effectiveModelRef) : t('composer.pickModel'));
  }, [effectiveModelRef, modelOptions, t]);
  const showAgentPicker = agents.length > 0;
  const showModelPicker = hasModelPickerContent || !!sessionModel.value?.modelRef;
  const chatComposerStatusComponents = rendererExtensionRegistry.getChatComposerStatusComponents();
  const isGatewayUsable = gatewayStatus.state === 'running' && gatewayStatus.gatewayReady !== false;
  const inputDisabled = disabled || admitting;
  const attachmentsLocked = inputDisabled;
  const gatewayUnavailable = !isGatewayUsable;
  const workspaceSelectorDisabled = workspaceReadOnly || inputDisabled || sending || !onSelectWorkspace;
  const openArtifactPreview = useArtifactPanel((s) => s.openPreview);
  const navigate = useNavigate();
  const [microphoneAccess, setMicrophoneAccess] = useState<AsrMicrophoneAccessResult | null>(null);
  const {
    status: voiceStatus,
    elapsedSeconds: voiceElapsedSeconds,
    toggle: toggleVoiceDictation,
    cancel: cancelVoiceDictation,
    getLevels: getVoiceLevels,
  } = useVoiceDictation({
    disabled: !devModeUnlocked || inputDisabled || sending || microphoneAccess !== null,
    onPermissionBlocked: setMicrophoneAccess,
    onUnconfigured: () => {
      toast.info(t('composer.voiceNotConfigured'));
      navigate('/models?tab=voice');
    },
    onError: (code) => {
      toast.error(t(`composer.voiceError.${code}`, { defaultValue: t('composer.voiceError.REQUEST') }));
    },
    onTranscribed: (text) => { editorRef.current?.insertText(text); },
  });
  useEffect(() => () => { cancelVoiceDictation(); }, [draftKey, cancelVoiceDictation]);

  if (contextUsageSourceRef.current?.value !== contextUsage) {
    contextUsageSourceRef.current = { value: contextUsage, modelRef: effectiveModelRef };
  }
  const contextWindowOverride = contextUsageSourceRef.current?.modelRef === effectiveModelRef
    ? undefined
    : sessionModel.value?.contextWindow ?? (!sessionModel.value?.modelRef ? currentAgent?.contextWindow : undefined);
  const activeContextUsage = getContextUsage(contextUsage, contextWindowOverride);
  const formatContextTokens = useMemo(
    () => createContextTokenFormatter(i18n.resolvedLanguage),
    [i18n.resolvedLanguage],
  );
  const contextUsageLabel = activeContextUsage
    ? t('composer.contextUsage', {
      percentage: new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'percent', maximumFractionDigits: 0 }).format(activeContextUsage.percent / 100),
      used: formatContextTokens(activeContextUsage.used),
      total: formatContextTokens(activeContextUsage.size),
    })
    : null;
  useEffect(() => {
    void refreshProviderSnapshot();
  }, [refreshProviderSnapshot]);

  useEffect(() => {
    if (gatewayStatus.state === 'running') return;
    let cancelled = false;
    hostApi.gateway.status()
      .then((status) => {
        if (cancelled) return;
        if (status.state === 'running') {
          void refreshProviderSnapshot();
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [gatewayStatus.state, refreshProviderSnapshot]);

  useEffect(() => {
    if (workspaceSelectorDisabled) {
      setWorkspaceMenuOpen(false);
    }
  }, [workspaceSelectorDisabled]);

  useEffect(() => {
    if (!inputDisabled) return;
    setPickerOpen(false);
    setSkillPickerOpen(false);
    setModelPickerOpen(false);
    setWorkspaceMenuOpen(false);
  }, [inputDisabled]);

  useEffect(() => {
    setModelPickerOpen(false);
  }, [currentSessionKey]);

  useEffect(() => {
    if (!hasModelPickerContent) setModelPickerOpen(false);
  }, [hasModelPickerContent]);

  const handlePickerOpenChange = useCallback((picker: 'agent' | 'skill' | 'model' | 'workspace', open: boolean) => {
    if (picker === 'workspace' && open && workspaceSelectorDisabled) return;
    const setters = { agent: setPickerOpen, skill: setSkillPickerOpen, model: setModelPickerOpen, workspace: setWorkspaceMenuOpen };
    if (open) {
      for (const [name, setOpen] of Object.entries(setters)) setOpen(name === picker);
    } else {
      setters[picker](false);
    }
  }, [workspaceSelectorDisabled]);

  const handlePickerCloseAutoFocus = useCallback((event: Event) => {
    event.preventDefault();
    if (hasFloatingSurface('open')) return;
    const active = document.activeElement;
    if (!active || active === document.body || active.closest('[data-slot="dropdown-menu-content"], [data-slot="popover-content"]')) {
      editorRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    setSkillPickerOpen(false);
    setWorkspaceMenuOpen(false);
    setSkillsError(null);
  }, [currentAgentId]);

  const quickSkillsScope = JSON.stringify([currentAgent?.id, currentAgent?.workspace, currentAgent?.agentDir]);
  const loadQuickSkills = useCallback(async (preferCache = false): Promise<QuickAccessSkill[]> => {
    const requestId = ++skillsRequestRef.current;
    if (!currentAgent) {
      setQuickSkills([]);
      setLoadedSkillsScope('');
      setSkillsLoading(false);
      setSkillsError(null);
      return [];
    }
    const context = { workspace: currentAgent.workspace, agentDir: currentAgent.agentDir };
    const cached = preferCache ? getCachedQuickAccessSkills(context) : undefined;
    setSkillsError(null);
    if (cached) {
      setQuickSkills(cached);
      setLoadedSkillsScope(quickSkillsScope);
      setSkillsLoading(false);
      return cached;
    }
    setSkillsLoading(true);
    try {
      const result = await fetchQuickAccessSkills(context, { preferCache });
      if (!result.success) throw new Error(result.error || 'Failed to load skills');
      const list = result.skills || [];
      if (requestId === skillsRequestRef.current) {
        setQuickSkills(list);
        setLoadedSkillsScope(quickSkillsScope);
      }
      return list;
    } catch (error) {
      if (requestId === skillsRequestRef.current) {
        setQuickSkills([]);
        setLoadedSkillsScope('');
        setSkillsError(String(error));
      }
      return [];
    } finally {
      if (requestId === skillsRequestRef.current) setSkillsLoading(false);
    }
  }, [currentAgent, quickSkillsScope]);

  const handleSkillTokenPreview = useCallback(async (skillName: string) => {
    let list = quickSkills;
    if (list.length === 0 && currentAgent) {
      list = await loadQuickSkills();
    }
    const skill = list.find((entry) => entry.name === skillName);
    if (!skill) {
      toast.error(
        t('composer.skillPreviewNotFound', 'Could not find this skill. Open the skill picker to refresh the list.'),
      );
      return;
    }
    openArtifactPreview(buildPreviewTarget(skill.manifestPath));
  }, [quickSkills, currentAgent, loadQuickSkills, openArtifactPreview, t]);

  useEffect(() => {
    if (!skillPickerOpen) return;
    void loadQuickSkills();
  }, [skillPickerOpen, loadQuickSkills]);

  useEffect(() => {
    if (welcome) void loadQuickSkills(true);
  }, [welcome, loadQuickSkills, draftKey]);

  const requestEditorSkills = useCallback(() => { void loadQuickSkills(true); }, [loadQuickSkills]);
  const selectWelcomeSkill = useCallback((name: string) => { editorRef.current?.insertSkill({ name }, true); }, []);

  // A shortcut from another page follows the same catalog and editor rules as a welcome chip.
  useEffect(() => {
    const { pendingSkill } = useComposerDraftStore.getState();
    if (!pendingSkill || pendingSkill.sessionKey !== draftKey || !welcome || skillsLoading) return;
    if (!skillsError && (loadedSkillsScope !== quickSkillsScope || inputDisabled || sending || voiceStatus !== 'idle')) return;
    useComposerDraftStore.setState({ pendingSkill: null });
    if (skillsError) toast.error(t('welcome.skillsFailed'));
    else if (!quickSkills.some(skill => skill.name === pendingSkill.name)) toast.error(t('welcome.skillUnavailable'));
    else selectWelcomeSkill(pendingSkill.name);
  }, [draftKey, welcome, skillsLoading, skillsError, loadedSkillsScope, quickSkillsScope, inputDisabled, sending, voiceStatus, quickSkills, selectWelcomeSkill, t]);

  const handleSelectModel = async (modelRef: string) => {
    if (!currentSessionKey || !currentAgent || sessionModel.writing || admissionInFlight.current) return;
    if (modelRef === sessionModel.value?.modelRef && !sessionModel.failed) return;
    try {
      await sessionModel.select(modelRef);
    } catch (error) {
      if (composerSessionRef.current === currentSessionKey) toast.error(t('composer.modelSwitchFailed', { error: String(error) }));
    }
  };

  const handleSelectWorkspace = useCallback((path: string) => {
    if (workspaceSelectorDisabled || !onSelectWorkspace) return;
    onSelectWorkspace(path);
    setWorkspaceMenuOpen(false);
  }, [onSelectWorkspace, workspaceSelectorDisabled]);

  const handleSelectDefaultWorkspace = useCallback(() => {
    handleSelectWorkspace(DEFAULT_WORKSPACE_CWD);
  }, [handleSelectWorkspace]);

  const handleChooseOtherWorkspace = useCallback(async () => {
    if (workspaceSelectorDisabled || !onSelectWorkspace) return;
    setWorkspaceMenuOpen(false);
    try {
      const result = await hostApi.dialog.open({
        title: t('composer.workspacePickerTitle'),
        buttonLabel: t('composer.workspacePickerButton'),
        defaultPath: workspacePath,
        properties: ['openDirectory', 'createDirectory'],
      });
      const selected = result.filePaths[0]?.trim();
      if (!result.canceled && selected) onSelectWorkspace(selected);
    } catch {
      toast.error(t('composer.workspacePickerFailed'));
    } finally {
      editorRef.current?.focus();
    }
  }, [onSelectWorkspace, t, workspacePath, workspaceSelectorDisabled]);

  // ── File staging via native dialog / Electron drag-drop paths ──

  const stagePathFiles = useCallback(async (filePaths: string[], existingIds?: string[]) => {
    if (attachmentsLocked || filePaths.length === 0) return;

    const reusableIds = existingIds != null && existingIds.length === filePaths.length
      ? existingIds
      : null;
    const tempIds: string[] = [];
    if (reusableIds) {
      tempIds.push(...reusableIds);
    } else {
      for (const filePath of filePaths) {
        const tempId = crypto.randomUUID();
        tempIds.push(tempId);
        const fileName = filePath.split(/[\\/]/).pop() || 'file';
        setAttachments(prev => [...prev, {
          id: tempId,
          fileName,
          mimeType: '',
          fileSize: 0,
          stagedPath: '',
          sourceKind: 'path',
          preview: null,
          status: 'staging' as const,
        }]);
      }
    }

    try {
      console.log('[stagePathFiles] Staging files:', filePaths);
      const staged = await hostApi.files.stagePaths({ filePaths });
      console.log('[stagePathFiles] Stage result:', staged?.map(s => ({ id: s?.id, fileName: s?.fileName, mimeType: s?.mimeType, fileSize: s?.fileSize, stagedPath: s?.stagedPath, hasPreview: !!s?.preview })));

      for (let i = 0; i < tempIds.length; i++) {
        const tempId = tempIds[i];
        const data = staged[i];
        if (data) {
          updateAttachment(tempId, { ...data, status: 'ready' });
        } else {
          console.warn(`[stagePathFiles] No staged data for tempId=${tempId} at index ${i}`);
          updateAttachment(tempId, { status: 'error', error: 'Staging failed' });
        }
      }
    } catch (err) {
      console.error('[stagePathFiles] Failed to stage files:', err);
      for (const id of tempIds) updateAttachment(id, { status: 'error', error: String(err) });
    }
  }, [attachmentsLocked, setAttachments, updateAttachment]);

  const pickFiles = useCallback(async () => {
    if (attachmentsLocked) return;
    try {
      const result = await hostApi.dialog.open({
        properties: ['openFile', 'multiSelections'],
      });
      if (result.canceled || !result.filePaths?.length) return;
      await stagePathFiles(result.filePaths);
    } catch (err) {
      console.error('[pickFiles] Failed to open file dialog:', err);
    }
  }, [attachmentsLocked, stagePathFiles]);

  // ── Stage browser File objects (paste / drag-drop) ─────────────

  const stageBufferFiles = useCallback(async (files: globalThis.File[], existingIds?: string[]) => {
    if (attachmentsLocked) return;
    const reusableIds = existingIds != null && existingIds.length === files.length ? existingIds : null;
    const pending = files.map((file, index) => ({ file, id: reusableIds?.[index] ?? crypto.randomUUID() }));
    if (!reusableIds) setAttachments(prev => [...prev, ...pending.map<FileAttachment>(({ file, id }) => ({
        id,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        stagedPath: '',
        sourceKind: 'buffer',
        preview: null,
        status: 'staging' as const,
      }))]);
    for (const { file, id: tempId } of pending) {
      try {
        console.log(`[stageBuffer] Reading file: ${file.name} (${file.type}, ${file.size} bytes)`);
        const base64 = await readFileAsBase64(file);
        console.log(`[stageBuffer] Base64 length: ${base64?.length ?? 'null'}`);
        const staged = await hostApi.files.stageBuffer({
          base64,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
        });
        console.log(`[stageBuffer] Staged: id=${staged?.id}, path=${staged?.stagedPath}, size=${staged?.fileSize}`);
        updateAttachment(tempId, { ...staged, status: 'ready' });
      } catch (err) {
        console.error(`[stageBuffer] Error staging ${file.name}:`, err);
        updateAttachment(tempId, { status: 'error', error: String(err) });
      }
    }
  }, [attachmentsLocked, setAttachments, updateAttachment]);

  // ── Attachment management ──────────────────────────────────────

  const removeAttachment = useCallback((id: string) => {
    if (attachmentsLocked) return;
    setAttachments(prev => prev.filter(a => a.id !== id));
  }, [attachmentsLocked, setAttachments]);

  const allReady = attachments.length === 0 || attachments.every(a => a.status === 'ready');
  const hasFailedAttachments = attachments.some((a) => a.status === 'error');
  const sendEnabled = !sendDisabled && !inputDisabled && !sessionModel.writing && !submissionPending && !sending && !imageGenerating;
  const clipboardRecoveryKey = draftKey ?? '';
  const canSend = sendEnabled && allReady && !clipboardRecoveryCounts[clipboardRecoveryKey] && (input.trim() || attachments.length > 0);
  const canStop = sending && !inputDisabled && !!onStop;

  const handleSend = useCallback(async (retry?: FailedPrompt) => {
    if (!retry && clipboardRecoveryPending.current.has(clipboardRecoveryKey)) return;
    if (!(retry ? sendEnabled : canSend) || admissionInFlight.current) return;
    const textToSend = retry?.text ?? input;
    const attachmentsToSend = retry ? retry.attachments : (attachments.length ? attachments : undefined);
    const targetId = retry?.targetAgentId ?? null;
    const target = targetId ? agents.find((agent) => agent.id === targetId) ?? null : null;
    const key = getPromptSessionKey(currentSessionKey, target);
    const destinationSession = sessions?.find((session) => session.key === key);
    const workspace = getPromptWorkspacePath(workspacePath ?? '', target, destinationSession);
    const destination = retry?.destination ?? { sessionKey: key, workspace: workspace || undefined };
    const modelError = getSessionModelSelectionError(key);
    if (modelError) {
      toast.error(t('composer.modelSwitchFailed', { error: modelError }));
      return;
    }

    const submission = useComposerDraftStore.getState().trackSubmission(currentSessionKey);
    admissionInFlight.current = true;
    setAdmitting(true);
    try {
      if ((targetId && !target) || destination.sessionKey !== key
        || normalizeWorkspacePath(destination.workspace) !== normalizeWorkspacePath(workspace)) {
        throw new Error(t('composer.retryDestinationChanged', { workspace: destination.workspace ?? destination.sessionKey }));
      }
      if (rendererExtensionRegistry.hasChatBeforeSendHooks()) {
        const draftModelRef = useComposerDraftStore.getState().modelRefs[key];
        let sessionModelRef: string | null = draftModelRef ?? null;
        let sessionEffectiveModelRef: string | undefined;
        if (!draftModelRef && !destinationSession?.createdLocally) {
          try {
            const model = await readSessionModel(key);
            sessionModelRef = model.modelRef;
            sessionEffectiveModelRef = model.effectiveModelRef ?? undefined;
          } catch (error) {
            throw new Error(t('composer.modelReadFailed', { error: String(error) }), { cause: error });
          }
        }
        const guard = await rendererExtensionRegistry.runChatBeforeSend({
          text: textToSend.trim(),
          attachments: attachmentsToSend,
          targetAgentId: targetId,
          sessionKey: key,
          sessionModelRef,
          sessionEffectiveModelRef,
        });
        if (!guard.ok) throw new Error(guard.message);
        if (!submission.isTracked() || useChatStore.getState().currentSessionKey !== currentSessionKey) throw new Error();
      }
      const accepted = targetId
        ? onSend(textToSend, attachmentsToSend, targetId)
        : onSend(textToSend, attachmentsToSend);
      if (accepted) {
        const result = await accepted;
        if (result !== true) throw new Error(result ? result.error : undefined);
      }
      if (retry) useComposerDraftStore.getState().removeFailedPrompt(currentSessionKey, retry.id);
    } catch (error) {
      if (!submission.isTracked()) return;
      useComposerDraftStore.getState().saveFailedPrompt(currentSessionKey, {
        id: retry?.id ?? crypto.randomUUID(),
        text: textToSend,
        attachments: attachmentsToSend,
        targetAgentId: targetId,
        destination,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      submission.release();
      admissionInFlight.current = false;
      setAdmitting(false);
    }
    if (!retry) {
      // Draft updates are scoped to the original session. Menu state is shared.
      setInput((value) => value === input ? '' : value);
      setAttachments((current) => current === attachments ? [] : current);
      if (composerSessionRef.current !== currentSessionKey) return;
      setPickerOpen(false);
      setSkillPickerOpen(false);
      setWorkspaceMenuOpen(false);
    }
  }, [input, attachments, canSend, sendEnabled, currentSessionKey, sessions, agents, onSend, setAttachments, setInput, t, workspacePath, clipboardRecoveryKey]);

  const handleStop = useCallback(() => {
    if (!canStop) return;
    onStop?.();
  }, [canStop, onStop]);

  // Read DataTransfer synchronously while Lexical's paste event is still active.
  // Copied folders can arrive without a path, so recover matching OS paths first.
  const handlePasteFiles = useCallback(
    (data: DataTransfer) => {
      const items = data.items ? Array.from(data.items) : [];
      const fileItemCount = items.filter((item) => item.kind === 'file').length;
      const fileListCount = data.files?.length ?? 0;
      if (attachmentsLocked || (fileItemCount === 0 && fileListCount === 0)) return;

      const { pathFiles, bufferFiles } = collectDroppedFiles(data);
      if (pathFiles.length > 0) {
        void stagePathFiles(pathFiles);
        if (bufferFiles.length > 0) void stageBufferFiles(bufferFiles);
        return;
      }

      const pastedNames = collectPastedFileNames(data);
      const recoveryNames = pastedNames.length > 0
        ? pastedNames
        : bufferFiles.map((file) => file.name.trim()).filter(Boolean);
      const expectedCount = Math.max(fileItemCount, fileListCount, bufferFiles.length, recoveryNames.length);
      const placeholderIds = Array.from({ length: expectedCount }, () => crypto.randomUUID());
      setAttachments((prev) => [
        ...prev,
        ...placeholderIds.map((id, index) => ({
          id,
          fileName: recoveryNames[index] || bufferFiles[index]?.name || 'file',
          mimeType: bufferFiles[index]?.type || 'application/octet-stream',
          fileSize: bufferFiles[index]?.size ?? 0,
          stagedPath: '',
          sourceKind: 'buffer' as const,
          preview: null,
          status: 'staging' as const,
        })),
      ]);
      const removePlaceholders = (ids: readonly string[]) => {
        if (draftKey) useComposerDraftStore.getState().removeAttachmentsByIds(ids);
        else setAttachments((prev) => prev.filter((item) => !ids.includes(item.id)));
      };
      const pending = clipboardRecoveryPending.current;
      pending.set(clipboardRecoveryKey, (pending.get(clipboardRecoveryKey) ?? 0) + 1);
      setClipboardRecoveryCounts((counts) => ({ ...counts, [clipboardRecoveryKey]: (counts[clipboardRecoveryKey] ?? 0) + 1 }));
      void (async () => {
        try {
          let clipboardPaths: string[] = [];
          try {
            const result = await hostApi.files.readClipboardPaths({ expectedCount });
            clipboardPaths = Array.isArray(result?.filePaths)
              ? result.filePaths.filter((value): value is string => typeof value === 'string' && value.length > 0)
              : [];
          } catch (error) {
            console.error('[handlePaste] Failed to read clipboard file paths:', error);
          }
          const orderedPaths = recoveryNames.length === expectedCount
            ? orderClipboardPathsForPaste(clipboardPaths, recoveryNames, window.electron?.platform)
            : null;
          if (orderedPaths) {
            await stagePathFiles(orderedPaths, placeholderIds);
            return;
          }
          if (bufferFiles.length > 0) {
            removePlaceholders(placeholderIds.slice(bufferFiles.length));
            await stageBufferFiles(bufferFiles, placeholderIds.slice(0, bufferFiles.length));
            return;
          }
          removePlaceholders(placeholderIds);
          toast.error(t('composer.folderDropUnsupported'));
        } finally {
          const remaining = (pending.get(clipboardRecoveryKey) ?? 1) - 1;
          if (remaining > 0) pending.set(clipboardRecoveryKey, remaining);
          else pending.delete(clipboardRecoveryKey);
          setClipboardRecoveryCounts((counts) => {
            const next = { ...counts };
            if ((next[clipboardRecoveryKey] ?? 1) > 1) next[clipboardRecoveryKey] -= 1;
            else delete next[clipboardRecoveryKey];
            return next;
          });
        }
      })();
    },
    [attachmentsLocked, clipboardRecoveryKey, draftKey, setAttachments, stageBufferFiles, stagePathFiles, t],
  );

  // Handle drag & drop
  const [dragOver, setDragOver] = useState(false);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (attachmentsLocked) return;
    setDragOver(true);
  }, [attachmentsLocked]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      if (attachmentsLocked) return;
      if (!e.dataTransfer) return;

      const { pathFiles, bufferFiles } = collectDroppedFiles(e.dataTransfer);
      if (pathFiles.length === 0 && bufferFiles.length === 0) {
        toast.error(t('composer.folderDropUnsupported'));
        return;
      }
      if (pathFiles.length > 0) void stagePathFiles(pathFiles);
      if (bufferFiles.length > 0) void stageBufferFiles(bufferFiles);
    },
    [attachmentsLocked, stageBufferFiles, stagePathFiles, t],
  );

  const hasWorkingSubagents = subagentSessions.some((session) => session.busy);
  const composerSessionKey = draftKey ?? '';
  const [expandedComposerPanel, setExpandedComposerPanel] = useState<{
    sessionKey: string;
    panel: ComposerExpandedPanel;
  }>({ sessionKey: composerSessionKey, panel: null });
  const activeComposerPanel = expandedComposerPanel.sessionKey === composerSessionKey
    ? expandedComposerPanel.panel
    : null;
  const showWorkingIndicator = sending || hasWorkingSubagents;
  const showSubagentControl = typeof onSelectSubagent === 'function' && subagentSessions.length > 0;
  const showStatusRow = showWorkingIndicator || showSubagentControl || currentPlan != null;
  const workingLabel = sending ? t('composer.thinking') : t('composer.subagentsWorking');

  if (statusOnly) {
    return (
      <div className="relative mx-auto w-[calc(100%-2rem)] max-w-4xl shrink-0 pt-4 pb-6">
        <div
          data-testid="chat-composer-working-indicator"
          role="status"
          aria-live="polite"
          aria-label={workingLabel}
          className="mb-2 flex min-h-5 items-center justify-between gap-2 text-sm text-muted-foreground"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              data-testid="chat-composer-dot-pulse"
              aria-hidden="true"
              className="clawx-chat-thinking-dot-pulse"
            >
              <span className="clawx-chat-thinking-dot-pulse-inner">
                <span className="clawx-chat-thinking-dot-pulse-dot" />
              </span>
            </span>
            <span>{workingLabel}</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'relative mx-auto shrink-0 [container-type:inline-size]',
        welcome ? 'my-auto w-full max-w-3xl p-4' : 'w-[calc(100%-2rem)] max-w-4xl pt-4 pb-3',
      )}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {welcome && (
        <div data-testid="acp-chat-empty-state" className="mb-3 text-center">
          <h1 className="mb-6 font-sans text-2xl font-medium tracking-normal text-foreground sm:text-[26px]">
            {t('welcome.subtitle')}
          </h1>
          <div data-testid="chat-home-skills" className="flex min-h-8 flex-wrap justify-start gap-1.5">
            {(['docx', 'xlsx', 'pptx', 'pdf', 'computer-use', 'skill-creator'] as const).map(name => (
              <button
                key={name}
                type="button"
                data-testid={`chat-home-skill-${name}`}
                disabled={inputDisabled || sending || voiceStatus !== 'idle' || skillsLoading || loadedSkillsScope !== quickSkillsScope || !quickSkills.some((skill) => skill.name === name)}
                title={skillsError ? t('welcome.skillsFailed') : skillsLoading || loadedSkillsScope !== quickSkillsScope ? t('composer.skillLoading') : !quickSkills.some((skill) => skill.name === name) ? t('welcome.skillUnavailable') : undefined}
                onClick={() => selectWelcomeSkill(name)}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-border/70 bg-surface-modal px-2 text-xs text-foreground/80 shadow-sm transition-colors hover:border-primary/25 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none"
              >
                <SkillIcon name={name} size="shortcut" />
                {t(`welcome.skills.${name}`)}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="w-full">
        {failedPrompts && failedPrompts.length > 0 && (
          <div className="clawx-scroll-fade mb-3 max-h-[30vh] space-y-2 overflow-y-auto">
            {failedPrompts.map((prompt) => (
              <div key={prompt.id} role="alert" data-testid="chat-failed-prompt" className="rounded-xl border border-red-500/20 bg-surface-modal px-3 py-2 text-sm">
                <div className="flex items-start gap-2 text-red-700 dark:text-red-400">
                  <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">
                    {t('composer.sendFailed')}
                    {prompt.error && <span className="block">{prompt.error}</span>}
                  </span>
                  <button
                    type="button" data-testid="chat-retry-prompt" disabled={!sendEnabled}
                    className="shrink-0 underline disabled:opacity-50"
                    onClick={() => void handleSend(prompt)}
                  >{t('composer.retrySend')}</button>
                  <button
                    type="button" disabled={admitting} aria-label={t('composer.discardFailedPrompt')}
                    onClick={() => useComposerDraftStore.getState().removeFailedPrompt(currentSessionKey, prompt.id)}
                  ><X aria-hidden="true" className="h-4 w-4" /></button>
                </div>
                {!isPromptInTimeline?.(prompt.id) && (
                  <div className="mt-1">
                    {prompt.targetAgentId && (
                      <span className="text-muted-foreground">
                        {t('composer.targetChip', { agent: agents.find((agent) => agent.id === prompt.targetAgentId)?.name ?? prompt.targetAgentId })}
                      </span>
                    )}
                    <div className="whitespace-pre-wrap break-words">{prompt.text}</div>
                    {prompt.attachments?.map((file) => <div key={file.id} className="break-all text-muted-foreground">{file.fileName}</div>)}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {showStatusRow && (
          <div
            data-testid="chat-composer-working-indicator"
            role={showWorkingIndicator ? 'status' : undefined}
            aria-live={showWorkingIndicator ? 'polite' : undefined}
            aria-label={showWorkingIndicator ? workingLabel : undefined}
            className="mb-2 flex min-h-5 items-center justify-between gap-2 text-sm text-muted-foreground"
          >
            {showWorkingIndicator ? (
              <span className="flex min-w-0 items-center gap-2">
                <span
                  data-testid="chat-composer-dot-pulse"
                  aria-hidden="true"
                  className="clawx-chat-thinking-dot-pulse"
                >
                  <span className="clawx-chat-thinking-dot-pulse-inner">
                    <span className="clawx-chat-thinking-dot-pulse-dot" />
                  </span>
                </span>
                <span>{workingLabel}</span>
              </span>
            ) : <span aria-hidden="true" />}
            <div className="flex shrink-0 items-center gap-2">
              {showSubagentControl && typeof onSelectSubagent === 'function' && (
                <AcpSubagentSessions
                  sessions={subagentSessions}
                  sessionKey={composerSessionKey}
                  onSelectSession={onSelectSubagent}
                  isExpanded={activeComposerPanel === 'subagents'}
                  onExpandedChange={(isExpanded) => setExpandedComposerPanel({
                    sessionKey: composerSessionKey,
                    panel: isExpanded ? 'subagents' : null,
                  })}
                />
              )}
              <AcpSessionPlan
                plan={currentPlan}
                sessionKey={composerSessionKey}
                isExpanded={activeComposerPanel === 'plan'}
                onExpandedChange={(isExpanded) => setExpandedComposerPanel({
                  sessionKey: composerSessionKey,
                  panel: isExpanded ? 'plan' : null,
                })}
              />
            </div>
          </div>
        )}

        {!sending && imageGenerating && (
          <div
            data-testid="chat-composer-image-generation-indicator"
            role="status"
            aria-live="polite"
            aria-label={t('imageGeneration.generating')}
            className="mb-2 flex h-5 items-center gap-2 text-sm text-muted-foreground"
          >
            <span
              data-testid="chat-composer-image-generation-dot-pulse"
              aria-hidden="true"
              className="clawx-chat-thinking-dot-pulse"
            >
              <span className="clawx-chat-thinking-dot-pulse-inner">
                <span className="clawx-chat-thinking-dot-pulse-dot" />
              </span>
            </span>
            <span>{t('imageGeneration.generating')}</span>
          </div>
        )}

        <div ref={composerRef} data-testid="chat-composer" className="clawx-composer rounded-3xl border bg-surface-input">
          {/* Input Container */}
          <div
            data-testid="chat-composer-box"
            className={cn('relative rounded-t-3xl bg-surface-modal px-4 pt-4 pb-2 transition-colors motion-reduce:transition-none', dragOver && 'ring-1 ring-primary')}
          >
            {attachments.length > 0 && (
              <div data-testid="chat-composer-attachments" className="mb-3 flex flex-wrap gap-2">
                {attachments.map((att) => (
                  <AttachmentPreview
                    key={att.id}
                    attachment={att}
                    onRemove={() => removeAttachment(att.id)}
                    disabled={attachmentsLocked}
                  />
                ))}
              </div>
            )}

            <ComposerEditor
              ref={editorRef} value={input} onChange={setInput} draftKey={draftKey}
              chatCommands={chatCommands}
              skills={quickSkills} skillsLoading={skillsLoading} skillsError={skillsError}
              onRequestSkills={requestEditorSkills} onPreviewSkill={handleSkillTokenPreview}
              onSend={handleSend} onPasteFiles={handlePasteFiles}
              disabled={inputDisabled} readOnly={voiceStatus !== 'idle'} autoFocus
              suspendSuggestions={pickerOpen || skillPickerOpen || modelPickerOpen || workspaceMenuOpen}
              skillMenuAnchorRef={composerRef}
              placeholder={inputDisabled && gatewayUnavailable ? t('composer.gatewayDisconnectedPlaceholder') : t('composer.placeholder')}
              testId="chat-composer-input" tokenTestId="chat-composer-skill-token"
              className={cn('min-h-[48px] max-h-[240px]', welcome && 'min-h-[88px]')}
            />

            {/* Action Row — icons on their own line */}
            <div className="relative mt-1.5 flex flex-wrap items-center gap-1">
              {/* Attach Button */}
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 h-8 w-8 rounded-lg text-muted-foreground hover:text-muted-foreground"
                onClick={pickFiles}
                disabled={inputDisabled || sending}
                title={t('composer.attachFiles')}
              >
                <Paperclip className="h-3.5 w-3.5" />
              </Button>

              {showAgentPicker && (
                <div className="shrink-0">
                  <DropdownMenu.Root open={pickerOpen} onOpenChange={(open) => handlePickerOpenChange('agent', open)} modal={false}>
                  <DropdownMenu.Trigger asChild>
                  <Button
                    variant="ghost"
                    data-testid="chat-composer-agent"
                    className={cn(
                      'h-8 gap-1.5 rounded-lg px-1.5 text-meta text-foreground/80 hover:text-foreground/80',
                      pickerOpen && 'bg-black/5 dark:bg-white/10'
                    )}
                    disabled={sending || imageGenerating || admitting || sessionModel.writing}
                    title={agentPickerLabel}
                    aria-label={agentPickerLabel}
                    aria-expanded={pickerOpen}
                  >
                    <Bot className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-[120px] truncate">{currentAgentName}</span>
                    <ChevronDown className="h-3 w-3 shrink-0" />
                  </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      side="top"
                      align="start"
                      sideOffset={8}
                      onCloseAutoFocus={handlePickerCloseAutoFocus}
                      data-testid="chat-agent-picker-menu"
                      className="w-72 overflow-hidden rounded-xl border border-border bg-surface-modal p-1.5 shadow-lg"
                    >
                      <div className="px-3 py-1.5 text-sm font-normal text-muted-foreground">
                        {t('composer.executionAgentTitle')}
                      </div>
                      <DropdownMenu.RadioGroup
                        value={currentAgentId}
                        className="clawx-menu-list clawx-scroll-fade max-h-[min(16rem,calc(var(--radix-dropdown-menu-content-available-height)-3rem))] overflow-y-auto"
                      >
                        {agents.map((agent) => (
                          <AgentPickerItem
                            key={agent.id}
                            agent={agent}
                            selected={agent.id === currentAgentId}
                            onSelect={() => {
                              if (agent.id !== currentAgentId) onSelectAgent?.(agent.id);
                              setPickerOpen(false);
                            }}
                          />
                        ))}
                      </DropdownMenu.RadioGroup>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>
              )}

              <div className="shrink-0">
                <Popover open={skillPickerOpen} onOpenChange={(open) => handlePickerOpenChange('skill', open)}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      data-testid="chat-composer-skill"
                      className={cn(
                        'inline-flex h-8 items-center gap-1 rounded-lg px-1.5 text-meta font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
                        ghostButtonHoverBackground,
                        skillPickerOpen && 'text-foreground',
                      )}
                      disabled={inputDisabled || sending}
                      title={t('composer.pickSkill')}
                    >
                      <span>{t('composer.skillButton')}</span>
                      <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', skillPickerOpen && 'rotate-180')} />
                    </button>
                  </PopoverTrigger>
                  <ComposerSkillPopoverContent
                    composerRef={composerRef}
                    skills={quickSkills}
                    skillsLoading={skillsLoading}
                    skillsError={skillsError}
                    optionTestIdPrefix="chat-composer-skill-option"
                    onSelectSkill={skill => {
                      editorRef.current?.insertSkill(skill);
                      setSkillPickerOpen(false);
                    }}
                    onCloseAutoFocus={handlePickerCloseAutoFocus}
                    aria-label={t('composer.pickSkill')}
                    data-testid="chat-skill-picker-menu"
                  />
                </Popover>
              </div>

              <div data-testid="chat-composer-model-controls" className="ml-auto flex min-w-0 items-center gap-1">
                {activeContextUsage && contextUsageLabel && (
                  <ContextUsageIndicator
                    usage={activeContextUsage}
                    label={contextUsageLabel}
                  />
                )}
                {showModelPicker && <ModelPicker
                  options={modelOptions} value={effectiveModelRef} label={currentModelLabel}
                  title={t('composer.modelPickerTitle')} testIdPrefix="chat-model-picker"
                  open={modelPickerOpen} onOpenChange={open => {
                    if (open && !sessionModel.value) sessionModel.refresh();
                    handlePickerOpenChange('model', open);
                  }}
                  onValueChange={ref => void handleSelectModel(ref)}
                  disabled={inputDisabled || sending || !currentAgent} busy={sessionModel.writing}
                  onCloseAutoFocus={handlePickerCloseAutoFocus}
                  panel={{
                    detail: thinkingLabels?.effective,
                    footer: thinking?.levels.length ? (
                      <ThinkingStrengthPicker
                        key={JSON.stringify([currentSessionKey, effectiveModelRef, thinking.levels.map(({ id }) => id)])}
                        profile={thinking}
                        disabled={inputDisabled || sending || sessionModel.writing || !isGatewayUsable}
                        onSelect={(level) => {
                          if (sessionModel.writing || admissionInFlight.current) return;
                          void sessionModel.select(undefined, level).catch((error) => {
                            if (composerSessionRef.current === currentSessionKey) toast.error(t('composer.thinkingFailed', { error: String(error) }));
                          });
                        }}
                      />
                    ) : sessionModel.thinkingLoading && (
                      <div role="status" aria-busy="true" className="flex min-h-12 items-center justify-between gap-2 text-sm text-muted-foreground">
                        <span>{t('composer.thinkingStrength')}</span>
                        <Loader2 aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
                      </div>
                    ),
                  }}
                />}

                {devModeUnlocked && (
                  <VoiceDictationButton
                    status={voiceStatus}
                    elapsedSeconds={voiceElapsedSeconds}
                    disabled={inputDisabled || sending}
                    onToggle={toggleVoiceDictation}
                    onCancel={cancelVoiceDictation}
                    getLevels={getVoiceLevels}
                  />
                )}

                {/* Send Button */}
                <Button
                  onClick={sending ? handleStop : () => void handleSend()}
                  disabled={sending ? !canStop : !canSend}
                  size="icon"
                  data-testid="chat-composer-send"
                  className={`shrink-0 h-8 w-8 rounded-full transition-colors motion-reduce:transition-none ${
                    (sending || canSend)
                      ? 'shadow-sm'
                      : 'text-muted-foreground/50 hover:bg-transparent bg-transparent'
                  }`}
                  variant={sending || canSend ? 'default' : 'ghost'}
                  title={sending ? t('composer.stop') : t('composer.send')}
                >
                  {sending ? (
                    <Square className="h-3.5 w-3.5" fill="currentColor" />
                  ) : (
                    <SendHorizontal className="h-4 w-4" strokeWidth={2} />
                  )}
                </Button>
              </div>
            </div>
          </div>
          <div
            data-testid="chat-composer-footer"
            className="flex min-w-0 items-center justify-between gap-2 rounded-b-3xl border-t border-border/40 bg-surface-input px-3 py-1 text-meta text-muted-foreground dark:border-white/10"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {workspaceLabel && workspacePath && (
                <div className="relative min-w-0 shrink">
                  <DropdownMenu.Root open={workspaceMenuOpen} onOpenChange={(open) => handlePickerOpenChange('workspace', open)} modal={false}>
                  <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    data-testid="chat-workspace-selector"
                    title={workspacePath}
                    disabled={workspaceSelectorDisabled}
                    aria-disabled={workspaceSelectorDisabled ? 'true' : undefined}
                    aria-expanded={!workspaceSelectorDisabled ? workspaceMenuOpen : undefined}
                    tabIndex={workspaceSelectorDisabled ? -1 : undefined}
                    className={cn(
                      'inline-flex min-w-0 max-w-[260px] items-center gap-1 rounded-lg border border-transparent px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      'text-meta font-medium text-foreground/75 transition-colors',
                      workspaceSelectorDisabled
                        ? 'cursor-default border-transparent opacity-80'
                        : ghostButtonHoverBackground,
                    )}
                  >
                    <FolderOpen className="h-3 w-3 shrink-0" />
                    <span className="min-w-0 truncate">
                      {t('composer.workspacePrefix', { workspace: workspaceLabel })}
                    </span>
                    {!workspaceSelectorDisabled && (
                      <ChevronDown className={cn('h-3 w-3 shrink-0 transition-transform', workspaceMenuOpen && 'rotate-180')} />
                    )}
                  </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      side="top"
                      align="start"
                      sideOffset={8}
                      onCloseAutoFocus={handlePickerCloseAutoFocus}
                      data-testid="chat-workspace-menu"
                      className="flex max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] w-64 flex-col overflow-hidden rounded-2xl border border-black/10 bg-surface-modal p-1.5 shadow-xl dark:border-white/10"
                    >
                      <div className="clawx-menu-list clawx-scroll-fade min-h-0 overflow-y-auto overscroll-contain">
                        <DropdownMenu.RadioGroup
                          value={isDefaultWorkspacePath(workspacePath) ? "default" : normalizeWorkspacePath(workspacePath) || ""}
                          className="clawx-menu-list"
                        >
                          <DropdownMenu.RadioItem value="default" asChild>
                            <button
                              type="button"
                              data-testid="chat-workspace-default"
                              aria-current={isDefaultWorkspacePath(workspacePath) ? 'true' : undefined}
                              onClick={handleSelectDefaultWorkspace}
                              className={cn(
                                'clawx-menu-item flex w-full items-center gap-2 text-left text-sm font-medium text-foreground transition-colors',
                                menuOptionStateClass(isDefaultWorkspacePath(workspacePath)),
                              )}
                            >
                              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              <span className="min-w-0 flex-1 truncate">{t('composer.defaultWorkspaceOption')}</span>
                              <MenuSelectionIndicator selected={isDefaultWorkspacePath(workspacePath)} />
                            </button>
                          </DropdownMenu.RadioItem>
                          {workspaceOptions.map((option) => {
                            const optionPath = normalizeWorkspacePath(option.path);
                            if (!optionPath || isDefaultWorkspacePath(optionPath)) return null;
                            const selected = optionPath === normalizeWorkspacePath(workspacePath);
                            return (
                              <DropdownMenu.RadioItem key={optionPath} value={optionPath} asChild>
                                <button
                                  key={optionPath}
                                  type="button"
                                  data-testid={`chat-workspace-option-${encodeURIComponent(optionPath)}`}
                                  title={optionPath}
                                  aria-current={selected ? 'true' : undefined}
                                  onClick={() => handleSelectWorkspace(optionPath)}
                                  className={cn(
                                    'clawx-menu-item flex w-full items-center gap-2 text-left text-sm font-medium text-foreground transition-colors',
                                    menuOptionStateClass(selected),
                                  )}
                                >
                                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                                  <MenuSelectionIndicator selected={selected} />
                                </button>
                              </DropdownMenu.RadioItem>
                            );
                          })}
                          <div className="my-1 border-t border-black/5 dark:border-white/10" />
                        </DropdownMenu.RadioGroup>
                        <DropdownMenu.Item asChild>
                          <button
                            type="button"
                            data-testid="chat-workspace-choose-other"
                            onClick={() => void handleChooseOtherWorkspace()}
                            className="clawx-menu-item flex w-full items-center gap-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="min-w-0 flex-1 truncate">{t('composer.chooseOtherWorkspaceOption')}</span>
                          </button>
                        </DropdownMenu.Item>
                      </div>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>
              )}
            </div>

            <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 overflow-hidden text-right">
              <div className="flex min-w-0 items-center justify-end gap-2 overflow-hidden">
                <div
                  data-testid="chat-composer-gateway-status"
                  className="flex min-w-0 items-center justify-end gap-1.5 overflow-hidden"
                >
                  <div className={cn(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    isGatewayUsable ? 'bg-green-500/80' : 'bg-red-500/80',
                  )} />
                  <span className="min-w-0 truncate">
                    {t('composer.gatewayStatus', {
                      state: isGatewayUsable
                        ? t('composer.gatewayConnected')
                        : gatewayStatus.state === 'running'
                          ? t('composer.gatewayStarting')
                          : gatewayStatus.state,
                    })}
                  </span>
                  {chatComposerStatusComponents.map((Component, index) => (
                    <Component key={`${index}`} gatewayStatus={gatewayStatus} />
                  ))}
                </div>
              </div>
              {hasFailedAttachments && (
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto shrink-0 p-0 text-meta"
                  onClick={() => {
                    if (attachmentsLocked) return;
                    setAttachments((prev) => prev.filter((att) => att.status !== 'error'));
                    void pickFiles();
                  }}
                  disabled={attachmentsLocked}
                >
                  {t('composer.retryFailedAttachments')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
      {microphoneAccess && <MicrophonePermissionDialog access={microphoneAccess} onClose={() => setMicrophoneAccess(null)} />}
    </div>
  );
}

// ── Attachment Preview ───────────────────────────────────────────

function AttachmentPreview({
  attachment,
  onRemove,
  disabled,
}: {
  attachment: FileAttachment;
  onRemove: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation('chat');
  const isImage = attachment.mimeType.startsWith('image/') && attachment.preview;

  return (
    <div className="relative group rounded-lg overflow-hidden border border-border">
      {isImage ? (
        // Image thumbnail
        <div className="w-16 h-16">
          <img
            src={attachment.preview!}
            alt={attachment.fileName}
            className="w-full h-full object-cover"
          />
        </div>
      ) : (
        // Generic file card
        <div className="flex items-center gap-2 py-2 pl-3 pr-8 bg-surface-input/50 max-w-[200px]">
          <FileIcon mimeType={attachment.mimeType} className="h-5 w-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 overflow-hidden">
            <p className="text-xs font-medium truncate">{attachment.fileName}</p>
            <p className="text-xs text-muted-foreground">
              {attachment.mimeType === DIRECTORY_MIME_TYPE
                ? t('composer.folderAttachment')
                : attachment.fileSize > 0
                  ? formatFileSize(attachment.fileSize)
                  : '...'}
            </p>
          </div>
        </div>
      )}

      {/* Staging overlay */}
      {attachment.status === 'staging' && (
        <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
          <Loader2 className="h-4 w-4 text-white animate-spin" />
        </div>
      )}

      {/* Error overlay */}
      {attachment.status === 'error' && (
        <div className="absolute inset-0 bg-destructive/20 flex items-center justify-center">
          <span className="text-xs text-destructive font-medium px-1">Error</span>
        </div>
      )}

      {/* Remove button */}
      <button
        type="button"
        data-testid="chat-attachment-remove"
        aria-label={`${t('common:actions.delete')} ${attachment.fileName}`}
        title={`${t('common:actions.delete')} ${attachment.fileName}`}
        onClick={onRemove}
        disabled={disabled}
        className="pointer-events-none absolute right-1 top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-destructive-foreground/60"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

function AgentPickerItem({
  agent,
  selected,
  onSelect,
}: {
  agent: AgentSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation('chat');
  const modelId = agent.modelRef ? formatModelRefLabel(agent.modelRef) : agent.modelDisplay;
  const modelName = agent.modelDisplay || modelId;
  const modelLabel = t('composer.agentDefaultModel');
  const modelTitle = modelName ? `${modelLabel} ${modelName}` : undefined;
  return (
    <DropdownMenu.RadioItem value={agent.id} textValue={agent.name} asChild>
      <button
        type="button"
        onClick={onSelect}
        data-testid={`chat-agent-option-${agent.id}`}
        aria-label={modelTitle ? `${agent.name}, ${modelTitle}` : agent.name}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'clawx-menu-item flex w-full items-center gap-2 text-left transition-colors',
          menuOptionStateClass(selected),
        )}
      >
        <span className="max-w-[45%] shrink-0 truncate text-sm font-medium text-foreground" title={agent.name}>
          {agent.name}
        </span>
        <span className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {modelTitle && (
            <span className="flex min-w-0 items-center gap-1 text-meta text-muted-foreground" title={modelTitle}>
              <span className="min-w-0 truncate">{modelLabel}</span>
              <ModelIcon modelName={modelId} testId={`chat-agent-option-${agent.id}-model-icon`} />
              <span className="max-w-[60%] shrink-0 truncate">{modelName}</span>
            </span>
          )}
          <span className="flex w-1.5 shrink-0">
            <MenuSelectionIndicator selected={selected} />
          </span>
        </span>
      </button>
    </DropdownMenu.RadioItem>
  );
}
