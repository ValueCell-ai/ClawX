import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, FolderOpen, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog } from '@/components/ui/dialog';
import { ConfigDialogContent } from '@/components/ui/config-dialog-content';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { ModelPicker } from '@/components/common/ModelPicker';
import { hostApi, type ChannelGroupItem } from '@/lib/host-api';
import type { AgentWorkspaceSnapshot } from '@/lib/agent-workspace';
import { cn } from '@/lib/utils';
import { ChannelLogo } from '@/components/channels/ChannelLogo';
import { splitModelRef } from '@/lib/model-options';
import { useAgentsStore } from '@/stores/agents';
import { useAgentModels } from './use-agent-models';
import { AgentFilesPanel } from './AgentFilesPanel';
import { CHANNEL_NAMES, type ChannelType } from '@/types/channel';
import type { AgentSummary } from '@/types/agent';

export function AgentDetails({ writable, open, agent, workspace, channelGroups, onClose, onReturnFocus, onWorkspaceSaved }: {
  writable: boolean;
  open: boolean;
  agent: AgentSummary;
  workspace?: AgentWorkspaceSnapshot;
  channelGroups: ChannelGroupItem[];
  onClose: () => void;
  onReturnFocus: () => void;
  onWorkspaceSaved: () => void;
}) {
  const { t } = useTranslation('agents');
  const navigate = useNavigate();
  const { updateAgent, updateAgentModel } = useAgentsStore();
  const modelOptions = useAgentModels();
  const [tab, setTab] = useState('overview');
  const [name, setName] = useState(agent.name);
  const [savingOverview, setSavingOverview] = useState(false);
  // Null means the existing OpenClaw configuration has not been edited.
  const [modelDraft, setModelDraft] = useState<string | null>(null);
  const [editingStyle, setEditingStyle] = useState(false);
  const [styleDraft, setStyleDraft] = useState('');
  const styleBaseRef = useRef('');
  const latestStyleRef = useRef('');
  const [styleConflict, setStyleConflict] = useState(false);
  const [savingStyle, setSavingStyle] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const pendingNavigation = useRef<(() => void) | undefined>(undefined);
  const [previewRevision, setPreviewRevision] = useState(0);
  const activeTabRef = useRef<HTMLButtonElement>(null);
  // Moving the tabs between the overview toolbar and file navigation replaces
  // their DOM nodes. Restore focus only for that move, not for other form edits.
  useLayoutEffect(() => { activeTabRef.current?.focus({ preventScroll: true }); }, [tab]);
  useEffect(() => { setName(agent.name); }, [agent.name]);
  const nameChanged = name.trim() !== agent.name;
  const modelChanged = modelDraft !== null && modelDraft !== agent.modelRef;
  const selectedModel = modelDraft ?? agent.modelRef ?? null;
  const styleChanged = editingStyle && styleDraft !== styleBaseRef.current;
  const busy = savingOverview || savingStyle;
  const finishClose = (action?: () => void) => { onClose(); action?.(); };
  const requestClose = (action?: () => void) => {
    if (busy) return;
    pendingNavigation.current = action;
    if (nameChanged || modelChanged || styleChanged) setConfirmClose(true);
    else finishClose(action);
  };
  const soulFile = workspace?.files.find(file => file.fileName === 'SOUL.md');
  const refreshFiles = () => { setPreviewRevision(value => value + 1); onWorkspaceSaved(); };
  const changeTab = (value: string) => { setTab(value); if (value === 'profile') refreshFiles(); };
  const boundAccounts = channelGroups.flatMap(group => group.accounts.filter(account => account.agentId === agent.id).map(account => ({ ...account, channelType: group.channelType, channelName: CHANNEL_NAMES[group.channelType as ChannelType] || group.channelType })));
  const saveOverview = async () => {
    if (!writable || busy || !name.trim() || (!nameChanged && !modelChanged)) return;
    if (modelChanged && !splitModelRef(modelDraft)) { toast.error(t('toast.agentModelInvalid')); return; }
    setSavingOverview(true);
    let field: 'name' | 'model' = 'name';
    let nameSaved = false;
    try {
      if (nameChanged) { await updateAgent(agent.id, name.trim()); nameSaved = true; }
      field = 'model';
      const incomplete = modelChanged && modelDraft && await updateAgentModel(agent.id, modelDraft);
      if (incomplete) toast.warning(t('toast.publicationIncomplete'));
      else toast.success(t('toast.agentUpdated'));
      // A separate SOUL.md draft cannot be committed with these settings.
      if (styleChanged) setTab('profile');
      else onClose();
    } catch (error) {
      const key = field === 'name' ? 'toast.agentUpdateFailed' : nameSaved ? 'toast.agentOverviewPartialSave' : 'toast.agentModelUpdateFailed';
      toast.error(t(key, { error: String(error) }));
    } finally {
      setSavingOverview(false);
    }
  };
  const saveStyle = async () => {
    if (!writable || !soulFile || !styleChanged || busy) return;
    setSavingStyle(true);
    try {
      const result = await hostApi.agents.saveInstructions(agent.id, styleBaseRef.current, styleDraft);
      if (result.conflict) {
        latestStyleRef.current = result.content ?? '';
        setStyleConflict(true);
        refreshFiles();
        toast.error(t('profile.fileChanged'));
        return;
      }
      setEditingStyle(false);
      refreshFiles();
      toast.success(t('profile.styleSaved'));
    } catch (error) { toast.error(t('profile.styleSaveFailed', { error: String(error) })); }
    finally { setSavingStyle(false); }
  };
  const openWorkspace = async () => {
    try {
      const error = await hostApi.shell.openPath(agent.workspace);
      if (error) toast.error(t('profile.openFolderFailed'));
    } catch {
      toast.error(t('profile.openFolderFailed'));
    }
  };
  const tabControls = <TabsList variant="page" aria-label={t('settingsDialog.title', { name: agent.name })}>
    {(['overview', 'profile'] as const).map(value => <TabsTrigger ref={tab === value ? activeTabRef : undefined} key={value} variant="page" value={value} disabled={busy} data-testid={`agent-tab-${value}`}>{t(`detailTabs.${value}`)}</TabsTrigger>)}
  </TabsList>;
  return <Dialog open={open} onOpenChange={next => { if (!next) requestClose(); }}>
    <ConfigDialogContent data-testid="agent-detail-dialog" layout="split" title={agent.name}
      description={agent.isDefault ? t('detailTabs.defaultAssistant') : t('settingsDialog.agentIdLabel') + ': ' + agent.id}
      closeLabel={t('profile.close')} closeDisabled={busy} onClose={() => requestClose()}
      onCloseAutoFocus={event => { event.preventDefault(); onReturnFocus(); }}
      footer={<>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => requestClose()}>{t(tab === 'overview' ? 'common:actions.cancel' : 'common:actions.close')}</Button>
        {tab === 'overview' && <Button size="sm" data-testid="agent-overview-save" disabled={!writable || busy || !name.trim() || (!nameChanged && !modelChanged)} onClick={() => void saveOverview()}>{savingOverview && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{t('common:actions.save')}</Button>}
      </>}>
      <Tabs value={tab} onValueChange={changeTab} className="flex min-h-0 flex-1 flex-col">
        {tab === 'overview' && <div className="w-full shrink-0 p-2 sm:w-52 sm:px-3">{tabControls}</div>}
        <div data-testid="agent-detail-content" className={cn('min-h-0 flex-1', tab === 'profile' ? 'overflow-hidden' : 'clawx-scroll-fade overflow-y-auto px-5 pb-5 pt-4')}>
          <TabsContent value="overview" className="m-0">
            <div className="space-y-4">
              <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,6rem)_minmax(0,1fr)] sm:gap-3">
                <Label htmlFor="agent-settings-name" className="text-sm font-medium text-foreground sm:pt-2">{t('settingsDialog.nameLabel')}</Label>
                <Input id="agent-settings-name" value={name} onChange={event => setName(event.target.value)} className="h-9 min-w-0 bg-surface-modal font-sans text-foreground" maxLength={120} disabled={!writable || busy} />
              </div>
              <section className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,6rem)_minmax(0,1fr)] sm:gap-3" aria-labelledby="agent-model-title">
                <span id="agent-model-title" className="text-sm font-medium text-foreground sm:pt-2">{t('settingsDialog.modelLabel')}</span>
                <div className="min-w-0 space-y-2">
                  <div data-testid="agent-model-select"><ModelPicker options={modelOptions} value={selectedModel} label={modelOptions.find(option => option.modelRef === selectedModel)?.modelId || selectedModel || t('profile.notConfigured')}
                    title={t('settingsDialog.modelLabel')} valueTitle={selectedModel || undefined} providerLabel={t('settingsDialog.modelProviderLabel')} labelledBy="agent-model-title" testIdPrefix="agent-model-picker"
                    onValueChange={value => setModelDraft(value === agent.modelRef ? null : value)} disabled={!writable || busy} side="bottom" align="start"
                    className="h-9 w-full max-w-none border border-input bg-surface-modal px-3 text-sm font-normal text-foreground sm:max-w-none" /></div>
                  {agent.inheritedModel && !modelChanged && <p data-testid="agent-model-legacy-hint" className="text-sm leading-relaxed text-muted-foreground">{t('profile.legacyModelHint')}</p>}
                  {!modelOptions.length && <p className="text-sm text-muted-foreground">{t('settingsDialog.modelProviderEmpty')}</p>}
                </div>
              </section>
              <section className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,6rem)_minmax(0,1fr)] sm:gap-3">
                <h3 className="text-sm font-medium text-foreground sm:pt-2">{t('detailTabs.directory')}</h3>
                <div className="flex min-h-9 min-w-0 items-center gap-3"><span className="min-w-0 flex-1 truncate text-sm text-foreground" title={agent.workspace}>{agent.workspace}</span><Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t('profile.openFolder')} onClick={() => void openWorkspace()}><FolderOpen className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>{t('profile.openFolder')}</TooltipContent></Tooltip></div>
              </section>
              <section className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,6rem)_minmax(0,1fr)] sm:gap-3">
                <h3 className="text-sm font-medium text-foreground sm:pt-2">{t('profile.channelsTitle')}</h3>
                <div className="flex min-w-0 items-start gap-2"><div className="min-w-0 flex-1 space-y-2 py-2">{boundAccounts.length ? boundAccounts.map(account => <div key={`${account.channelType}-${account.accountId}`} className="flex min-w-0 items-center gap-2 text-sm"><ChannelLogo type={account.channelType} className="h-4 w-4" /><span className="min-w-0 truncate" title={`${account.channelName} · ${account.name || account.accountId}`}>{account.channelName} · {account.name || account.accountId}</span></div>) : <p className="text-sm text-muted-foreground">{t('detailTabs.noBindings')}</p>}</div><Button variant="ghost" size="sm" className="h-9 shrink-0 gap-1 px-2 text-primary" onClick={() => requestClose(() => navigate('/channels'))}>{t('profile.manageChannels')}<ArrowUpRight className="h-3.5 w-3.5" /></Button></div>
              </section>
            </div>
          </TabsContent>
          <TabsContent value="profile" forceMount className="m-0 h-full min-h-0 flex-col data-[state=active]:flex data-[state=inactive]:hidden">
            <AgentFilesPanel workspace={workspace} active={open && tab === 'profile'} revision={previewRevision} editingStyle={editingStyle}
              navigationHeader={tab === 'profile' ? tabControls : undefined}
              onEdit={writable ? () => { styleBaseRef.current = workspace?.instructions ?? ''; setStyleDraft(styleBaseRef.current); setStyleConflict(false); setEditingStyle(true); } : undefined}
              editorActions={<>
                <Button variant="outline" size="sm" onClick={() => setEditingStyle(false)} disabled={savingStyle}>{t('common:actions.cancel')}</Button>
                <Button size="sm" onClick={() => void saveStyle()} disabled={!writable || busy || !styleChanged}>{savingStyle && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{t('common:actions.save')}</Button>
              </>}
              editor={<div data-testid="agent-style-content" className="flex h-full min-h-0 flex-col gap-3 px-6 py-4 focus-within:ring-1 focus-within:ring-inset focus-within:ring-foreground/10">
                <Label htmlFor="agent-style-editor" className="sr-only">{t('profile.workStyle')} · SOUL.md</Label>
                <Textarea autoFocus id="agent-style-editor" data-testid="agent-style-editor" value={styleDraft} onChange={event => setStyleDraft(event.target.value)} rows={7} className="min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent p-0 font-mono text-sm leading-relaxed shadow-none focus-visible:border-transparent focus-visible:ring-0" disabled={savingStyle} />
                {styleConflict && <div role="alert" className="shrink-0 space-y-1 text-sm text-amber-700 dark:text-amber-400"><p>{t('profile.fileChanged')}</p><Button variant="outline" size="sm" onClick={() => { styleBaseRef.current = latestStyleRef.current; setStyleDraft(latestStyleRef.current); setStyleConflict(false); }}>{t('profile.reloadStyle')}</Button></div>}
              </div>} />
          </TabsContent>
        </div>
      </Tabs>
    </ConfigDialogContent>
    <ConfirmDialog open={confirmClose} title={t('settingsDialog.unsavedChangesTitle')} message={t('settingsDialog.unsavedChangesMessage')} confirmLabel={t('settingsDialog.closeWithoutSaving')} cancelLabel={t('common:actions.cancel')} onCancel={() => { setConfirmClose(false); pendingNavigation.current = undefined; }} onConfirm={() => { setConfirmClose(false); setName(agent.name); setModelDraft(null); setEditingStyle(false); finishClose(pendingNavigation.current); }} />
  </Dialog>;
}
