import { useRef } from 'react';
import { ArrowRight, Bot, CircleCheck, CircleX, Clock, Loader2, MoreHorizontal, Play, SquarePen, Trash2 } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ChannelLogo } from '@/components/channels/ChannelLogo';
import { Button } from '@/components/ui/button';
import * as Menu from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '@/components/ui/tooltip';
import { useAgentsStore } from '@/stores/agents';
import type { CronJob } from '@/types/cron';
import { formatRunTime, parseCronSchedule } from './schedule';
import { deliveryDestination } from './delivery';

type JobAction = (job: CronJob, opener: HTMLButtonElement) => void;
interface ListProps {
  jobs: CronJob[];
  runningJobId: string | null;
  onToggle: (id: string, enabled: boolean) => void;
  onEdit: JobAction;
  onDelete: JobAction;
  onRun: JobAction;
}

function RunTime({ value, t }: { value: string; t: TFunction<'cron'> }) {
  const date = new Date(value);
  return <time dateTime={value} title={date.toLocaleString()}>{formatRunTime(date, t)}</time>;
}

function TaskMenu({ job, onDelete }: { job: CronJob; onDelete: JobAction }) {
  const { t } = useTranslation('cron');
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  return (
    <Menu.Root modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Menu.Trigger asChild>
            <Button ref={trigger} variant="ghost" size="icon" className="size-8 text-muted-foreground"
              aria-label={t('card.more', { name: job.name })}>
              <MoreHorizontal className="size-4" />
            </Button>
          </Menu.Trigger>
        </TooltipTrigger>
        <TooltipPortal><TooltipContent className="max-w-xs break-words">{t('card.more', { name: job.name })}</TooltipContent></TooltipPortal>
      </Tooltip>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6}
          className="clawx-menu-list min-w-32 rounded-xl border border-border bg-surface-modal p-1.5 shadow-xl"
          onCloseAutoFocus={event => {
            if (!pending.current || !trigger.current) return;
            pending.current = false;
            event.preventDefault();
            onDelete(job, trigger.current);
          }}>
          <Menu.Item className="clawx-menu-item flex items-center gap-2 text-sm text-destructive"
            aria-label={t('card.deleteTask', { name: job.name })} onSelect={() => { pending.current = true; }}>
            <Trash2 className="size-4" />{t('common:actions.delete')}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function CronJobList({ jobs, runningJobId, onToggle, onEdit, onDelete, onRun }: ListProps) {
  const { t } = useTranslation('cron');
  const agents = useAgentsStore(s => s.agents);
  return (
    <div className="grid grid-cols-1 gap-4 [@container(min-width:49rem)]:grid-cols-2">
      {jobs.map(job => {
        const agent = agents.find(a => a.id === job.agentId)?.name || job.agentId || '—';
        const schedule = parseCronSchedule(job.schedule, t);
        const once = typeof job.schedule === 'object' && job.schedule?.kind === 'at';
        const last = job.lastRun;
        const failure = last && !last.success;
        const running = runningJobId === job.id;
        const destination = deliveryDestination(job, t);
        return (
          <article key={job.id} data-testid={`cron-job-card-${job.id}`} aria-label={job.name}
            className="flex min-w-0 flex-col rounded-xl border border-border bg-surface-modal p-4 [container-type:inline-size]">
            <div className="flex min-w-0 items-center gap-3">
              <h3 className="min-w-0 flex-1 truncate text-base font-medium" title={job.name}
                data-testid={`cron-job-card-title-${job.id}`}>{job.name}</h3>
              <div data-testid={`cron-job-card-switch-${job.id}`} className="flex shrink-0 items-center gap-2">
                {!job.enabled && <span className="text-meta text-muted-foreground">{t('card.paused')}</span>}
                <Switch aria-label={job.name} checked={job.enabled} onCheckedChange={enabled => onToggle(job.id, enabled)} />
              </div>
            </div>
            <p className="mt-1.5 truncate text-sm text-muted-foreground" title={job.message}>{job.message}</p>
            <div className="mt-4 flex min-w-0 items-center gap-3 text-meta">
              <span className="flex min-w-0 shrink-0 max-w-[48%] items-center gap-1.5">
                <Clock className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate" title={schedule}>{schedule}</span>
              </span>
              <span className="h-3.5 w-px shrink-0 bg-border" />
              <span className="flex min-w-0 items-center gap-1.5">
                <Bot className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate" title={agent}>{agent}</span>
              </span>
              {destination && (
                <span className="flex min-w-0 items-center gap-1.5" title={destination}>
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                  {job.delivery?.channel && <ChannelLogo type={job.delivery.channel} variant="brand" className="size-4" />}
                  <span className="sr-only">{destination}</span>
                  <span className="truncate" aria-hidden>{job.delivery?.to || destination}</span>
                </span>
              )}
            </div>
            <div className="mt-4 border-t border-border" />
            <div className="-mb-1 mt-auto flex items-center justify-between gap-2 pt-2.5">
              <div className="flex min-w-0 flex-col items-start gap-x-2 gap-y-1 text-meta text-muted-foreground [@container(min-width:25rem)]:flex-row [@container(min-width:25rem)]:items-center">
                {failure ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={0} className="flex min-w-0 max-w-full items-center gap-1.5 text-destructive dark:text-red-400">
                        <CircleX className="size-4 shrink-0" role="img" aria-label={t('card.lastRunFailure')} />
                        <span className="truncate">{last.error || t('card.lastRunFailure')}</span>
                      </span>
                    </TooltipTrigger>
                    <TooltipPortal>
                      <TooltipContent className="max-w-xs break-words">
                        {t('card.lastRunFailure')} · {new Date(last.time).toLocaleString()}
                        {last.error && <p>{last.error}</p>}
                      </TooltipContent>
                    </TooltipPortal>
                  </Tooltip>
                ) : last ? (
                  <span className="flex min-w-0 max-w-full items-center gap-1.5">
                    <CircleCheck role="img" aria-label={t('card.lastRunSuccess')} className="size-4 shrink-0 text-green-600 dark:text-green-400" />
                    <span className="truncate" title={new Date(last.time).toLocaleString()}>{t('card.last')} <RunTime value={last.time} t={t} /></span>
                  </span>
                ) : <span>{t('card.neverRun')}</span>}
                {!once && job.enabled && job.nextRun && (
                  <>
                    <span aria-hidden className="hidden [@container(min-width:25rem)]:inline">·</span>
                    <span className="shrink-0">{t('card.nextShort')} <RunTime value={job.nextRun} t={t} /></span>
                  </>
                )}
              </div>
              <div className="-mr-1.5 flex shrink-0 items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-8 text-muted-foreground"
                      aria-label={t('card.runNow')} disabled={running} onClick={event => onRun(job, event.currentTarget)}>
                      {running ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipPortal><TooltipContent>{t('card.runNow')}</TooltipContent></TooltipPortal>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-8 text-muted-foreground"
                      aria-label={t('card.editTask', { name: job.name })} onClick={event => onEdit(job, event.currentTarget)}>
                      <SquarePen className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipPortal><TooltipContent>{t('common:actions.edit')}</TooltipContent></TooltipPortal>
                </Tooltip>
                <TaskMenu job={job} onDelete={onDelete} />
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
