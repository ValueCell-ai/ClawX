/**
 * Settings State Store
 * Manages application settings
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import i18n from '@/i18n';
import { hostApi } from '@/lib/host-api';
import { resolveSupportedLanguage } from '@shared/language';
import { DEFAULT_WORKSPACE_CWD, MAX_RECENT_WORKSPACES } from '@shared/workspace';
import {
  getWorkspaceDisplayLabel,
  isDefaultWorkspacePath,
  normalizeWorkspacePath,
} from '@/lib/workspace-context';

type Theme = 'light' | 'dark' | 'system';
type UpdateChannel = 'stable' | 'beta' | 'dev';
type ChatReplyDisplayMode = 'concise' | 'detailed';

interface SettingsState {
  // General
  theme: Theme;
  language: string;
  startMinimized: boolean;
  launchAtStartup: boolean;
  telemetryEnabled: boolean;

  // Gateway
  gatewayAutoStart: boolean;
  gatewayPort: number;
  proxyEnabled: boolean;
  proxyServer: string;
  proxyHttpServer: string;
  proxyHttpsServer: string;
  proxyAllServer: string;
  proxyBypassRules: string;

  // Update
  updateChannel: UpdateChannel;
  autoCheckUpdate: boolean;

  // UI State
  chatReplyDisplayMode: ChatReplyDisplayMode;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  pinnedSessionKeys: string[];
  devModeUnlocked: boolean;
  chatWorkspacePath: string;
  recentWorkspacePaths: string[];
  workspaceLabels: Record<string, string>;

  // Setup
  setupComplete: boolean;

  // Actions
  init: () => Promise<void>;
  setTheme: (theme: Theme) => void;
  setLanguage: (language: string) => void;
  setStartMinimized: (value: boolean) => void;
  setLaunchAtStartup: (value: boolean) => void;
  setTelemetryEnabled: (value: boolean) => void;
  setGatewayAutoStart: (value: boolean) => void;
  setGatewayPort: (port: number) => void;
  setProxyEnabled: (value: boolean) => void;
  setProxyServer: (value: string) => void;
  setProxyHttpServer: (value: string) => void;
  setProxyHttpsServer: (value: string) => void;
  setProxyAllServer: (value: string) => void;
  setProxyBypassRules: (value: string) => void;
  setUpdateChannel: (channel: UpdateChannel) => void;
  setAutoCheckUpdate: (value: boolean) => void;
  setChatReplyDisplayMode: (mode: ChatReplyDisplayMode) => void;
  setSidebarCollapsed: (value: boolean) => void;
  setSidebarWidth: (value: number) => void;
  toggleSessionPin: (key: string) => Promise<void>;
  removePinnedSessions: (keys: readonly string[]) => Promise<void>;
  setDevModeUnlocked: (value: boolean) => void;
  setChatWorkspacePath: (workspacePath: string) => void;
  setWorkspaceLabel: (workspacePath: string, label: string) => void;
  removeWorkspace: (workspacePath: string, aliases?: readonly string[]) => Promise<void>;
  markSetupComplete: () => void;
  resetSettings: () => void;
}

const defaultSettings = {
  theme: 'system' as Theme,
  language: resolveSupportedLanguage(typeof navigator !== 'undefined' ? navigator.language : undefined),
  startMinimized: false,
  launchAtStartup: false,
  telemetryEnabled: true,
  gatewayAutoStart: true,
  gatewayPort: 18789,
  proxyEnabled: false,
  proxyServer: '',
  proxyHttpServer: '',
  proxyHttpsServer: '',
  proxyAllServer: '',
  proxyBypassRules: '<local>;localhost;127.0.0.1;::1',
  updateChannel: 'stable' as UpdateChannel,
  autoCheckUpdate: true,
  chatReplyDisplayMode: 'concise' as ChatReplyDisplayMode,
  sidebarCollapsed: false,
  sidebarWidth: 280,
  pinnedSessionKeys: [] as string[],
  devModeUnlocked: false,
  chatWorkspacePath: DEFAULT_WORKSPACE_CWD,
  recentWorkspacePaths: [DEFAULT_WORKSPACE_CWD],
  workspaceLabels: {},
  setupComplete: false,
};

const clampSidebarWidth = (value: number) => Math.min(420, Math.max(220, Math.round(value)));

// Serialize only pin writes so rapid pin/unpin actions cannot persist out of order.
let pinWrites: Promise<unknown> = Promise.resolve();
function savePins(keys: string[]): Promise<unknown> {
  const write = pinWrites.catch(() => {}).then(() => hostApi.settings.set('pinnedSessionKeys', keys));
  pinWrites = write;
  return write;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      ...defaultSettings,

      init: async () => {
        try {
          const initialLanguage = get().language;
          const settings = await hostApi.settings.getAll();
          // A selection made on the welcome screen supersedes the startup snapshot.
          const resolvedLanguage = settings.language && get().language === initialLanguage
            ? resolveSupportedLanguage(settings.language)
            : get().language;
          set((state) => ({
            ...state,
            ...settings,
            ...(Array.isArray(settings.pinnedSessionKeys)
              ? { pinnedSessionKeys: [...new Set(settings.pinnedSessionKeys.filter((key): key is string => typeof key === 'string' && key.length > 0))] }
              : { pinnedSessionKeys: state.pinnedSessionKeys }),
            language: resolvedLanguage,
            setupComplete: state.setupComplete || settings.setupComplete === true,
            ...(typeof settings.sidebarWidth === 'number'
              ? { sidebarWidth: clampSidebarWidth(settings.sidebarWidth) }
              : {}),
          }));
          if (resolvedLanguage !== i18n.language) i18n.changeLanguage(resolvedLanguage);
        } catch {
          // Keep renderer-persisted settings as a fallback when the main
          // process store is not reachable.
        }
      },

      setTheme: (theme) => {
        set({ theme });
        void hostApi.settings.set('theme', theme).catch(() => { });
      },
      setLanguage: (language) => {
        const resolvedLanguage = resolveSupportedLanguage(language);
        i18n.changeLanguage(resolvedLanguage);
        set({ language: resolvedLanguage });
        void hostApi.settings.set('language', resolvedLanguage).catch(() => { });
      },
      setStartMinimized: (startMinimized) => set({ startMinimized }),
      setLaunchAtStartup: (launchAtStartup) => {
        set({ launchAtStartup });
        void hostApi.settings.set('launchAtStartup', launchAtStartup).catch(() => { });
      },
      setTelemetryEnabled: (telemetryEnabled) => {
        set({ telemetryEnabled });
        void hostApi.settings.set('telemetryEnabled', telemetryEnabled).catch(() => { });
      },
      setGatewayAutoStart: (gatewayAutoStart) => {
        set({ gatewayAutoStart });
        void hostApi.settings.set('gatewayAutoStart', gatewayAutoStart).catch(() => { });
      },
      setGatewayPort: (gatewayPort) => {
        set({ gatewayPort });
        void hostApi.settings.set('gatewayPort', gatewayPort).catch(() => { });
      },
      setProxyEnabled: (proxyEnabled) => set({ proxyEnabled }),
      setProxyServer: (proxyServer) => set({ proxyServer }),
      setProxyHttpServer: (proxyHttpServer) => set({ proxyHttpServer }),
      setProxyHttpsServer: (proxyHttpsServer) => set({ proxyHttpsServer }),
      setProxyAllServer: (proxyAllServer) => set({ proxyAllServer }),
      setProxyBypassRules: (proxyBypassRules) => set({ proxyBypassRules }),
      setUpdateChannel: (updateChannel) => set({ updateChannel }),
      setAutoCheckUpdate: (autoCheckUpdate) => {
        set({ autoCheckUpdate });
        void hostApi.settings.set('autoCheckUpdate', autoCheckUpdate).catch(() => { });
      },

      toggleSessionPin: async (key) => {
        if (!key.trim()) return;
        const previous = useSettingsStore.getState().pinnedSessionKeys;
        const next = previous.includes(key) ? previous.filter((value) => value !== key) : [key, ...previous];
        set({ pinnedSessionKeys: next });
        try {
          await savePins(next);
        } catch (error) {
          // A later action owns its newer state and must never be rolled back here.
          if (useSettingsStore.getState().pinnedSessionKeys === next) set({ pinnedSessionKeys: previous });
          throw error;
        }
      },
      removePinnedSessions: async (keys) => {
        const removed = new Set(keys);
        const previous = useSettingsStore.getState().pinnedSessionKeys;
        const next = previous.filter((key) => !removed.has(key));
        if (next.length === previous.length) return;
        set({ pinnedSessionKeys: next });
        await savePins(next);
      },
      setChatReplyDisplayMode: (chatReplyDisplayMode) => set({ chatReplyDisplayMode }),
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      setSidebarWidth: (sidebarWidth) => set({ sidebarWidth: clampSidebarWidth(sidebarWidth) }),
      setDevModeUnlocked: (devModeUnlocked) => {
        set({ devModeUnlocked });
        void hostApi.settings.set('devModeUnlocked', devModeUnlocked).catch(() => { });
      },
      setChatWorkspacePath: (chatWorkspacePath) => {
        const normalized = normalizeWorkspacePath(chatWorkspacePath) ?? DEFAULT_WORKSPACE_CWD;
        set((state) => {
          const recentWorkspacePaths = [
            normalized,
            ...state.recentWorkspacePaths.filter((entry) => normalizeWorkspacePath(entry) !== normalized),
          ].slice(0, MAX_RECENT_WORKSPACES);
          const existingLabel = state.workspaceLabels[normalized]?.trim()
            || state.workspaceLabels[chatWorkspacePath.trim()]?.trim();
          const workspaceLabels = !isDefaultWorkspacePath(normalized) && !existingLabel
            ? {
              ...state.workspaceLabels,
              [normalized]: getWorkspaceDisplayLabel(
                normalized,
                '',
                state.workspaceLabels,
                [...state.recentWorkspacePaths, normalized],
              ),
            }
            : state.workspaceLabels;
          void hostApi.settings.setMany({
            chatWorkspacePath: normalized,
            recentWorkspacePaths,
            ...(workspaceLabels !== state.workspaceLabels ? { workspaceLabels } : {}),
          }).catch(() => { });
          return { chatWorkspacePath: normalized, recentWorkspacePaths, workspaceLabels };
        });
      },
      setWorkspaceLabel: (workspacePath, label) => {
        const normalizedPath = workspacePath.trim();
        const normalizedLabel = label.trim();
        if (!normalizedPath || !normalizedLabel) return;
        set((state) => {
          const workspaceLabels = {
            ...state.workspaceLabels,
            [normalizedPath]: normalizedLabel,
          };
          void hostApi.settings.setMany({ workspaceLabels }).catch(() => { });
          return { workspaceLabels };
        });
      },
      removeWorkspace: async (workspacePath, aliases = []) => {
        const targets = new Set(
          [workspacePath, ...aliases]
            .map((path) => normalizeWorkspacePath(path))
            .filter((path): path is string => Boolean(path)),
        );
        if (targets.size === 0) return;
        const isTarget = (candidate: string) => {
          const normalized = normalizeWorkspacePath(candidate);
          return normalized ? targets.has(normalized) : false;
        };
        const state = useSettingsStore.getState();
        const resetsGlobalWorkspace = isTarget(state.chatWorkspacePath);
        const recentWorkspacePaths = state.recentWorkspacePaths.filter((entry) => !isTarget(entry));
        if (
          resetsGlobalWorkspace
          && !recentWorkspacePaths.some((entry) => normalizeWorkspacePath(entry) === DEFAULT_WORKSPACE_CWD)
        ) {
          recentWorkspacePaths.unshift(DEFAULT_WORKSPACE_CWD);
        }
        const workspaceLabels = Object.fromEntries(
          Object.entries(state.workspaceLabels).filter(([path]) => !isTarget(path)),
        );
        const patch = {
          chatWorkspacePath: resetsGlobalWorkspace ? DEFAULT_WORKSPACE_CWD : state.chatWorkspacePath,
          recentWorkspacePaths,
          workspaceLabels,
        };
        set(patch);
        await hostApi.settings.setMany(patch);
      },
      markSetupComplete: () => set({ setupComplete: true }),
      resetSettings: () => set(defaultSettings),
    }),
    {
      name: 'clawx-settings',
    }
  )
);
