import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, ChevronDown, MoreHorizontal, Plus, QrCode, SquarePen, Trash2 } from 'lucide-react';
import type { ChannelSetup } from '@/components/channels/ChannelConfigModal';
import { ChannelLogo } from '@/components/channels/ChannelLogo';
import { Button } from '@/components/ui/button';
import * as Menu from '@/components/ui/dropdown-menu';
import { Select, SelectItem } from '@/components/ui/select';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipPortal } from '@/components/ui/tooltip';
import type { ChannelGroupItem } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import { CHANNEL_META, type ChannelType } from '@/types/channel';
import './channel-account-list.css';

export type ConfiguredApp = ChannelGroupItem & { channelType: ChannelType };
export interface DeleteTarget {
  channelType: ChannelType;
  name?: string;
  accountId?: string;
}

interface ListProps {
  groups: ConfiguredApp[];
  agents: { id: string; name: string }[];
  onSetup: (setup: ChannelSetup) => void;
  onBind: (type: ChannelType, accountId: string, agentId: string) => void;
  onDelete: (target: DeleteTarget, opener: HTMLButtonElement) => void;
  onResetWorkspace: (id: string, opener: HTMLButtonElement) => void;
}

export function ChannelAccountList({ groups, ...actions }: ListProps) {
  const { t } = useTranslation('channels');
  return (
    <section aria-label={t('configured')} className="rounded-xl border border-border bg-surface-modal [container-type:inline-size]">
      <div className="channel-list-heading rounded-t-xl bg-surface-input px-4 py-2.5 text-sm font-medium text-muted-foreground">
        <span>{t('columns.app')}</span>
        <span>{t('columns.account')}</span>
        <span>{t('columns.status')}</span>
        <span>{t('account.bindAgentLabel')}</span>
        <span className="text-center">{t('columns.actions')}</span>
      </div>
      <div className="divide-y divide-border px-4">
        {groups.map(group => <AppGroup key={group.channelType} group={group} {...actions} />)}
      </div>
    </section>
  );
}

function AppGroup({ group, agents, onSetup, onBind, onDelete, onResetWorkspace }: Omit<ListProps, 'groups'> & { group: ConfiguredApp }) {
  const { t } = useTranslation('channels');
  const { channelType: type, accounts, status, statusNote } = group;
  const name = t(`meta.${type}.name`);
  const showAppStatus = !accounts.length || (status !== 'connected' && !accounts.some(a => a.status === status));
  const qr = CHANNEL_META[type].connectionType === 'qr';
  const EditIcon = qr ? QrCode : SquarePen;
  const editLabel = t(qr ? 'account.rescan' : 'account.edit');
  return (
    <div data-testid={`channel-group-${type}`} role="group" aria-label={name} className="channel-list-group">
      <div className="channel-list-app">
        <h3 className="min-w-0 flex-1">
          <ActionMenu app={type} label={name} onDelete={opener => onDelete({ channelType: type }, opener)}>
            {select => (
              <>
                <Menu.Item className="clawx-menu-item flex items-center gap-2 text-sm" onSelect={select(opener => onSetup({
                  mode: 'add', type, opener, existingAccountIds: accounts.map(a => a.accountId),
                }))}>
                  <Plus className="h-4 w-4" />{t('account.add')}
                </Menu.Item>
                {type === 'dingtalk' && !statusNote && (
                  <Menu.Item className="clawx-menu-item text-sm" data-testid="dingtalk-workspace-reset"
                    onSelect={select(opener => onResetWorkspace(group.defaultAccountId, opener))}>
                    {t('account.resetWorkspaceAuth')}
                  </Menu.Item>
                )}
              </>
            )}
          </ActionMenu>
        </h3>
        {showAppStatus && <ConnectionStatus status={status} testId={`channel-status-${type}`} />}
      </div>
      <div className="min-w-0 divide-y divide-border/60">
        {accounts.map(account => {
          const { accountId: id, agentId } = account;
          const displayName = account.name && account.name !== id ? account.name : undefined;
          const label = displayName || (id === 'default' ? t('account.mainAccount') : id);
          const assigned = agents.find(agent => agent.id === agentId);
          return (
            <div key={id} data-testid={`channel-account-${type}-${id}`} className="channel-list-row">
              <div className="channel-list-name min-w-0">
                <p className="truncate text-sm" title={label}>{label}</p>
                {displayName && id !== 'default' && <p className="truncate text-meta text-muted-foreground" title={id}>{id}</p>}
              </div>
              <ConnectionStatus status={account.status} testId={`channel-status-${type}-${id}`} />
              <div className="channel-list-binding flex min-w-0 items-center">
                <label htmlFor={`channel-agent-${type}-${id}`} className="shrink-0 text-sm text-muted-foreground">
                  {t('account.bindAgentLabel')}
                </label>
                <Select
                  id={`channel-agent-${type}-${id}`}
                  title={assigned?.name || agentId || t('account.unassigned')}
                  className="h-8 min-w-0 max-w-40 border-transparent bg-transparent px-2 hover:bg-black/5 data-[state=open]:bg-black/5 dark:hover:bg-white/10 dark:data-[state=open]:bg-white/10"
                  value={agentId || ''}
                  onValueChange={value => onBind(type, id, value)}
                >
                  <AgentOption id="" name={t('account.unassigned')} />
                  {agentId && !assigned && <AgentOption id={agentId} name={agentId} />}
                  {agents.map(agent => <AgentOption key={agent.id} id={agent.id} name={agent.name} />)}
                </Select>
              </div>
              <div className="channel-list-actions flex justify-end gap-1">
                <Tooltip disableHoverableContent>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={editLabel} className="h-8 w-8 text-muted-foreground"
                      onClick={event => onSetup({ mode: 'edit', type, accountId: id, opener: event.currentTarget })}>
                      <EditIcon className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipPortal><TooltipContent>{editLabel}</TooltipContent></TooltipPortal>
                </Tooltip>
                <ActionMenu label={t('account.actions')} onDelete={opener => onDelete({ channelType: type, accountId: id, name: displayName }, opener)} />
              </div>
              {account.lastError ? (
                <p className="col-span-full break-words text-sm text-destructive">{account.lastError}</p>
              ) : account.statusReason && account.status === 'degraded' && (
                <p className="col-span-full text-sm text-yellow-700 dark:text-yellow-300">{t(`health.reasons.${account.statusReason}`)}</p>
              )}
            </div>
          );
        })}
        {statusNote && (
          <div className="flex flex-wrap items-center gap-2 py-2">
            <p className="text-sm text-yellow-700 dark:text-yellow-400" data-testid={`channel-note-${type}`}>
              {t(`health.reasons.${statusNote}`)}
            </p>
            {type === 'dingtalk' && statusNote === 'dingtalk_dws_auth_required' && (
              <Button size="sm" variant="outline" className="h-8" data-testid="dingtalk-workspace-authorize"
                onClick={event => onSetup({ mode: 'authorize', type, accountId: group.defaultAccountId, opener: event.currentTarget })}>
                {t('account.authorizeWorkspace')}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

type MenuAction = (opener: HTMLButtonElement) => void;

function ActionMenu({ app, label, children, onDelete }: {
  app?: ChannelType;
  label: string;
  children?: (select: (action: MenuAction) => () => void) => ReactNode;
  onDelete: MenuAction;
}) {
  const { t } = useTranslation('channels');
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<MenuAction | null>(null);
  const select = (action: MenuAction) => () => { pending.current = action; };
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>
        {app ? (
          <Button ref={trigger} variant="ghost" title={label} className="-ml-2 h-9 max-w-full justify-start gap-1.5 px-2">
            <ChannelLogo type={app} variant="brand" className="mr-1 h-6 w-6" />
            <span className="truncate">{label}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </Button>
        ) : (
          <Button ref={trigger} size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" aria-label={label} title={label}>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align={app ? 'start' : 'end'} sideOffset={6}
          className="clawx-menu-list min-w-40 rounded-xl border border-border bg-surface-modal p-1.5 shadow-xl"
          onCloseAutoFocus={event => {
            // Hand focus to the dialog once the menu finishes closing.
            const action = pending.current;
            pending.current = null;
            if (!action || !trigger.current) return;
            event.preventDefault();
            action(trigger.current);
          }}>
          {children?.(select)}
          <Menu.Item className="clawx-menu-item flex items-center gap-2 text-sm text-destructive" onSelect={select(onDelete)}>
            <Trash2 className="h-4 w-4" />
            {t(app ? 'account.deleteChannel' : 'account.delete')}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function ConnectionStatus({ status, testId }: { status: ChannelGroupItem['status']; testId: string }) {
  const { t } = useTranslation('channels');
  return (
    <span data-testid={testId} className="inline-flex items-center gap-1.5 text-meta text-muted-foreground">
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', {
        connected: 'bg-green-500', connecting: 'bg-sky-500 motion-safe:animate-pulse',
        degraded: 'bg-yellow-500', error: 'bg-destructive', disconnected: 'bg-muted-foreground',
      }[status])} />
      {t(`account.connectionStatus.${status}`)}
    </span>
  );
}

function AgentOption({ id, name }: { id: string; name: string }) {
  return (
    <SelectItem value={id} textValue={name}>
      <span className={cn('flex min-w-0 items-center gap-2', !id && 'text-muted-foreground')}>
        <Bot aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{name}</span>
      </span>
    </SelectItem>
  );
}
