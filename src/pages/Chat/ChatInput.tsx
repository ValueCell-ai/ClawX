/**
 * Chat Input Component
 * Textarea with send button and universal file upload support.
 * Enter to send, Shift+Enter for new line.
 * Supports: native file picker, clipboard paste, drag & drop.
 * Files are staged through the typed Host API and included as local media
 * references in the ACP session/prompt request.
 */
import {
  useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo,
  type SetStateAction,
} from 'react';
import { CircleAlert, SendHorizontal, Square, X, Paperclip, FileText, Film, Music, FileArchive, File, FolderOpen, Loader2, AtSign, Search, ChevronDown, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hostApi } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import { useGatewayStore } from '@/stores/gateway';
import { useSettingsStore } from '@/stores/settings';
import { useAgentsStore } from '@/stores/agents';
import { useChatStore } from '@/stores/chat';
import { useArtifactPanel } from '@/stores/artifact-panel';
import { buildPreviewTarget } from '@/components/file-preview/build-preview-target';
import { useProviderStore } from '@/stores/providers';
import { buildConfiguredModelOptions, formatModelRefLabel } from '@/lib/model-options';
import { readSessionModel, useSessionModel } from './session-model';
import { getPromptSessionKey } from '@/stores/chat/session-key-utils';
import { useComposerDraftStore, type FailedPrompt } from '@/stores/composer-drafts';
import type { AgentSummary } from '@/types/agent';
import type { QuickAccessSkill } from '@/types/skill';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { rendererExtensionRegistry } from '@/extensions/registry';
import { clipboardPathsMatchPaste, collectDroppedFiles, collectPastedFileNames } from '@/lib/collect-dropped-files';
import { fetchQuickAccessSkills } from '@/lib/quick-access-skills';
import { DEFAULT_WORKSPACE_CWD, isDefaultWorkspacePath, normalizeWorkspacePath } from '@/lib/workspace-context';
import type { AcpCurrentPlan } from '@/lib/acp/current-plan';
import { useVoiceDictation } from '@/hooks/useVoiceDictation';
import { VoiceDictationButton } from '@/components/voice/VoiceDictationButton';
import { MicrophonePermissionDialog } from '@/components/voice/MicrophonePermissionDialog';
import type { AsrMicrophoneAccessResult } from '@shared/host-api/contract';
import { ThinkingStrengthPicker } from './ThinkingStrengthPicker';
import { ModelIcon } from '@/components/common/ModelIcon';
import { AcpSessionPlan } from './AcpSessionPlan';
import { AcpSubagentSessions, type AcpSubagentSession } from './AcpSubagentSessions';

// ── Types ────────────────────────────────────────────────────────

export interface FileAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  stagedPath: string;        // Host-authorized source or buffer-staging path included in ACP prompt media
  sourceKind: 'path' | 'buffer';
  preview: string | null;    // data URL for images, null for others
  status: 'staging' | 'ready' | 'error';
  error?: string;
}

export interface ChatWorkspaceOption {
  path: string;
  label: string;
}

type ComposerExpandedPanel = 'subagents' | 'plan' | null;

interface ChatInputProps {
  onSend: (text: string, attachments?: FileAttachment[], targetAgentId?: string | null) => void | Promise<boolean | { error: string }>;
  onStop?: () => void;
  isPromptInTimeline?: (id: string) => boolean;
  draft?: string;
  draftKey?: string;
  onDraftChange?: (update: SetStateAction<string>) => void;
  disabled?: boolean;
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

function ContextUsageIndicator({
  usage,
  label,
  percentageLabel,
}: {
  usage: ContextUsage;
  label: string;
  percentageLabel: string;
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
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
        >
          <svg viewBox="0 0 20 20" className="h-3 w-3 text-primary" aria-hidden="true">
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
          <span aria-hidden="true" className="text-tiny font-medium tabular-nums">
            {percentageLabel}
          </span>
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

function getSkillPrefix(skillName: string): string {
  return `/${skillName}  `;
}

function needsLeadingSkillSpace(value: string, position: number): boolean {
  return position > 0 && !/\s/.test(value[position - 1] ?? '');
}

type SkillTokenRange = { start: number; end: number };

function findSkillTokenRange(value: string, skillName: string): SkillTokenRange | null {
  const token = getSkillPrefix(skillName);
  const start = value.indexOf(token);
  if (start === -1) return null;
  return { start, end: start + token.length };
}

function findSkillTokenRanges(value: string): SkillTokenRange[] {
  const ranges: SkillTokenRange[] = [];
  const skillTokenPattern = /\/[^\s]+ {2}/g;
  let match: RegExpExecArray | null;
  while ((match = skillTokenPattern.exec(value)) !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  return ranges;
}

function removeSkillToken(value: string, skillName: string): string {
  const range = findSkillTokenRange(value, skillName);
  if (!range) return value;
  return `${value.slice(0, range.start)}${value.slice(range.end)}`;
}

const SKILL_TOKEN_CLASS =
  'clawx-skill-token-overlay pointer-events-auto cursor-pointer rounded-md text-skill-fg underline-offset-2 hover:underline [-webkit-box-decoration-break:clone] [box-decoration-break:clone] [text-shadow:0_0_10px_rgba(47,107,255,0.38)] dark:text-skill-fg-dark dark:[text-shadow:0_0_12px_rgba(37,99,235,0.42)]';

function renderHighlightedComposerText(
  value: string,
  tokenRanges: SkillTokenRange[],
  options: { onPreviewSkill: (skillName: string) => void; previewTooltip: string },
) {
  if (tokenRanges.length === 0) {
    return <>{value}{value.endsWith('\n') ? '\n' : '\u200b'}</>;
  }

  const chunks: React.ReactNode[] = [];
  let cursor = 0;

  for (const tokenRange of tokenRanges) {
    const token = value.slice(tokenRange.start, tokenRange.end);
    const tokenLabel = token.trimEnd();
    const tokenTrailingSpace = token.slice(tokenLabel.length);
    const skillName = tokenLabel.startsWith('/') ? tokenLabel.slice(1) : tokenLabel;

    if (tokenRange.start > cursor) {
      chunks.push(value.slice(cursor, tokenRange.start));
    }
    chunks.push(
      <span
        key={`skill-token-${tokenRange.start}`}
        data-testid="chat-composer-skill-token"
        data-skill-name={skillName}
        title={options.previewTooltip}
        className={SKILL_TOKEN_CLASS}
        onMouseDown={(event) => {
          // Keep focus in the textarea while still receiving the click.
          event.preventDefault();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          options.onPreviewSkill(skillName);
        }}
      >
        {tokenLabel}
      </span>,
      tokenTrailingSpace,
    );
    cursor = tokenRange.end;
  }

  if (cursor < value.length) {
    chunks.push(value.slice(cursor));
  }
  chunks.push(value.endsWith('\n') ? '\n' : '\u200b');

  return <>{chunks}</>;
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
  onSend,
  onStop,
  isPromptInTimeline,
  draft,
  draftKey,
  onDraftChange,
  disabled = false,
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
  const { t, i18n } = useTranslation('chat');
  const [uncontrolledInput, setUncontrolledInput] = useState('');
  const input = onDraftChange ? (draft ?? '') : uncontrolledInput;
  const setInput = useCallback((update: SetStateAction<string>) => {
    if (onDraftChange) onDraftChange(update);
    else setUncontrolledInput(update);
  }, [onDraftChange]);
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [targetAgentId, setTargetAgentId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [quickSkills, setQuickSkills] = useState<QuickAccessSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [selectedSkill, setSelectedSkill] = useState<QuickAccessSkill | null>(null);
  const [admitting, setAdmitting] = useState(false);
  const [clipboardRecoveryCount, setClipboardRecoveryCount] = useState(0);
  const admissionInFlight = useRef(false);
  const clipboardRecoveryPending = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draftSelectionsRef = useRef(new Map<string, {
    start: number;
    end: number;
    direction: 'forward' | 'backward' | 'none';
  }>());
  const pickerRef = useRef<HTMLDivElement>(null);
  const skillPickerRef = useRef<HTMLDivElement>(null);
  const modelPickerRef = useRef<HTMLDivElement>(null);
  const workspaceMenuRef = useRef<HTMLDivElement>(null);
  const contextUsageSourceRef = useRef<{ value: unknown; modelRef: string | null } | undefined>(undefined);
  const isComposingRef = useRef(false);
  const gatewayStatus = useGatewayStore((s) => s.status);
  const devModeUnlocked = useSettingsStore((s) => s.devModeUnlocked);
  const agents = useAgentsStore((s) => s.agents);
  const defaultModelRef = useAgentsStore((s) => s.defaultModelRef);
  const providerAccounts = useProviderStore((s) => s.accounts);
  const providerStatuses = useProviderStore((s) => s.statuses);
  const providerDefaultAccountId = useProviderStore((s) => s.defaultAccountId);
  const providerVendors = useProviderStore((s) => s.vendors);
  const refreshProviderSnapshot = useProviderStore((s) => s.refreshProviderSnapshot);
  const currentAgentId = useChatStore((s) => s.currentAgentId);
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
  const currentAgentName = useMemo(
    () => currentAgent?.name ?? currentAgentId,
    [currentAgent, currentAgentId],
  );
  const modelOptions = useMemo(
    () => buildConfiguredModelOptions(
      providerAccounts,
      providerStatuses,
      providerVendors,
      providerDefaultAccountId,
    ),
    [providerAccounts, providerDefaultAccountId, providerStatuses, providerVendors],
  );
  const selectedTarget = useMemo(
    () => (agents ?? []).find((agent) => agent.id === targetAgentId) ?? null,
    [agents, targetAgentId],
  );
  const destinationKey = getPromptSessionKey(currentSessionKey, selectedTarget);
  const destination = sessions?.find((session) => session.key === destinationKey);
  const destinationKeyRef = useRef(destinationKey);
  destinationKeyRef.current = destinationKey;
  const destinationAgent = selectedTarget ?? currentAgent;
  const agentModelRef = destinationAgent?.modelRef || defaultModelRef;
  const sessionModel = useSessionModel(destinationKey, destination,
    gatewayStatus.state === 'running' && gatewayStatus.gatewayReady !== false, sending, agentModelRef);
  const effectiveModelRef = sessionModel.value?.modelRef || sessionModel.value?.effectiveModelRef || agentModelRef;
  const thinking = sessionModel.thinking;
  const currentModelLabel = useMemo(() => {
    const matchedOption = modelOptions.find((option) => option.modelRef === effectiveModelRef);
    return matchedOption?.modelId || (effectiveModelRef ? formatModelRefLabel(effectiveModelRef) : t('composer.pickModel'));
  }, [effectiveModelRef, modelOptions, t]);
  const mentionableAgents = useMemo(
    () => (agents ?? []).filter((agent) => agent.id !== currentAgentId),
    [agents, currentAgentId],
  );
  const filteredQuickSkills = useMemo(() => {
    const query = skillQuery.trim().toLowerCase();
    if (!query) return quickSkills;
    return quickSkills.filter((skill) =>
      skill.name.toLowerCase().includes(query)
      || skill.description.toLowerCase().includes(query)
      || skill.sourceLabel.toLowerCase().includes(query),
    );
  }, [quickSkills, skillQuery]);
  const showAgentPicker = mentionableAgents.length > 0;
  const showModelPicker = modelOptions.length > 0 || !!sessionModel.value?.modelRef;
  const chatComposerStatusComponents = rendererExtensionRegistry.getChatComposerStatusComponents();
  const isGatewayUsable = gatewayStatus.state === 'running' && gatewayStatus.gatewayReady !== false;
  const inputDisabled = disabled;
  const attachmentsLocked = inputDisabled;
  const gatewayUnavailable = !isGatewayUsable;
  const workspaceSelectorDisabled = workspaceReadOnly || inputDisabled || sending || !onSelectWorkspace;
  const skillTokenRanges = useMemo(() => findSkillTokenRanges(input), [input]);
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
    onTranscribed: (text) => {
      const textarea = textareaRef.current;
      const start = textarea?.selectionStart ?? input.length;
      const end = textarea?.selectionEnd ?? start;
      const nextValue = input.slice(0, start) + text + input.slice(end);
      setInput(nextValue);
      requestAnimationFrame(() => {
        if (!textarea) return;
        const caret = start + text.length;
        textarea.focus();
        textarea.setSelectionRange(caret, caret);
      });
    },
  });
  const visibleUsage = destinationKey === currentSessionKey ? contextUsage : undefined;
  if (destinationKey === currentSessionKey && contextUsageSourceRef.current?.value !== contextUsage) {
    contextUsageSourceRef.current = { value: contextUsage, modelRef: effectiveModelRef };
  }
  const contextWindowOverride = contextUsageSourceRef.current?.modelRef === effectiveModelRef
    ? undefined
    : sessionModel.value?.contextWindow ?? (!sessionModel.value?.modelRef ? currentAgent?.contextWindow : undefined);
  const activeContextUsage = getContextUsage(visibleUsage, contextWindowOverride);
  const contextUsagePercentage = activeContextUsage
    ? new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'percent', maximumFractionDigits: 0 }).format(activeContextUsage.percent / 100)
    : null;
  const contextUsageLabel = activeContextUsage && contextUsagePercentage
    ? t('composer.contextUsage', {
      percentage: contextUsagePercentage,
      used: new Intl.NumberFormat(i18n.resolvedLanguage).format(activeContextUsage.used),
      total: new Intl.NumberFormat(i18n.resolvedLanguage).format(activeContextUsage.size),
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

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 240)}px`;
    }
  }, [input]);

  const rememberDraftSelection = useCallback((textarea = textareaRef.current) => {
    if (!draftKey || !textarea) return;
    draftSelectionsRef.current.set(draftKey, {
      start: textarea.selectionStart ?? 0,
      end: textarea.selectionEnd ?? 0,
      direction: textarea.selectionDirection ?? 'none',
    });
  }, [draftKey]);

  // Focus the composer when it becomes available. When changing conversations,
  // restore that conversation's last selection instead of leaving the controlled
  // textarea at the position produced while React swapped its value.
  useLayoutEffect(() => {
    if (inputDisabled || !textareaRef.current) return;
    const textarea = textareaRef.current;
    textarea.focus();
    if (!draftKey) return;

    const savedSelection = draftSelectionsRef.current.get(draftKey);
    const fallbackPosition = textarea.value.length;
    const start = Math.min(savedSelection?.start ?? fallbackPosition, fallbackPosition);
    const end = Math.max(start, Math.min(savedSelection?.end ?? start, fallbackPosition));
    textarea.setSelectionRange(start, end, savedSelection?.direction ?? 'none');
  }, [draftKey, inputDisabled]);

  useEffect(() => {
    if (!targetAgentId) return;
    if (targetAgentId === currentAgentId) {
      setTargetAgentId(null);
      setPickerOpen(false);
      return;
    }
    if (!(agents ?? []).some((agent) => agent.id === targetAgentId)) {
      setTargetAgentId(null);
      setPickerOpen(false);
    }
  }, [agents, currentAgentId, targetAgentId]);

  useEffect(() => {
    if (!pickerOpen && !skillPickerOpen && !modelPickerOpen && !workspaceMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideAgentPicker = pickerRef.current?.contains(target);
      const insideSkillPicker = skillPickerRef.current?.contains(target);
      const insideModelPicker = modelPickerRef.current?.contains(target);
      const insideWorkspaceMenu = workspaceMenuRef.current?.contains(target);
      if (!insideAgentPicker && !insideSkillPicker && !insideModelPicker && !insideWorkspaceMenu) {
        setPickerOpen(false);
        setSkillPickerOpen(false);
        setModelPickerOpen(false);
        setWorkspaceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [modelPickerOpen, pickerOpen, skillPickerOpen, workspaceMenuOpen]);

  useEffect(() => {
    if (!pickerOpen && !skillPickerOpen && !modelPickerOpen && !workspaceMenuOpen) return;
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPickerOpen(false);
      setSkillPickerOpen(false);
      setModelPickerOpen(false);
      setWorkspaceMenuOpen(false);
    };
    document.addEventListener('keydown', handleDocumentKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleDocumentKeyDown, true);
    };
  }, [modelPickerOpen, pickerOpen, skillPickerOpen, workspaceMenuOpen]);

  useEffect(() => {
    setSelectedSkill((prev) => {
      if (prev) {
        setInput((currentInput) => removeSkillToken(currentInput, prev.name));
      }
      return null;
    });
    setSkillPickerOpen(false);
    setWorkspaceMenuOpen(false);
    setSkillQuery('');
    setQuickSkills([]);
    setSkillsError(null);
  }, [currentAgentId, setInput]);

  useEffect(() => {
    if (!selectedSkill) return;
    const tokenRange = findSkillTokenRange(input, selectedSkill.name);
    if (!tokenRange) {
      setSelectedSkill(null);
    }
  }, [input, selectedSkill]);

  const handleInputChange = useCallback((value: string) => {
    setInput(value);
  }, [setInput]);

  const moveCaretTo = useCallback((position: number) => {
    const move = () => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(position, position);
      rememberDraftSelection();
    };
    move();
    requestAnimationFrame(move);
  }, [rememberDraftSelection]);

  const handleComposerSelection = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const selectionStart = textarea.selectionStart ?? 0;
    const selectionEnd = textarea.selectionEnd ?? 0;
    if (selectionStart === selectionEnd) {
      const tokenRange = skillTokenRanges.find((range) => selectionStart > range.start && selectionStart < range.end);
      if (tokenRange) {
        moveCaretTo(tokenRange.end);
        return;
      }
    }
    rememberDraftSelection(textarea);
  }, [moveCaretTo, rememberDraftSelection, skillTokenRanges]);

  const loadQuickSkills = useCallback(async (): Promise<QuickAccessSkill[]> => {
    if (!currentAgent) {
      setQuickSkills([]);
      setSkillsError(null);
      return [];
    }
    setSkillsLoading(true);
    setSkillsError(null);
    try {
      const result = await fetchQuickAccessSkills({
        workspace: currentAgent.workspace,
        agentDir: currentAgent.agentDir,
      });
      if (!result.success) {
        throw new Error(result.error || 'Failed to load skills');
      }
      const list = result.skills || [];
      setQuickSkills(list);
      return list;
    } catch (error) {
      setQuickSkills([]);
      setSkillsError(String(error));
      return [];
    } finally {
      setSkillsLoading(false);
    }
  }, [currentAgent]);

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

  const handleSelectModel = async (modelRef: string) => {
    if (!destinationAgent || sessionModel.writing || admissionInFlight.current) return;
    setModelPickerOpen(false);
    if (modelRef === sessionModel.value?.modelRef) return;
    try {
      await sessionModel.select(modelRef);
    } catch (error) {
      if (destinationKeyRef.current === destinationKey) toast.error(t('composer.modelSwitchFailed', { error: String(error) }));
    } finally {
      if (destinationKeyRef.current === destinationKey) textareaRef.current?.focus();
    }
  };

  const handleWorkspaceButtonClick = useCallback(() => {
    if (workspaceSelectorDisabled) return;
    setPickerOpen(false);
    setSkillPickerOpen(false);
    setModelPickerOpen(false);
    setWorkspaceMenuOpen((open) => !open);
  }, [workspaceSelectorDisabled]);

  const handleWorkspaceKeyDown = useCallback((event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    setWorkspaceMenuOpen(false);
    event.stopPropagation();
  }, []);

  const handleSelectWorkspace = useCallback((path: string) => {
    if (workspaceSelectorDisabled || !onSelectWorkspace) return;
    onSelectWorkspace(path);
    setWorkspaceMenuOpen(false);
    textareaRef.current?.focus();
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
      textareaRef.current?.focus();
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

      setAttachments(prev => {
        let updated = [...prev];
        for (let i = 0; i < tempIds.length; i++) {
          const tempId = tempIds[i];
          const data = staged[i];
          if (data) {
            updated = updated.map(a =>
              a.id === tempId
                ? { ...data, status: 'ready' as const }
                : a,
            );
          } else {
            console.warn(`[stagePathFiles] No staged data for tempId=${tempId} at index ${i}`);
            updated = updated.map(a =>
              a.id === tempId
                ? { ...a, status: 'error' as const, error: 'Staging failed' }
                : a,
            );
          }
        }
        return updated;
      });
    } catch (err) {
      console.error('[stagePathFiles] Failed to stage files:', err);
      setAttachments(prev => prev.map(a =>
        tempIds.includes(a.id) && a.status === 'staging'
          ? { ...a, status: 'error' as const, error: String(err) }
          : a,
      ));
    }
  }, [attachmentsLocked]);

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
    const reusableIds = existingIds != null && existingIds.length === files.length
      ? existingIds
      : null;
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!;
      const tempId = reusableIds ? reusableIds[index]! : crypto.randomUUID();
      if (!reusableIds) {
        setAttachments(prev => [...prev, {
          id: tempId,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size,
          stagedPath: '',
          sourceKind: 'buffer',
          preview: null,
          status: 'staging' as const,
        }]);
      }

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
        setAttachments(prev => prev.map(a =>
          a.id === tempId ? { ...staged, status: 'ready' as const } : a,
        ));
      } catch (err) {
        console.error(`[stageBuffer] Error staging ${file.name}:`, err);
        setAttachments(prev => prev.map(a =>
          a.id === tempId
            ? { ...a, status: 'error' as const, error: String(err) }
            : a,
        ));
      }
    }
  }, [attachmentsLocked]);

  // ── Attachment management ──────────────────────────────────────

  const removeAttachment = useCallback((id: string) => {
    if (attachmentsLocked) return;
    setAttachments(prev => prev.filter(a => a.id !== id));
  }, [attachmentsLocked]);

  const allReady = attachments.length === 0 || attachments.every(a => a.status === 'ready');
  const hasFailedAttachments = attachments.some((a) => a.status === 'error');
  const sendEnabled = !inputDisabled && !sessionModel.writing && !submissionPending && !sending && !imageGenerating;
  const canSend = sendEnabled && allReady && clipboardRecoveryCount === 0 && (input.trim() || attachments.length > 0);
  const canStop = sending && !inputDisabled && !!onStop;

  const handleSend = useCallback(async (retry?: FailedPrompt) => {
    if (!retry && clipboardRecoveryPending.current > 0) return;
    if (!(retry ? sendEnabled : canSend) || admissionInFlight.current) return;
    const textToSend = retry?.text ?? input;
    const attachmentsToSend = retry ? retry.attachments : (attachments.length ? attachments : undefined);
    const targetId = retry ? retry.targetAgentId ?? null : targetAgentId;
    const target = targetId ? agents.find((agent) => agent.id === targetId) : null;
    const key = getPromptSessionKey(currentSessionKey, target ?? null);
    const workspace = target?.workspace || workspacePath;
    const destination = retry?.destination ?? { sessionKey: key, workspace };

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
        if (!draftModelRef && !sessions?.find((session) => session.key === key)?.createdLocally) {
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
        if (!submission.isTracked() || useChatStore.getState().currentSessionKey !== currentSessionKey
          || (!retry && destinationKeyRef.current !== key)) throw new Error();
      }
      const accepted = onSend(textToSend, attachmentsToSend, targetId);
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
      // An @mention can open another conversation during admission. setInput
      // still addresses the original keyed draft, while transient UI is shared.
      setInput((value) => value === input ? '' : value);
      setAttachments((current) => current === attachments ? [] : current);
      setTargetAgentId((current) => current === targetAgentId ? null : current);
      if (composerSessionRef.current !== currentSessionKey) return;
      setSelectedSkill(null);
      setSkillQuery('');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
      setPickerOpen(false);
      setSkillPickerOpen(false);
      setWorkspaceMenuOpen(false);
    }
  }, [input, attachments, canSend, sendEnabled, currentSessionKey, sessions, agents, onSend, setInput, t, targetAgentId, workspacePath]);

  const handleStop = useCallback(() => {
    if (!canStop) return;
    onStop?.();
  }, [canStop, onStop]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Backspace') {
        const textarea = textareaRef.current;
        const selectionStart = textarea?.selectionStart ?? 0;
        const selectionEnd = textarea?.selectionEnd ?? 0;
        const tokenRange = skillTokenRanges.find((range) =>
          selectionStart === selectionEnd
          && selectionStart > range.start
          && selectionStart <= range.end,
        );

        if (
          tokenRange
        ) {
          e.preventDefault();
          const valueWithoutToken = `${input.slice(0, tokenRange.start)}${input.slice(tokenRange.end)}`;
          setInput(valueWithoutToken);
          setSelectedSkill(null);
          moveCaretTo(tokenRange.start);
          return;
        }

        if (!input) {
          if (selectedSkill) {
            setSelectedSkill(null);
            return;
          }
          if (!admissionInFlight.current) setTargetAgentId(null);
          return;
        }
      }
      if (e.key === 'ArrowLeft' && skillTokenRanges.length > 0) {
        const textarea = textareaRef.current;
        const selectionStart = textarea?.selectionStart ?? 0;
        const selectionEnd = textarea?.selectionEnd ?? 0;
        const tokenRange = skillTokenRanges.find((range) => selectionStart === selectionEnd && selectionStart === range.end);
        if (tokenRange) {
          e.preventDefault();
          moveCaretTo(tokenRange.start);
          return;
        }
      }
      if (e.key === 'ArrowRight' && skillTokenRanges.length > 0) {
        const textarea = textareaRef.current;
        const selectionStart = textarea?.selectionStart ?? 0;
        const selectionEnd = textarea?.selectionEnd ?? 0;
        const tokenRange = skillTokenRanges.find((range) => selectionStart === selectionEnd && selectionStart === range.start);
        if (tokenRange) {
          e.preventDefault();
          moveCaretTo(tokenRange.end);
          return;
        }
      }
      if (e.key === 'Escape') {
        setPickerOpen(false);
        setSkillPickerOpen(false);
        setModelPickerOpen(false);
        setWorkspaceMenuOpen(false);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        const nativeEvent = e.nativeEvent as KeyboardEvent;
        if (isComposingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229) {
          return;
        }
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend, input, moveCaretTo, selectedSkill, setInput, skillTokenRanges],
  );

  // Handle paste (Ctrl/Cmd+V with files).
  // A copied folder arrives as a cloned File with no native path. Reading it as
  // bytes fails, which is the composer "Error" chip. Drop already stages the
  // real path; paste recovers that path from the OS clipboard.
  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data) return;
      const items = data.items ? Array.from(data.items) : [];
      const fileItemCount = items.filter((item) => item.kind === 'file').length;
      const fileListCount = data.files?.length ?? 0;
      if (fileItemCount === 0 && fileListCount === 0) return;
      if (attachmentsLocked) {
        e.preventDefault();
        return;
      }
      e.preventDefault();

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
      const placeholderIds: string[] = recoveryNames.map(() => crypto.randomUUID());
      if (placeholderIds.length > 0) {
        setAttachments((prev) => [
          ...prev,
          ...recoveryNames.map((fileName, index) => ({
            id: placeholderIds[index]!,
            fileName,
            mimeType: bufferFiles[index]?.type || 'application/octet-stream',
            fileSize: bufferFiles[index]?.size ?? 0,
            stagedPath: '',
            sourceKind: 'buffer' as const,
            preview: null,
            status: 'staging' as const,
          })),
        ]);
      }
      clipboardRecoveryPending.current += 1;
      setClipboardRecoveryCount((count) => count + 1);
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
          if (clipboardPathsMatchPaste(clipboardPaths, recoveryNames, window.electron?.platform)) {
            await stagePathFiles(clipboardPaths, placeholderIds);
            return;
          }
          if (bufferFiles.length > 0) {
            const reuseIds = placeholderIds.length === bufferFiles.length ? placeholderIds : undefined;
            if (!reuseIds && placeholderIds.length > 0) {
              setAttachments((prev) => prev.filter((item) => !placeholderIds.includes(item.id)));
            }
            await stageBufferFiles(bufferFiles, reuseIds);
            return;
          }
          if (placeholderIds.length > 0) {
            setAttachments((prev) => prev.filter((item) => !placeholderIds.includes(item.id)));
          }
          toast.error(t('composer.folderDropUnsupported'));
        } finally {
          clipboardRecoveryPending.current = Math.max(0, clipboardRecoveryPending.current - 1);
          setClipboardRecoveryCount((count) => Math.max(0, count - 1));
        }
      })();
    },
    [attachmentsLocked, stageBufferFiles, stagePathFiles, t],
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
      <div className="relative mx-auto w-full max-w-3xl shrink-0 p-4 pb-6">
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
        'relative mx-auto w-full max-w-3xl shrink-0 p-4 pb-6',
      )}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="w-full">
        {failedPrompts && failedPrompts.length > 0 && (
          <div className="mb-3 max-h-[30vh] space-y-2 overflow-y-auto">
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

        {/* Attachment Previews */}
        {attachments.length > 0 && (
          <div className="flex gap-2 mb-3 flex-wrap">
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

        {/* Input Container */}
        <div
          data-testid="chat-composer-box"
          className={`relative bg-surface-modal rounded-2xl shadow-sm border px-3 pt-2.5 pb-1.5 transition-all ${dragOver ? 'border-primary ring-1 ring-primary' : 'border-black/10 dark:border-white/10'}`}
        >
          {selectedTarget && (
            <div className="flex flex-wrap gap-2 pb-1.5">
              <button
                type="button"
                onClick={() => setTargetAgentId(null)}
                disabled={inputDisabled || admitting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1 text-meta font-medium text-foreground transition-colors hover:bg-primary/10"
                title={t('composer.clearTarget')}
              >
                <span>{t('composer.targetChip', { agent: selectedTarget.name })}</span>
                <X className="h-3 w-3 text-muted-foreground" />
              </button>
            </div>
          )}

          {/* Text Row — flush-left */}
          <div className="relative min-h-[48px]">
            {skillTokenRanges.length > 0 && (
              <div
                aria-hidden="true"
                data-testid="chat-composer-highlight"
                className="pointer-events-none absolute inset-0 z-20 overflow-hidden whitespace-pre-wrap break-words text-sm leading-relaxed text-transparent"
              >
                {renderHighlightedComposerText(input, skillTokenRanges, {
                  onPreviewSkill: (name) => {
                    void handleSkillTokenPreview(name);
                  },
                  previewTooltip: t('composer.skillPreviewTooltip', 'Preview SKILL.md'),
                })}
              </div>
            )}
            <Textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                handleInputChange(e.target.value);
                rememberDraftSelection(e.currentTarget);
              }}
              onKeyDown={handleKeyDown}
              onSelect={handleComposerSelection}
              onClick={handleComposerSelection}
              onBlur={(e) => rememberDraftSelection(e.currentTarget)}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              onPaste={handlePaste}
              placeholder={inputDisabled && gatewayUnavailable ? t('composer.gatewayDisconnectedPlaceholder') : ''}
              disabled={inputDisabled || voiceStatus !== 'idle'}
              data-testid="chat-composer-input"
              className={cn(
                'relative z-10 min-h-[48px] max-h-[240px] resize-none border-0 focus-visible:ring-0 focus-visible:ring-offset-0 shadow-none bg-transparent p-0 text-sm leading-relaxed placeholder:text-muted-foreground/60',
                skillTokenRanges.length > 0 && 'selection:bg-primary/20',
              )}
              rows={1}
            />
          </div>

          {/* Action Row — icons on their own line */}
          <div className="mt-1.5 flex items-center gap-1">
            {/* Attach Button */}
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 h-8 w-8 rounded-lg text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10 hover:text-foreground transition-colors"
              onClick={pickFiles}
              disabled={inputDisabled || sending}
              title={t('composer.attachFiles')}
            >
              <Paperclip className="h-3.5 w-3.5" />
            </Button>

            {showAgentPicker && (
              <div ref={pickerRef} className="relative shrink-0">
                <Button
                  variant="ghost"
                  size="icon"
                  data-testid="chat-composer-agent"
                  className={cn(
                    'h-8 w-8 rounded-lg text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10 hover:text-foreground transition-colors',
                    (pickerOpen || selectedTarget) && 'bg-primary/10 text-primary hover:bg-primary/20'
                  )}
                  onClick={() => {
                    setSkillPickerOpen(false);
                    setModelPickerOpen(false);
                    setWorkspaceMenuOpen(false);
                    setPickerOpen((open) => !open);
                  }}
                  disabled={inputDisabled || sending || admitting}
                  title={t('composer.pickAgent')}
                >
                  <AtSign className="h-3.5 w-3.5" />
                </Button>
                {pickerOpen && !admitting && (
                  <div className="absolute left-0 bottom-full z-20 mb-2 w-72 overflow-hidden rounded-2xl border border-black/10 bg-surface-modal p-1.5 shadow-xl dark:border-white/10">
                    <div className="px-3 py-2 text-tiny font-medium text-muted-foreground/80">
                      {t('composer.agentPickerTitle', { currentAgent: currentAgentName })}
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                      {mentionableAgents.map((agent) => (
                        <AgentPickerItem
                          key={agent.id}
                          agent={agent}
                          selected={agent.id === targetAgentId}
                          onSelect={() => {
                            setTargetAgentId(agent.id);
                            setPickerOpen(false);
                            textareaRef.current?.focus();
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div ref={skillPickerRef} className="relative shrink-0">
              <button
                type="button"
                data-testid="chat-composer-skill"
                className={cn(
                  'inline-flex h-8 items-center gap-1 rounded-lg px-1.5 text-meta font-medium text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground focus-visible:outline-none focus-visible:ring-0 disabled:pointer-events-none disabled:opacity-50',
                  (skillPickerOpen || selectedSkill) && 'text-foreground',
                )}
                onClick={() => {
                  setPickerOpen(false);
                  setModelPickerOpen(false);
                  setWorkspaceMenuOpen(false);
                  setSkillPickerOpen((open) => !open);
                }}
                disabled={inputDisabled || sending}
                title={t('composer.pickSkill')}
              >
                <span>{t('composer.skillButton')}</span>
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', skillPickerOpen && 'rotate-180')} />
              </button>
              {skillPickerOpen && (
                <div className="absolute left-0 bottom-full z-20 mb-2 w-80 overflow-hidden rounded-2xl border border-black/10 bg-surface-modal p-1.5 shadow-xl dark:border-white/10">
                  <div className="flex items-center gap-2 rounded-xl border border-black/10 bg-black/[0.03] px-3 py-2 dark:border-white/10 dark:bg-white/[0.04]">
                    <Search className="h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      value={skillQuery}
                      onChange={(event) => setSkillQuery(event.target.value)}
                      placeholder={t('composer.skillSearchPlaceholder')}
                      className="w-full bg-transparent text-meta outline-none placeholder:text-muted-foreground/70"
                      autoFocus
                    />
                  </div>
                  <div className="px-3 py-2 text-tiny font-medium text-muted-foreground/80">
                    {t('composer.skillPickerTitle', { agent: currentAgentName })}
                  </div>
                  <div className="max-h-72 overflow-y-auto">
                    {skillsLoading ? (
                      <div className="px-3 py-4 text-xs text-muted-foreground">
                        {t('composer.skillLoading')}
                      </div>
                    ) : skillsError ? (
                      <div className="px-3 py-4 text-xs text-destructive">
                        {skillsError}
                      </div>
                    ) : filteredQuickSkills.length === 0 ? (
                      <div className="px-3 py-4 text-xs text-muted-foreground">
                        {t('composer.skillEmpty')}
                      </div>
                    ) : (
                      filteredQuickSkills.map((skill) => (
                        <SkillPickerItem
                          key={`${skill.source}:${skill.name}`}
                          skill={skill}
                          selected={false}
                          onSelect={() => {
                            const textarea = textareaRef.current;
                            const nextToken = getSkillPrefix(skill.name);
                            const selectionStart = textarea?.selectionStart ?? input.length;
                            const selectionEnd = textarea?.selectionEnd ?? input.length;
                            let nextValue = input;
                            let adjustedStart = selectionStart;
                            let adjustedEnd = selectionEnd;

                            const leadingSpace = needsLeadingSkillSpace(nextValue, adjustedStart) ? ' ' : '';
                            nextValue = `${nextValue.slice(0, adjustedStart)}${leadingSpace}${nextToken}${nextValue.slice(adjustedEnd)}`;
                            setSelectedSkill(null);
                            setInput(nextValue);
                            setSkillPickerOpen(false);
                            setSkillQuery('');
                            requestAnimationFrame(() => {
                              textareaRef.current?.focus();
                              const cursorPosition = adjustedStart + leadingSpace.length + nextToken.length;
                              textareaRef.current?.setSelectionRange(cursorPosition, cursorPosition);
                            });
                          }}
                        />
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {showModelPicker && (
              <div ref={modelPickerRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="chat-model-picker-button"
                  className={cn(
                    'inline-flex h-8 max-w-[220px] items-center gap-1 rounded-lg px-1.5 text-meta font-medium text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground focus-visible:outline-none focus-visible:ring-0 disabled:pointer-events-none disabled:opacity-50',
                    (modelPickerOpen || sessionModel.writing) && 'text-foreground',
                  )}
                  onClick={() => {
                    if (!sessionModel.value) sessionModel.refresh();
                    setPickerOpen(false);
                    setSkillPickerOpen(false);
                    setWorkspaceMenuOpen(false);
                    setModelPickerOpen((open) => !open);
                  }}
                  disabled={inputDisabled || sending || admitting || !destinationAgent || sessionModel.writing || modelOptions.length === 0}
                  title={t('composer.pickModel')}
                >
                  {sessionModel.writing ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : (
                    <ModelIcon modelName={currentModelLabel} testId="chat-model-picker-current-icon" />
                  )}
                  <span className="truncate">{sessionModel.value ? currentModelLabel : t('composer.pickModel')}</span>
                  <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', modelPickerOpen && 'rotate-180')} />
                </button>
                {modelPickerOpen && modelOptions.length > 0 && (
                  <div
                    className="absolute left-0 bottom-full z-20 mb-2 w-72 overflow-hidden rounded-2xl border border-black/10 bg-surface-modal p-1.5 shadow-xl dark:border-white/10"
                    data-testid="chat-model-picker-menu"
                  >
                    <div className="px-3 py-2 text-tiny font-medium text-muted-foreground/80">
                      {t('composer.modelPickerTitle')}
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                      {modelOptions.map((option) => (
                        <button
                          key={option.modelRef}
                          type="button"
                          onClick={() => void handleSelectModel(option.modelRef)}
                          className={cn(
                            'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors',
                            option.modelRef === effectiveModelRef ? 'bg-black/5 dark:bg-white/10' : 'hover:bg-black/5 dark:hover:bg-white/5'
                          )}
                          aria-pressed={option.modelRef === effectiveModelRef}
                          data-testid={`chat-model-picker-option-${option.label}`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <ModelIcon modelName={option.modelId} testId="chat-model-picker-option-icon" />
                            <span className="min-w-0 truncate">
                              <span>{option.modelId}</span>
                              {option.providerName ? (
                                <>
                                  {' '}
                                  <span className="font-normal text-muted-foreground">{option.providerName}</span>
                                </>
                              ) : null}
                            </span>
                          </span>
                          {option.modelRef === effectiveModelRef && (
                            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {thinking && (
              <ThinkingStrengthPicker
                key={JSON.stringify([destinationKey, effectiveModelRef, thinking.levels.map(({ id }) => id)])}
                profile={thinking}
                disabled={inputDisabled || sending || admitting || sessionModel.writing || !isGatewayUsable}
                onSelect={(level) => {
                  void sessionModel.select(undefined, level).catch((error) => {
                    if (destinationKeyRef.current === destinationKey) toast.error(t('composer.thinkingFailed', { error: String(error) }));
                  });
                }}
              />
            )}

            <div className="ml-auto flex items-center gap-1">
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
                className={`shrink-0 h-8 w-8 rounded-lg transition-colors ${
                  (sending || canSend)
                    ? 'bg-black/5 dark:bg-white/10 text-foreground hover:bg-black/10 dark:hover:bg-white/20'
                    : 'text-muted-foreground/50 hover:bg-transparent bg-transparent'
                }`}
                variant="ghost"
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
          className="mt-2.5 flex min-w-0 items-center justify-between gap-2 text-tiny text-muted-foreground/60"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {workspaceLabel && workspacePath && (
              <div ref={workspaceMenuRef} className="relative min-w-0 shrink" onKeyDown={handleWorkspaceKeyDown}>
                <button
                  type="button"
                  data-testid="chat-workspace-selector"
                  title={workspacePath}
                  aria-disabled={workspaceSelectorDisabled ? 'true' : undefined}
                  aria-expanded={!workspaceSelectorDisabled ? workspaceMenuOpen : undefined}
                  tabIndex={workspaceSelectorDisabled ? -1 : undefined}
                  onClick={workspaceSelectorDisabled ? undefined : handleWorkspaceButtonClick}
                  className={cn(
                    'inline-flex min-w-0 max-w-[260px] items-center gap-1 rounded-full border px-2 py-0.5',
                    'bg-black/[0.02] text-tiny font-medium text-foreground/75 transition-colors dark:bg-white/[0.04]',
                    workspaceSelectorDisabled
                      ? 'cursor-default border-transparent opacity-80'
                      : 'border-black/10 hover:bg-black/5 hover:text-foreground dark:border-white/10 dark:hover:bg-white/10',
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
                {workspaceMenuOpen && !workspaceSelectorDisabled && (
                  <div
                    data-testid="chat-workspace-menu"
                    className="absolute bottom-full left-0 z-20 mb-2 max-h-80 w-64 overflow-y-auto rounded-2xl border border-black/10 bg-surface-modal p-1.5 shadow-xl dark:border-white/10"
                  >
                    <button
                      type="button"
                      data-testid="chat-workspace-default"
                      aria-current={isDefaultWorkspacePath(workspacePath) ? 'true' : undefined}
                      onClick={handleSelectDefaultWorkspace}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10',
                        isDefaultWorkspacePath(workspacePath) && 'bg-black/5 dark:bg-white/10',
                      )}
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{t('composer.defaultWorkspaceOption')}</span>
                      {isDefaultWorkspacePath(workspacePath) && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                    {workspaceOptions.map((option) => {
                      const optionPath = normalizeWorkspacePath(option.path);
                      if (!optionPath || isDefaultWorkspacePath(optionPath)) return null;
                      const selected = optionPath === normalizeWorkspacePath(workspacePath);
                      return (
                        <button
                          key={optionPath}
                          type="button"
                          data-testid={`chat-workspace-option-${encodeURIComponent(optionPath)}`}
                          title={optionPath}
                          aria-current={selected ? 'true' : undefined}
                          onClick={() => handleSelectWorkspace(optionPath)}
                          className={cn(
                            'flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10',
                            selected && 'bg-black/5 dark:bg-white/10',
                          )}
                        >
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate">{option.label}</span>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                    <div className="my-1 border-t border-black/5 dark:border-white/10" />
                    <button
                      type="button"
                      data-testid="chat-workspace-choose-other"
                      onClick={() => void handleChooseOtherWorkspace()}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{t('composer.chooseOtherWorkspaceOption')}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 overflow-hidden text-right">
            <div className="flex min-w-0 items-center justify-end gap-2 overflow-hidden">
              {activeContextUsage && contextUsageLabel && contextUsagePercentage && (
                <ContextUsageIndicator
                  usage={activeContextUsage}
                  label={contextUsageLabel}
                  percentageLabel={contextUsagePercentage}
                />
              )}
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
                className="h-auto shrink-0 p-0 text-tiny"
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
        <div className="flex items-center gap-2 px-3 py-2 bg-surface-input/50 max-w-[200px]">
          <FileIcon mimeType={attachment.mimeType} className="h-5 w-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 overflow-hidden">
            <p className="text-xs font-medium truncate">{attachment.fileName}</p>
            <p className="text-2xs text-muted-foreground">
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
          <span className="text-2xs text-destructive font-medium px-1">Error</span>
        </div>
      )}

      {/* Remove button */}
      <button
        type="button"
        data-testid="chat-attachment-remove"
        onClick={onRemove}
        disabled={disabled}
        className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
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
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'flex w-full flex-col items-start rounded-xl px-3 py-2 text-left transition-colors',
        selected ? 'bg-primary/10 text-foreground' : 'hover:bg-black/5 dark:hover:bg-white/5'
      )}
    >
      <span className="text-sm font-medium text-foreground">{agent.name}</span>
      <span className="text-tiny text-muted-foreground">
        {agent.modelDisplay}
      </span>
    </button>
  );
}

function SkillPickerItem({
  skill,
  selected,
  onSelect,
}: {
  skill: QuickAccessSkill;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-testid={`chat-composer-skill-option-${skill.name}`}
          onClick={onSelect}
          className={cn(
            'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors',
            selected ? 'bg-primary/10 text-foreground' : 'hover:bg-black/5 dark:hover:bg-white/5',
          )}
        >
          <div className="min-w-0">
            <div className="truncate text-meta font-semibold text-foreground">
              <span className="font-mono">/{skill.name}</span>
            </div>
            <div className="truncate text-tiny text-muted-foreground">
              {skill.sourceLabel}
            </div>
          </div>
          <span className="rounded-full border border-black/10 bg-black/[0.03] px-2 py-0.5 text-2xs font-medium text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
            {skill.sourceLabel}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
        {skill.description}
      </TooltipContent>
    </Tooltip>
  );
}
