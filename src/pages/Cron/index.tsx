/**
 * Cron Page
 * Manage scheduled tasks
 */
import {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import {
  Plus,
  Clock,
  Play,
  Trash2,
  RefreshCw,
  Calendar,
  Pencil,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  XCircle,
  MessageSquare,
  Loader2,
  Timer,
  History,
  Bot,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { MenuSelectionIndicator } from '@/components/ui/menu-selection';
import { menuOptionStateClass } from '@/components/ui/menu-selection-styles';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectItem, type SelectProps } from '@/components/ui/select';
import { ComposerEditor, type ComposerEditorHandle } from '@/components/composer/ComposerEditor';
import { ChannelLogo } from '@/components/channels/ChannelLogo';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog } from '@/components/ui/dialog';
import { ConfigDialogContent } from '@/components/ui/config-dialog-content';
import {
  hostApi,
  type ChannelTargetOption,
  type DeliveryChannelAccount,
  type DeliveryChannelGroup,
} from '@/lib/host-api';
import { useCronStore } from '@/stores/cron';
import { useGatewayStore } from '@/stores/gateway';
import { useAgentsStore } from '@/stores/agents';
import { useChatStore } from '@/stores/chat';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ListEmptyState } from '@/components/common/ListEmptyState';
import { ManagementPageHeader } from '@/components/layout/ManagementPageHeader';
import cronHeaderIllustration from '@/assets/illustrations/cron-header.webp';
import { cn } from '@/lib/utils';
import { fetchQuickAccessSkills } from '@/lib/quick-access-skills';
import { toast } from 'sonner';
import type { CronJob, CronJobCreateInput, CronSchedule, ScheduleType } from '@/types/cron';
import type { QuickAccessSkill } from '@/types/skill';
import { CHANNEL_ICONS, CHANNEL_NAMES, type ChannelType } from '@/types/channel';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { isGatewayStopped } from '@/lib/gateway-status';

// Common cron schedule presets
const schedulePresets: { key: string; value: string; type: ScheduleType }[] = [
  { key: 'everyMinute', value: '* * * * *', type: 'interval' },
  { key: 'every5Min', value: '*/5 * * * *', type: 'interval' },
  { key: 'every15Min', value: '*/15 * * * *', type: 'interval' },
  { key: 'everyHour', value: '0 * * * *', type: 'interval' },
  { key: 'daily9am', value: '0 9 * * *', type: 'daily' },
  { key: 'daily6pm', value: '0 18 * * *', type: 'daily' },
  { key: 'weeklyMon', value: '0 9 * * 1', type: 'weekly' },
  { key: 'monthly1st', value: '0 9 1 * *', type: 'monthly' },
];

// Parse cron schedule to human-readable format
// Handles both plain cron strings and Gateway CronSchedule objects:
//   { kind: "cron", expr: "...", tz?: "..." }
//   { kind: "every", everyMs: number }
//   { kind: "at", at: "..." }
function parseCronSchedule(schedule: unknown, t: TFunction<'cron'>): string {
  // Handle Gateway CronSchedule object format
  if (schedule && typeof schedule === 'object') {
    const s = schedule as { kind?: string; expr?: string; tz?: string; everyMs?: number; at?: string };
    if (s.kind === 'cron' && typeof s.expr === 'string') {
      return parseCronExpr(s.expr, t);
    }
    if (s.kind === 'every' && typeof s.everyMs === 'number') {
      const ms = s.everyMs;
      if (ms < 60_000) return t('schedule.everySeconds', { count: Math.round(ms / 1000) });
      if (ms < 3_600_000) return t('schedule.everyMinutes', { count: Math.round(ms / 60_000) });
      if (ms < 86_400_000) return t('schedule.everyHours', { count: Math.round(ms / 3_600_000) });
      return t('schedule.everyDays', { count: Math.round(ms / 86_400_000) });
    }
    if (s.kind === 'at' && typeof s.at === 'string') {
      try {
        return t('schedule.onceAt', { time: new Date(s.at).toLocaleString() });
      } catch {
        return t('schedule.onceAt', { time: s.at });
      }
    }
    return String(schedule);
  }

  // Handle plain cron string
  if (typeof schedule === 'string') {
    return parseCronExpr(schedule, t);
  }

  return String(schedule ?? t('schedule.unknown'));
}

// Parse a plain cron expression string to human-readable text
function parseCronExpr(cron: string, t: TFunction<'cron'>): string {
  const preset = schedulePresets.find((p) => p.value === cron);
  if (preset) return t(`presets.${preset.key}` as const);

  const parts = cron.split(' ');
  if (parts.length !== 5) return cron;

  const [minute, hour, dayOfMonth, , dayOfWeek] = parts;

  const isNum = (value: string) => /^\d+$/.test(value);
  if (minute === '*' && hour === '*') return t('presets.everyMinute');
  if (minute.startsWith('*/')) return t('schedule.everyMinutes', { count: Number(minute.slice(2)) });
  if (hour === '*' && dayOfMonth === '*' && dayOfWeek === '*' && isNum(minute)) {
    return minute === '0' ? t('presets.everyHour') : t('schedule.hourlyAt', { minute: minute.padStart(2, '0') });
  }
  if (dayOfMonth === '*' && dayOfWeek === '1-5' && isNum(minute) && isNum(hour)) {
    return t('schedule.weekdaysAt', { time: `${hour}:${minute.padStart(2, '0')}` });
  }
  if (dayOfWeek !== '*' && dayOfMonth === '*') {
    const dayLabel =
      isNum(dayOfWeek) && Number(dayOfWeek) <= 6
        ? t(`weekdays.${WEEKDAY_KEYS[Number(dayOfWeek)]}` as const)
        : dayOfWeek;
    return t('schedule.weeklyAt', { day: dayLabel, time: `${hour}:${minute.padStart(2, '0')}` });
  }
  if (dayOfMonth !== '*') {
    return t('schedule.monthlyAtDay', { day: dayOfMonth, time: `${hour}:${minute.padStart(2, '0')}` });
  }
  if (hour !== '*') {
    return t('schedule.dailyAt', { time: `${hour}:${minute.padStart(2, '0')}` });
  }

  return cron;
}

function estimateNextRun(scheduleExpr: string): string | null {
  const now = new Date();
  const next = new Date(now.getTime());

  if (scheduleExpr === '* * * * *') {
    next.setSeconds(0, 0);
    next.setMinutes(next.getMinutes() + 1);
    return next.toLocaleString();
  }

  if (scheduleExpr === '*/5 * * * *') {
    const delta = 5 - (next.getMinutes() % 5 || 5);
    next.setSeconds(0, 0);
    next.setMinutes(next.getMinutes() + delta);
    return next.toLocaleString();
  }

  if (scheduleExpr === '*/15 * * * *') {
    const delta = 15 - (next.getMinutes() % 15 || 15);
    next.setSeconds(0, 0);
    next.setMinutes(next.getMinutes() + delta);
    return next.toLocaleString();
  }

  if (scheduleExpr === '0 * * * *') {
    next.setMinutes(0, 0, 0);
    next.setHours(next.getHours() + 1);
    return next.toLocaleString();
  }

  if (scheduleExpr === '0 9 * * *' || scheduleExpr === '0 18 * * *') {
    const targetHour = scheduleExpr === '0 9 * * *' ? 9 : 18;
    next.setSeconds(0, 0);
    next.setHours(targetHour, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    return next.toLocaleString();
  }

  if (scheduleExpr === '0 9 * * 1') {
    next.setSeconds(0, 0);
    next.setHours(9, 0, 0, 0);
    const day = next.getDay();
    const daysUntilMonday = day === 1 ? 7 : (8 - day) % 7;
    next.setDate(next.getDate() + daysUntilMonday);
    return next.toLocaleString();
  }

  if (scheduleExpr === '0 9 1 * *') {
    next.setSeconds(0, 0);
    next.setDate(1);
    next.setHours(9, 0, 0, 0);
    if (next <= now) next.setMonth(next.getMonth() + 1);
    return next.toLocaleString();
  }

  return null;
}

function isKnownChannelType(value: string): value is ChannelType {
  return value in CHANNEL_NAMES;
}

function getChannelDisplayName(value: string): string {
  return isKnownChannelType(value) ? CHANNEL_NAMES[value] : value;
}

function getDeliveryAccountDisplayName(account: DeliveryChannelAccount, t: TFunction): string {
  return account.accountId === 'default' && account.name === account.accountId
    ? t('channels:account.mainAccount')
    : account.name;
}

const TESTED_CRON_DELIVERY_CHANNELS = new Set<string>(['feishu', 'telegram', 'qqbot', 'wecom', 'wechat']);

function isSupportedCronDeliveryChannel(channelType: string): boolean {
  return TESTED_CRON_DELIVERY_CHANNELS.has(channelType);
}

interface SelectFieldProps extends SelectProps {
  children: ReactNode;
}

const cronFieldClass = 'h-9 rounded-lg bg-surface-modal text-sm shadow-none';
// The track shares the recessed tray's fill, so it needs its own inset edge there.
const cronSegmentTrackClass = 'flex w-full gap-1 rounded-lg bg-surface-input p-1 ring-1 ring-inset ring-border/70';
const cronSegmentClass = 'flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-surface-modal aria-pressed:text-foreground aria-pressed:shadow-sm';

function SelectField({ className, children, ...props }: SelectFieldProps) {
  return <Select className={cn(cronFieldClass, className)} {...props}>{children}</Select>;
}

// Create/Edit Task Dialog
interface TaskDialogProps {
  open: boolean;
  job?: CronJob;
  configuredChannels: DeliveryChannelGroup[];
  returnFocusTo: HTMLElement | null;
  onClose: () => void;
  onSave: (input: CronJobCreateInput) => Promise<void>;
}

// ── Schedule builder (recurring / once tabs) ─────────────────────

type ScheduleMode = 'recurring' | 'once';
type RecurrenceKind = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'custom';

const RECURRENCE_KINDS: RecurrenceKind[] = ['hourly', 'daily', 'weekdays', 'weekly', 'custom'];
// cron day-of-week is 0-6 with 0 = Sunday
const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

interface ScheduleFormState {
  mode: ScheduleMode;
  recurrence: RecurrenceKind;
  timeOfDay: string; // HH:MM for daily/weekdays/weekly
  weekday: number; // 0-6 for weekly
  hourlyMinute: number; // 0-59 for hourly
  customCron: string;
  onceDate: string; // YYYY-MM-DD
  onceTime: string; // HH:MM
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function toDateInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function toTimeInputValue(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function defaultScheduleForm(): ScheduleFormState {
  const now = new Date();
  return {
    mode: 'recurring',
    recurrence: 'daily',
    timeOfDay: '09:00',
    weekday: 1,
    hourlyMinute: 0,
    customCron: '',
    onceDate: toDateInputValue(now),
    onceTime: '09:00',
  };
}

function parseCronExprToForm(expr: string, base: ScheduleFormState): ScheduleFormState {
  const trimmed = expr.trim();
  const parts = trimmed.split(/\s+/);
  const isNum = (value: string) => /^\d+$/.test(value);
  if (parts.length !== 5) {
    return { ...base, mode: 'recurring', recurrence: 'custom', customCron: trimmed };
  }
  const [minute, hour, dom, mon, dow] = parts;
  if (isNum(minute) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return {
      ...base,
      mode: 'recurring',
      recurrence: 'hourly',
      hourlyMinute: Math.min(59, Math.max(0, Number(minute))),
    };
  }
  if (isNum(minute) && isNum(hour) && dom === '*' && mon === '*') {
    const timeOfDay = `${pad2(Number(hour))}:${pad2(Number(minute))}`;
    if (dow === '*') return { ...base, mode: 'recurring', recurrence: 'daily', timeOfDay };
    if (dow === '1-5') return { ...base, mode: 'recurring', recurrence: 'weekdays', timeOfDay };
    if (isNum(dow) && Number(dow) >= 0 && Number(dow) <= 6) {
      return { ...base, mode: 'recurring', recurrence: 'weekly', weekday: Number(dow), timeOfDay };
    }
  }
  return { ...base, mode: 'recurring', recurrence: 'custom', customCron: trimmed };
}

function parseScheduleToForm(job?: CronJob): ScheduleFormState {
  const base = defaultScheduleForm();
  const schedule = job?.schedule;
  if (!schedule) return base;
  if (typeof schedule === 'string') {
    return schedule.trim() ? parseCronExprToForm(schedule, base) : base;
  }
  if (typeof schedule === 'object') {
    if (schedule.kind === 'at' && typeof schedule.at === 'string') {
      const date = new Date(schedule.at);
      if (!Number.isNaN(date.getTime())) {
        return { ...base, mode: 'once', onceDate: toDateInputValue(date), onceTime: toTimeInputValue(date) };
      }
      return { ...base, mode: 'once' };
    }
    if (schedule.kind === 'cron' && typeof schedule.expr === 'string') {
      return parseCronExprToForm(schedule.expr, base);
    }
    // 'every' (interval) schedules are not editable through this builder.
    return base;
  }
  return base;
}

function buildScheduleFromForm(form: ScheduleFormState): string | CronSchedule {
  if (form.mode === 'once') {
    const dateTime = new Date(`${form.onceDate}T${form.onceTime || '00:00'}`);
    return { kind: 'at', at: dateTime.toISOString() };
  }
  const [hourRaw, minuteRaw] = (form.timeOfDay || '09:00').split(':');
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  switch (form.recurrence) {
    case 'hourly':
      return `${form.hourlyMinute} * * * *`;
    case 'daily':
      return `${minute} ${hour} * * *`;
    case 'weekdays':
      return `${minute} ${hour} * * 1-5`;
    case 'weekly':
      return `${minute} ${hour} * * ${form.weekday}`;
    case 'custom':
    default:
      return form.customCron.trim();
  }
}

function computeNextRunPreviewFromForm(form: ScheduleFormState): string | null {
  const now = new Date();
  if (form.mode === 'once') {
    const dateTime = new Date(`${form.onceDate}T${form.onceTime || '00:00'}`);
    return Number.isNaN(dateTime.getTime()) ? null : dateTime.toLocaleString();
  }
  const [hourRaw, minuteRaw] = (form.timeOfDay || '09:00').split(':');
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  const next = new Date(now.getTime());
  next.setSeconds(0, 0);
  switch (form.recurrence) {
    case 'hourly': {
      next.setMinutes(form.hourlyMinute);
      if (next <= now) next.setHours(next.getHours() + 1);
      return next.toLocaleString();
    }
    case 'daily': {
      next.setHours(hour, minute, 0, 0);
      if (next <= now) next.setDate(next.getDate() + 1);
      return next.toLocaleString();
    }
    case 'weekdays': {
      next.setHours(hour, minute, 0, 0);
      while (next <= now || next.getDay() === 0 || next.getDay() === 6) {
        next.setDate(next.getDate() + 1);
        next.setHours(hour, minute, 0, 0);
      }
      return next.toLocaleString();
    }
    case 'weekly': {
      next.setHours(hour, minute, 0, 0);
      const dayDelta = (form.weekday - next.getDay() + 7) % 7;
      next.setDate(next.getDate() + dayDelta);
      if (next <= now) next.setDate(next.getDate() + 7);
      return next.toLocaleString();
    }
    case 'custom':
    default:
      return estimateNextRun(form.customCron.trim());
  }
}

interface ScheduleTimePickerProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  'data-testid'?: string;
}

/** Two-column 24h time picker (hours 0-23 / minutes 0-59) with a neutral grey selection. */
function ScheduleTimePicker({ id, value, onChange, 'data-testid': testId }: ScheduleTimePickerProps) {
  const { t } = useTranslation('cron');
  const [open, setOpen] = useState(false);
  const hourListRef = useRef<HTMLDivElement>(null);
  const minuteListRef = useRef<HTMLDivElement>(null);

  const [hourRaw, minuteRaw] = (value || '09:00').split(':');
  const selectedHour = Math.min(23, Math.max(0, Math.floor(Number(hourRaw) || 0)));
  const selectedMinute = Math.min(59, Math.max(0, Math.floor(Number(minuteRaw) || 0)));

  useEffect(() => {
    if (!open) return;
    hourListRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'center' });
    minuteListRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'center' });
  }, [open]);

  const cellClass = (active: boolean) =>
    cn(
      'clawx-menu-item relative block w-full px-6 text-center font-mono text-meta transition-colors',
      menuOptionStateClass(active),
      active ? 'font-semibold' : 'text-foreground/70',
    );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
      <button
        id={id}
        type="button"
        data-testid={testId}
        className={cn(cronFieldClass, 'flex w-full items-center justify-between border border-input px-3 tabular-nums transition-colors hover:bg-black/5 dark:hover:bg-white/5')}
      >
        <span>
          {pad2(selectedHour)}:{pad2(selectedMinute)}
        </span>
        <Clock className="h-4 w-4 opacity-50" />
      </button>
      </PopoverTrigger>
      <PopoverContent data-testid={`${id}-menu`} align="start" side="bottom"
        onOpenAutoFocus={event => { event.preventDefault(); (hourListRef.current?.querySelector('[data-selected="true"]') as HTMLElement | null)?.focus({ preventScroll: true }); }}
        className="w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-xl border border-black/10 bg-surface-modal shadow-lg dark:border-white/10">
          <div className="grid grid-cols-2 text-center text-meta font-medium text-muted-foreground">
            <div className="border-r border-black/5 dark:border-white/5 py-1.5">{t('dialog.hourColumn')}</div>
            <div className="py-1.5">{t('dialog.minuteColumn')}</div>
          </div>
          <div className="grid grid-cols-2">
            <div className="min-w-0 border-r border-black/5 dark:border-white/5">
              <div ref={hourListRef} className="clawx-menu-list clawx-scroll-fade max-h-[200px] overflow-y-auto px-1 pb-1">
                {Array.from({ length: 24 }, (_, hour) => (
                  <button
                    key={hour}
                    type="button"
                    data-selected={hour === selectedHour}
                    aria-current={hour === selectedHour ? 'true' : undefined}
                    onClick={() => onChange(`${pad2(hour)}:${pad2(selectedMinute)}`)}
                    className={cellClass(hour === selectedHour)}
                  >
                    {pad2(hour)}
                    <MenuSelectionIndicator selected={hour === selectedHour} className="absolute right-3 top-1/2 -translate-y-1/2" />
                  </button>
                ))}
              </div>
            </div>
            <div ref={minuteListRef} className="clawx-menu-list clawx-scroll-fade max-h-[200px] overflow-y-auto px-1 pb-1">
              {Array.from({ length: 60 }, (_, minute) => (
                <button
                  key={minute}
                  type="button"
                  data-selected={minute === selectedMinute}
                  aria-current={minute === selectedMinute ? 'true' : undefined}
                  onClick={() => onChange(`${pad2(selectedHour)}:${pad2(minute)}`)}
                  className={cellClass(minute === selectedMinute)}
                >
                  {pad2(minute)}
                  <MenuSelectionIndicator selected={minute === selectedMinute} className="absolute right-3 top-1/2 -translate-y-1/2" />
                </button>
              ))}
            </div>
          </div>
      </PopoverContent>
    </Popover>
  );
}

function TaskDialog({ open, job, configuredChannels, returnFocusTo, onClose, onSave }: TaskDialogProps) {
  const { t } = useTranslation(['cron', 'skills']);
  const [saving, setSaving] = useState(false);
  const agents = useAgentsStore((s) => s.agents);

  const [name, setName] = useState(job?.name || '');
  const [message, setMessage] = useState(job?.message || '');
  const [selectedAgentId, setSelectedAgentId] = useState(job?.agentId || useChatStore.getState().currentAgentId);
  const [scheduleForm, setScheduleForm] = useState<ScheduleFormState>(() => parseScheduleToForm(job));
  const [enabled, setEnabled] = useState(job?.enabled ?? true);
  const [deliveryMode, setDeliveryMode] = useState<'none' | 'announce'>(
    job?.delivery?.mode === 'announce' ? 'announce' : 'none',
  );
  const [deliveryChannel, setDeliveryChannel] = useState(job?.delivery?.channel || '');
  const [deliveryTarget, setDeliveryTarget] = useState(job?.delivery?.to || '');
  const [selectedDeliveryAccountId, setSelectedDeliveryAccountId] = useState(job?.delivery?.accountId || '');
  const [channelTargetOptions, setChannelTargetOptions] = useState<ChannelTargetOption[]>([]);
  const [loadingChannelTargets, setLoadingChannelTargets] = useState(false);
  const [channelTargetsError, setChannelTargetsError] = useState(false);
  const [quickSkills, setQuickSkills] = useState<QuickAccessSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const messageRef = useRef<ComposerEditorHandle>(null);
  // Anchors the inline slash menu to the message field, matching the chat composer.
  const messageContainerRef = useRef<HTMLDivElement>(null);
  // Anchors the message tools strip (and its skill picker) to the editor box.
  const nameRef = useRef<HTMLInputElement>(null);
  const [prevOpen, setPrevOpen] = useState(open);

  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setSaving(false);
      setName(job?.name || '');
      setMessage(job?.message || '');
      setSelectedAgentId(job?.agentId || useChatStore.getState().currentAgentId);
      setScheduleForm(parseScheduleToForm(job));
      setEnabled(job?.enabled ?? true);
      setDeliveryMode(job?.delivery?.mode === 'announce' ? 'announce' : 'none');
      setDeliveryChannel(job?.delivery?.channel || '');
      setDeliveryTarget(job?.delivery?.to || '');
      setSelectedDeliveryAccountId(job?.delivery?.accountId || '');
      setChannelTargetOptions([]);
      setLoadingChannelTargets(false);
      setChannelTargetsError(false);
      setQuickSkills([]);
      setSkillsError(null);
      setSkillsLoading(false);
    }
  }

  const selectedAgent = useMemo(
    () => agents.find((agent) => agent.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

  const loadQuickSkills = useCallback(async () => {
    if (!selectedAgent) {
      setQuickSkills([]);
      setSkillsError(null);
      return;
    }
    setSkillsLoading(true);
    setSkillsError(null);
    try {
      const result = await fetchQuickAccessSkills({
        workspace: selectedAgent.workspace,
        agentDir: selectedAgent.agentDir,
      });
      if (!result.success) {
        throw new Error(result.error || 'Failed to load skills');
      }
      setQuickSkills(result.skills || []);
    } catch (error) {
      setQuickSkills([]);
      setSkillsError(String(error));
    } finally {
      setSkillsLoading(false);
    }
  }, [selectedAgent]);

  // Reset the skill list whenever the target agent changes so stale skills
  // from a previous agent are not offered for insertion.
  useEffect(() => {
    setQuickSkills([]);
    setSkillsError(null);
  }, [selectedAgentId]);

  const updateSchedule = useCallback(
    (patch: Partial<ScheduleFormState>) => setScheduleForm((prev) => ({ ...prev, ...patch })),
    [],
  );
  const schedulePreview = computeNextRunPreviewFromForm(scheduleForm);
  const onceWeekdayLabel = (() => {
    if (!scheduleForm.onceDate) return '';
    const date = new Date(`${scheduleForm.onceDate}T00:00`);
    return Number.isNaN(date.getTime()) ? '' : t(`weekdays.${WEEKDAY_KEYS[date.getDay()]}` as const);
  })();
  const selectableChannels = configuredChannels.filter((group) => isSupportedCronDeliveryChannel(group.channelType));
  const availableChannels = selectableChannels.some((group) => group.channelType === deliveryChannel)
    ? selectableChannels
    : deliveryChannel && isSupportedCronDeliveryChannel(deliveryChannel)
      ? [
          ...selectableChannels,
          configuredChannels.find((group) => group.channelType === deliveryChannel) || {
            channelType: deliveryChannel,
            defaultAccountId: 'default',
            accounts: [],
          },
        ]
      : selectableChannels;
  const effectiveDeliveryChannel =
    deliveryChannel || (deliveryMode === 'announce' ? availableChannels[0]?.channelType || '' : '');
  const unsupportedDeliveryChannel =
    !!effectiveDeliveryChannel && !isSupportedCronDeliveryChannel(effectiveDeliveryChannel);
  const selectedChannel = availableChannels.find((group) => group.channelType === effectiveDeliveryChannel);
  const deliveryAccountOptions = (selectedChannel?.accounts ?? []).map((account) => ({
    accountId: account.accountId,
    displayName: getDeliveryAccountDisplayName(account, t),
  }));
  const hasCurrentDeliveryTarget = !!deliveryTarget;
  const currentDeliveryTargetOption = hasCurrentDeliveryTarget
    ? {
        value: deliveryTarget,
        label: `${t('dialog.currentTarget')} (${deliveryTarget})`,
        kind: 'user' as const,
      }
    : null;
  const effectiveDeliveryAccountId =
    selectedDeliveryAccountId || selectedChannel?.defaultAccountId || deliveryAccountOptions[0]?.accountId || '';
  const showsAccountSelector = (selectedChannel?.accounts.length ?? 0) > 0;
  const selectedResolvedAccountId = effectiveDeliveryAccountId || undefined;
  const availableTargetOptions = currentDeliveryTargetOption
    ? [currentDeliveryTargetOption, ...channelTargetOptions.filter((option) => option.value !== deliveryTarget)]
    : channelTargetOptions;

  useEffect(() => {
    if (deliveryMode !== 'announce') {
      setSelectedDeliveryAccountId('');
      return;
    }

    if (!selectedDeliveryAccountId && selectedChannel?.defaultAccountId) {
      setSelectedDeliveryAccountId(selectedChannel.defaultAccountId);
    }
  }, [deliveryMode, selectedChannel?.defaultAccountId, selectedDeliveryAccountId]);

  useEffect(() => {
    if (deliveryMode !== 'announce' || !effectiveDeliveryChannel || unsupportedDeliveryChannel) {
      setChannelTargetOptions([]);
      setLoadingChannelTargets(false);
      setChannelTargetsError(false);
      return;
    }

    if (showsAccountSelector && !selectedResolvedAccountId) {
      setChannelTargetOptions([]);
      setLoadingChannelTargets(false);
      return;
    }

    let cancelled = false;
    setLoadingChannelTargets(true);
    setChannelTargetsError(false);
    void hostApi.channels
      .targets({
        channelType: effectiveDeliveryChannel,
        accountId: selectedResolvedAccountId,
      })
      .then((result) => {
        if (cancelled) return;
        if (!result.success) {
          throw new Error(result.error || 'Failed to load channel targets');
        }
        setChannelTargetOptions(result.targets || []);
      })
      .catch((error) => {
        if (!cancelled) {
          console.warn('Failed to load channel targets:', error);
          setChannelTargetOptions([]);
          setChannelTargetsError(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingChannelTargets(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    deliveryMode,
    effectiveDeliveryChannel,
    selectedResolvedAccountId,
    showsAccountSelector,
    unsupportedDeliveryChannel,
  ]);

  const handleSubmit = async () => {
    if (!name.trim()) {
      toast.error(t('toast.nameRequired'));
      return;
    }
    if (!message.trim()) {
      toast.error(t('toast.messageRequired'));
      return;
    }

    if (scheduleForm.mode === 'once') {
      const onceDateTime = new Date(`${scheduleForm.onceDate}T${scheduleForm.onceTime || '00:00'}`);
      if (!scheduleForm.onceDate || Number.isNaN(onceDateTime.getTime())) {
        toast.error(t('toast.scheduleRequired'));
        return;
      }
      if (onceDateTime.getTime() <= Date.now()) {
        toast.error(t('toast.schedulePast'));
        return;
      }
    } else if (scheduleForm.recurrence === 'custom' && !scheduleForm.customCron.trim()) {
      toast.error(t('toast.scheduleRequired'));
      return;
    }
    const finalSchedule = buildScheduleFromForm(scheduleForm);

    setSaving(true);
    try {
      const finalDelivery =
        deliveryMode === 'announce'
          ? {
              mode: 'announce' as const,
              channel: effectiveDeliveryChannel.trim(),
              ...(selectedResolvedAccountId ? { accountId: effectiveDeliveryAccountId } : {}),
              to: deliveryTarget.trim(),
            }
          : { mode: 'none' as const };

      if (finalDelivery.mode === 'announce') {
        if (!finalDelivery.channel) {
          toast.error(t('toast.channelRequired'));
          return;
        }
        if (!isSupportedCronDeliveryChannel(finalDelivery.channel)) {
          toast.error(t('toast.deliveryChannelUnsupported', { channel: getChannelDisplayName(finalDelivery.channel) }));
          return;
        }
        if (!finalDelivery.to) {
          toast.error(t('toast.deliveryTargetRequired'));
          return;
        }
      }

      await onSave({
        name: name.trim(),
        message: message.trim(),
        schedule: finalSchedule,
        delivery: finalDelivery,
        enabled,
        agentId: selectedAgentId,
      });
      onClose();
      toast.success(job ? t('toast.updated') : t('toast.created'));
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  };

  const showRecurringTime = scheduleForm.recurrence === 'daily' || scheduleForm.recurrence === 'weekdays';

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && !saving && onClose()}>
      <ConfigDialogContent
        data-testid="cron-task-dialog"
        layout="split"
        // overflow-visible: the skill menu portals into the dialog (scroll lock)
        // and opens upward past the dialog's top edge over the backdrop.
        className="h-[min(40rem,calc(100vh-4rem))] max-w-[min(60rem,calc(100vw-4rem))] w-[min(60rem,calc(100vw-4rem))] overflow-visible"
        title={job ? t('dialog.editTitle', { name: job.name }) : t('dialog.createTitle')}
        closeLabel={t('common:actions.close')}
        closeDisabled={saving}
        onClose={onClose}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          nameRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (returnFocusTo?.isConnected) {
            event.preventDefault();
            returnFocusTo.focus();
          }
        }}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
              {t('common:actions.cancel')}
            </Button>
            <Button
              size="sm"
              onClick={handleSubmit}
              disabled={saving || !name.trim() || !message.trim()}
              title={!name.trim() || !message.trim() ? t('dialog.submitHint') : undefined}
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {saving ? t('common:status.saving', 'Saving...') : job ? t('dialog.saveChanges') : t('dialog.createTitle')}
            </Button>
          </>
        }
      >
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-x-4 gap-y-5 overflow-hidden px-5 py-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] md:gap-x-0 md:pr-0">
          {/* Left: task identity and the instruction editor */}
          <div className="flex min-w-0 flex-col gap-4 md:pr-5">
            {/* Name */}
            <div className="space-y-2.5">
              <Label htmlFor="name" className="text-sm font-medium">
                {t('dialog.taskName')}
              </Label>
              <Input
                id="name"
                ref={nameRef}
                placeholder={t('dialog.taskNamePlaceholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={cronFieldClass}
              />
            </div>
            {/* Message */}
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <Label htmlFor="message" className="text-sm font-medium">
                {t('dialog.message')}
              </Label>
              <div
                ref={messageContainerRef}
                className="relative flex min-h-0 flex-1 cursor-text flex-col overflow-hidden rounded-lg border border-input bg-surface-modal px-3 pt-2 transition-all focus-within:ring-1 focus-within:ring-foreground/10 focus-within:border-foreground/30 [&>div:first-child]:flex [&>div:first-child]:min-h-0 [&>div:first-child]:flex-1 [&>div:first-child]:flex-col [&>div:first-child>div]:min-h-0 [&>div:first-child>div]:flex-1"
                // The Lexical editable is a small element inside this tall box:
                // route clicks on the padding/empty area into the editor.
                onClick={(event) => {
                  const target = event.target as HTMLElement;
                  // Buttons and open pickers manage their own focus; only bare
                  // clicks on the editor's empty area focus the message editor.
                  if (target.closest('#message') || target.closest('button') || target.closest('[data-radix-popper-content-wrapper]')) return;
                  event.preventDefault();
                  messageRef.current?.focus();
                }}
              >
                <ComposerEditor
                  ref={messageRef} id="message" value={message} onChange={setMessage}
                  skills={quickSkills} skillsLoading={skillsLoading} skillsError={skillsError}
                  onRequestSkills={loadQuickSkills} disabled={saving}
                  skillMenuAnchorRef={messageContainerRef}
                  placeholder={t('dialog.messagePlaceholder')} tokenTestId="cron-skill-token"
                  testId="cron-message-input" className="min-h-0 flex-1 overflow-y-auto text-sm leading-5"
                />

                {/* Action strip: pinned to the bottom, a dedicated gray row for message tools.
                    Inserting a skill types a leading slash, which opens the same inline
                    skill menu as typing one. */}
                <div className="-mx-3 mt-auto flex shrink-0 items-center gap-1 rounded-b-lg border-t border-border/60 bg-surface-input/70 px-2 py-1">
                  <button
                    type="button"
                    data-testid="cron-skill-button"
                    title={t('dialog.pickSkill')}
                    disabled={saving}
                    className="inline-flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={(event) => {
                      event.stopPropagation();
                      messageRef.current?.focus();
                      messageRef.current?.openSkillMenu();
                    }}
                  >
                    <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>{t('dialog.skillButton')}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right: assistant, schedule and delivery configuration on a recessed
              tray that runs edge to edge between the header and footer lines, so
              the two halves read as "write" and "configure". The boundary gets
              the same margin on both sides (20px of writing side, 20px of tray
              padding). The surface sits on the wrapper; the scroll viewport
              inside carries the fade mask, which would otherwise fade the
              tray's own background. Stacked layouts keep it as a rounded card. */}
          <div className="flex min-h-0 min-w-0 flex-col rounded-xl bg-surface-input md:-my-3 md:rounded-none">
            <div data-testid="cron-configuration-panel" className="clawx-scroll-fade flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-5">
            {/* Enabled first: the one decision that is not about what or when */}
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="cron-enable-task" className="text-sm font-medium">
                {t(job ? 'dialog.enableTask' : 'dialog.enableImmediately')}
              </Label>
              <Switch id="cron-enable-task" checked={enabled} onCheckedChange={setEnabled} />
            </div>
            {/* Agent */}
            <div className="space-y-2.5">
              <Label htmlFor="agent" className="text-sm font-medium">
                {t('dialog.agent')}
              </Label>
              <SelectField
                id="agent"
                value={selectedAgentId}
                onValueChange={(value) => {
                  setSelectedAgentId(value);
                }}
              >
                {agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectField>
            </div>
            {/* Schedule */}
            <div className="space-y-2.5 ">
              <Label className="text-sm font-medium">{t('dialog.schedule')}</Label>

              {/* Mode tabs */}
              <div className={cronSegmentTrackClass}>
                {(['recurring', 'once'] as ScheduleMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`cron-schedule-tab-${mode}`}
                    aria-pressed={scheduleForm.mode === mode}
                    onClick={() => updateSchedule({ mode })}
                    className={cronSegmentClass}
                  >
                    {t(`dialog.scheduleMode.${mode}` as const)}
                  </button>
                ))}
              </div>

              {scheduleForm.mode === 'recurring' ? (
                <div className={'grid gap-2.5'}>
                  <div className="space-y-1.5">
                    <Label htmlFor="cron-recurrence" className="text-meta font-medium text-foreground/70">
                      {t('dialog.frequency')}
                    </Label>
                    <SelectField
                      id="cron-recurrence"
                      data-testid="cron-recurrence-select"
                      value={scheduleForm.recurrence}
                      onValueChange={(value) => updateSchedule({ recurrence: value as RecurrenceKind })}
                    >
                      {RECURRENCE_KINDS.map((kind) => (
                        <SelectItem key={kind} value={kind}>
                          {t(`dialog.recurrence.${kind}` as const)}
                        </SelectItem>
                      ))}
                    </SelectField>
                  </div>

                  {scheduleForm.recurrence === 'hourly' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="cron-hourly-minute" className="text-meta text-foreground/70 font-medium">
                        {t('dialog.minuteLabel')}
                      </Label>
                      <Input
                        id="cron-hourly-minute"
                        type="number"
                        min={0}
                        max={59}
                        value={scheduleForm.hourlyMinute}
                        onChange={(e) =>
                          updateSchedule({
                            hourlyMinute: Math.min(59, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                          })
                        }
                        className={cronFieldClass}
                      />
                    </div>
                  )}

                  {showRecurringTime && (
                    <div className="space-y-1.5">
                      <Label htmlFor="cron-time" className="text-meta text-foreground/70 font-medium">
                        {t('dialog.timeLabel')}
                      </Label>
                      <ScheduleTimePicker
                        id="cron-time"
                        value={scheduleForm.timeOfDay}
                        onChange={(next) => updateSchedule({ timeOfDay: next })}
                      />
                    </div>
                  )}

                  {scheduleForm.recurrence === 'weekly' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="cron-weekday" className="text-meta text-foreground/70 font-medium">
                          {t('dialog.weekdayLabel')}
                        </Label>
                        <SelectField
                          id="cron-weekday"
                          data-testid="cron-weekday-select"
                          value={String(scheduleForm.weekday)}
                          onValueChange={(value) => updateSchedule({ weekday: Number(value) })}
                        >
                          {WEEKDAY_KEYS.map((key, index) => (
                            <SelectItem key={key} value={String(index)}>
                              {t(`weekdays.${key}` as const)}
                            </SelectItem>
                          ))}
                        </SelectField>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="cron-weekly-time" className="text-meta text-foreground/70 font-medium">
                          {t('dialog.timeLabel')}
                        </Label>
                        <ScheduleTimePicker
                          id="cron-weekly-time"
                          value={scheduleForm.timeOfDay}
                          onChange={(next) => updateSchedule({ timeOfDay: next })}
                        />
                      </div>
                    </div>
                  )}

                  {scheduleForm.recurrence === 'custom' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="cron-custom-expression" className="text-meta text-foreground/70 font-medium">{t('dialog.cronExpressionLabel')}</Label>
                      <Input
                        id="cron-custom-expression"
                        data-testid="cron-custom-input"
                        placeholder={t('dialog.cronPlaceholder')}
                        value={scheduleForm.customCron}
                        onChange={(e) => updateSchedule({ customCron: e.target.value })}
                        className={cronFieldClass}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="cron-once-time" className="text-meta text-foreground/70 font-medium">
                      {t('dialog.timeLabel')}
                    </Label>
                    <ScheduleTimePicker
                      id="cron-once-time"
                      value={scheduleForm.onceTime}
                      onChange={(next) => updateSchedule({ onceTime: next })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cron-once-date" className="text-meta text-foreground/70 font-medium">
                      {t('dialog.dateLabel')}
                      {onceWeekdayLabel ? ` · ${onceWeekdayLabel}` : ''}
                    </Label>
                    <Input
                      id="cron-once-date"
                      type="date"
                      min={toDateInputValue(new Date())}
                      value={scheduleForm.onceDate}
                      onChange={(e) => updateSchedule({ onceDate: e.target.value })}
                      className={cronFieldClass}
                    />
                  </div>
                </div>
              )}

              <p className="mt-2 text-xs text-muted-foreground/80 font-medium">
                {schedulePreview ? `${t('card.next')}: ${schedulePreview}` : t('dialog.cronPlaceholder')}
              </p>
            </div>
            {/* Delivery */}
            <div className="space-y-3 ">
              <p className="text-sm font-medium">{t('dialog.deliveryTitle')}</p>
              <div className={cronSegmentTrackClass}>
                {(['none', 'announce'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={deliveryMode === mode}
                    onClick={() => setDeliveryMode(mode)}
                    className={cronSegmentClass}
                  >
                    {t(mode === 'none' ? 'dialog.deliveryModeNone' : 'dialog.deliveryModeAnnounce')}
                  </button>
                ))}
              </div>

              {deliveryMode === 'announce' && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label htmlFor="delivery-channel" className="text-sm font-medium">
                      {t('dialog.deliveryChannel')}
                    </Label>
                    <SelectField
                      id="delivery-channel"
                      value={effectiveDeliveryChannel}
                      placeholder={t('dialog.selectChannel')}
                      onValueChange={(value) => {
                        setDeliveryChannel(value);
                        setSelectedDeliveryAccountId('');
                        setDeliveryTarget('');
                      }}
                    >
                      {availableChannels.map((group) => (
                        <SelectItem key={group.channelType} value={group.channelType}>
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <ChannelLogo type={group.channelType} className="h-4 w-4" />
                            <span className="truncate">{!isSupportedCronDeliveryChannel(group.channelType)
                              ? `${getChannelDisplayName(group.channelType)} (${t('dialog.channelUnsupportedTag')})`
                              : getChannelDisplayName(group.channelType)}</span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectField>
                    {availableChannels.length === 0 && (
                      <p className="text-xs text-muted-foreground">{t('dialog.noChannels')}</p>
                    )}
                    {unsupportedDeliveryChannel && (
                      <p className="text-xs text-destructive">
                        {t('dialog.deliveryChannelUnsupported', {
                          channel: getChannelDisplayName(effectiveDeliveryChannel),
                        })}
                      </p>
                    )}
                  </div>

                  {showsAccountSelector && (
                    <div className="space-y-2">
                      <Label htmlFor="delivery-account" className="text-sm font-medium">
                        {t('dialog.deliveryAccount')}
                      </Label>
                      <SelectField
                        id="delivery-account"
                        value={effectiveDeliveryAccountId}
                        placeholder={t('dialog.selectDeliveryAccount')}
                        onValueChange={(value) => {
                          setSelectedDeliveryAccountId(value);
                          setDeliveryTarget('');
                        }}
                        disabled={deliveryAccountOptions.length === 0}
                      >
                        {deliveryAccountOptions.map((option) => (
                          <SelectItem key={option.accountId} value={option.accountId}>
                            {option.displayName}
                          </SelectItem>
                        ))}
                      </SelectField>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="delivery-target-select" className="text-sm font-medium">
                      {t('dialog.deliveryTarget')}
                    </Label>
                    <SelectField
                      id="delivery-target-select"
                      value={deliveryTarget}
                      placeholder={loadingChannelTargets ? t('dialog.loadingTargets') : t('dialog.selectDeliveryTarget')}
                      onValueChange={(value) => setDeliveryTarget(value)}
                      disabled={loadingChannelTargets || availableTargetOptions.length === 0}
                    >
                      {availableTargetOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectField>
                    {!loadingChannelTargets && channelTargetsError && (
                      <p className="text-xs text-destructive">{t('toast.failedLoadDeliveryTargets')}</p>
                    )}
                    {!loadingChannelTargets && !channelTargetsError && availableTargetOptions.length === 0 && effectiveDeliveryChannel && !unsupportedDeliveryChannel && (
                      <p className="text-xs text-muted-foreground">
                        {effectiveDeliveryChannel === 'wechat' ? t('dialog.noDeliveryTargetsWechat') : t('dialog.noDeliveryTargets')}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
            </div>
          </div>
        </div>
      </ConfigDialogContent>
    </Dialog>
  );
}

// Job Card Component
interface CronJobCardProps {
  job: CronJob;
  deliveryAccountName?: string;
  triggering: boolean;
  onToggle: (enabled: boolean) => void;
  onEdit: (opener: HTMLButtonElement) => void;
  onDelete: (opener: HTMLButtonElement) => void;
  onTriggerRequest: (opener?: HTMLButtonElement) => void;
}

function CronJobCard({ job, deliveryAccountName, triggering, onToggle, onEdit, onDelete, onTriggerRequest }: CronJobCardProps) {
  const { t } = useTranslation('cron');
  const editRef = useRef<HTMLButtonElement>(null);
  const agents = useAgentsStore((s) => s.agents);
  const agentName = agents.find((a) => a.id === job.agentId)?.name ?? job.agentId;

  const handleTrigger = (e: React.MouseEvent) => {
    // Running a task has real effects (a new session, possibly outbound
    // messages), so the page asks for confirmation before triggering.
    e.stopPropagation();
    onTriggerRequest(e.currentTarget as HTMLButtonElement);
  };

  const handleDelete = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onDelete(e.currentTarget);
  };
  const edit = () => {
    if (editRef.current) onEdit(editRef.current);
  };

  const deliveryChannel = typeof job.delivery?.channel === 'string' ? job.delivery.channel : '';
  const deliveryLabel = deliveryChannel ? getChannelDisplayName(deliveryChannel) : '';
  const deliveryIcon = deliveryChannel && isKnownChannelType(deliveryChannel) ? CHANNEL_ICONS[deliveryChannel] : null;

  return (
    <div
      data-testid={`cron-job-card-${job.id}`}
      className="flex cursor-pointer flex-col rounded-xl border border-border bg-surface-modal p-4 transition-colors hover:border-foreground/20"
      onClick={edit}
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Clock className="h-4 w-4" />
          </div>
          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1 min-w-0">
              <h3
                data-testid={`cron-job-card-title-${job.id}`}
                className="text-base font-semibold text-foreground truncate min-w-0"
              >
                <button ref={editRef} type="button" className="block w-full truncate text-left underline-offset-4 hover:underline focus-visible:underline"
                  title={job.name} aria-label={t('card.editTask', { name: job.name })} onClick={(event) => {
                    event.stopPropagation();
                    edit();
                  }}>
                  {job.name}
                </button>
              </h3>
            </div>
            <p className="text-meta text-muted-foreground flex items-center gap-1.5 min-w-0">
              <Timer className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{parseCronSchedule(job.schedule, t)}</span>
            </p>
          </div>
        </div>

        <div
          data-testid={`cron-job-card-switch-${job.id}`}
          className="flex items-center gap-2 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <Switch aria-label={job.name} checked={job.enabled} onCheckedChange={onToggle} />
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col pl-12">
        <div className="mb-2 flex min-w-0 items-start gap-2">
          <MessageSquare className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
          <p className="text-sm text-muted-foreground line-clamp-2 leading-[1.5] min-w-0 flex-1 break-all" title={job.message}>
            {job.message}
          </p>
        </div>

        {/* Metadata */}
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
          {job.delivery?.mode === 'announce' && deliveryChannel && (
            <span className="flex items-center gap-1.5">
              {deliveryIcon}
              <span>{deliveryLabel}</span>
              {deliveryAccountName ? (
                <span className="max-w-[220px] truncate">{deliveryAccountName}</span>
              ) : (
                job.delivery.to && <span className="max-w-[220px] truncate">{job.delivery.to}</span>
              )}
            </span>
          )}

          {job.lastRun && (
            <span className="flex items-center gap-1.5">
              <History className="h-3.5 w-3.5" />
              {t('card.last')}: {new Date(job.lastRun.time).toLocaleString()}
              {job.lastRun.success ? (
                <span role="img" aria-label={t('card.lastRunSuccess')} title={t('card.lastRunSuccess')}>
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
                </span>
              ) : (
                <span role="img" aria-label={t('card.lastRunFailure')} title={t('card.lastRunFailure')}>
                  <XCircle className="h-3.5 w-3.5 text-red-500" />
                </span>
              )}
            </span>
          )}

          {job.nextRun && job.enabled && (
            <span className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" />
              {t('card.next')}: {new Date(job.nextRun).toLocaleString()}
            </span>
          )}

          <span className="flex items-center gap-1.5">
            <Bot className="h-3.5 w-3.5" />
            {t('card.agentName', { name: agentName })}
          </span>
        </div>

        {/* Last Run Error */}
        {job.lastRun && !job.lastRun.success && job.lastRun.error && (
          <div className="flex items-start gap-2 p-2.5 mb-3 rounded-xl bg-destructive/10 border border-destructive/20 text-meta text-destructive">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <span className="line-clamp-2">{job.lastRun.error}</span>
          </div>
        )}

        {/* Actions */}
        <div className="mt-auto flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleTrigger}
            disabled={triggering}
            className="h-8 px-2 text-muted-foreground"
          >
            {triggering ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
            ) : (
              <Play className="h-3.5 w-3.5 mr-1.5" />
            )}
            {t('card.runNow')}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={edit}
            aria-label={t('card.editTask', { name: job.name })}
            title={t('card.editTask', { name: job.name })}
            className="h-8 w-8 text-muted-foreground"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleDelete}
            aria-label={t('common:actions.delete')}
            title={t('common:actions.delete')}
            className="h-8 w-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

export function Cron() {
  const { t } = useTranslation('cron');
  const { jobs, loading, error, fetchJobs, createJob, updateJob, toggleJob, deleteJob, triggerJob } = useCronStore();
  const gatewayStatus = useGatewayStore((state) => state.status);
  const [showDialog, setShowDialog] = useState(false);
  const dialogOpenerRef = useRef<HTMLElement | null>(null);
  const [editingJob, setEditingJob] = useState<CronJob | undefined>();
  const [jobToDelete, setJobToDelete] = useState<{ id: string } | null>(null);
  const deleteOpenerRef = useRef<HTMLButtonElement | null>(null);
  const [configuredChannels, setConfiguredChannels] = useState<DeliveryChannelGroup[]>([]);
  const [taskFilter, setTaskFilter] = useState<'all' | 'active' | 'paused' | 'failed'>('all');
  const [jobToRun, setJobToRun] = useState<CronJob | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const runOpenerRef = useRef<HTMLButtonElement | null>(null);
  const isGatewayRunning = gatewayStatus.state === 'running';
  const showGatewayUnavailableWarning = isGatewayStopped(gatewayStatus);

  const fetchConfiguredChannels = useCallback(async () => {
    try {
      const response = await hostApi.channels.accounts();
      if (!response.success) {
        throw new Error(response.error || 'Failed to load delivery channels');
      }
      setConfiguredChannels(response.channels || []);
    } catch (fetchError) {
      console.warn('Failed to load delivery channels:', fetchError);
      setConfiguredChannels([]);
    }
  }, []);

  // Fetch jobs on mount
  useEffect(() => {
    if (isGatewayRunning) {
      fetchJobs();
    }
  }, [fetchJobs, isGatewayRunning]);

  useEffect(() => {
    void fetchConfiguredChannels();
  }, [fetchConfiguredChannels]);

  // Statistics
  const safeJobs = useMemo(() => (Array.isArray(jobs) ? jobs : []), [jobs]);
  const activeJobs = useMemo(() => safeJobs.filter((j) => j.enabled), [safeJobs]);
  const pausedJobs = useMemo(() => safeJobs.filter((j) => !j.enabled), [safeJobs]);
  const failedJobs = useMemo(() => safeJobs.filter((j) => j.lastRun && !j.lastRun.success), [safeJobs]);
  const visibleJobs = useMemo(() => {
    const scoped = taskFilter === 'active'
      ? activeJobs
      : taskFilter === 'paused'
        ? pausedJobs
        : taskFilter === 'failed'
          ? failedJobs
          : safeJobs;
    // Enabled tasks first (soonest next run on top), paused ones after, name as tiebreak.
    return [...scoped].sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      const aNext = a.enabled && a.nextRun ? new Date(a.nextRun).getTime() : Number.POSITIVE_INFINITY;
      const bNext = b.enabled && b.nextRun ? new Date(b.nextRun).getTime() : Number.POSITIVE_INFINITY;
      if (aNext !== bNext) return aNext - bNext;
      return a.name.localeCompare(b.name);
    });
  }, [safeJobs, activeJobs, pausedJobs, failedJobs, taskFilter]);

  const handleSave = useCallback(
    async (input: CronJobCreateInput) => {
      if (editingJob) {
        await updateJob(editingJob.id, input);
      } else {
        await createJob(input);
      }
    },
    [editingJob, createJob, updateJob],
  );

  const handleToggle = useCallback(
    async (id: string, enabled: boolean) => {
      try {
        await toggleJob(id, enabled);
        toast.success(enabled ? t('toast.enabled') : t('toast.paused'));
      } catch {
        toast.error(t('toast.failedUpdate'));
      }
    },
    [toggleJob, t],
  );

  if (loading) {
    return (
      <div
        data-testid="cron-page"
        className="flex flex-col -m-6 dark:bg-background h-[calc(100%+3rem)] items-center justify-center"
      >
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return (
    <div
      data-testid="cron-page"
      className="flex flex-col -m-6 dark:bg-background h-[calc(100%+3rem)] overflow-hidden"
    >
      <div className="w-full max-w-6xl mx-auto flex flex-col h-full p-6 md:p-8">
        <ManagementPageHeader
          title={t('title')}
          description={t('subtitle')}
          illustration={cronHeaderIllustration}
          actions={(
            <>
              <Button
                variant="outline"
                onClick={() => {
                  void fetchJobs();
                  void fetchConfiguredChannels();
                }}
                disabled={!isGatewayRunning}
                className="h-9 text-sm font-medium rounded-md px-3 border-black/10 dark:border-white/10 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 shadow-none text-foreground/80 hover:text-foreground transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5 mr-2" />
                {t('refresh')}
              </Button>
              <Button
                data-testid="cron-new-task-button"
                onClick={(event) => {
                  dialogOpenerRef.current = event.currentTarget;
                  setEditingJob(undefined);
                  setShowDialog(true);
                }}
                disabled={!isGatewayRunning}
                className="h-9 text-sm font-medium rounded-md px-3 shadow-none"
              >
                <Plus className="h-3.5 w-3.5 mr-2" />
                {t('newTask')}
              </Button>
            </>
          )}
        >
          {/* Status filter doubles as the list summary: the same ghost-button
              group as the skills list, with the counts riding in the labels. */}
          {safeJobs.length > 0 && (
            <div data-testid="cron-task-summary" className="flex flex-wrap items-center gap-1">
              {([
                { key: 'all', label: t('stats.total', { count: safeJobs.length }) },
                { key: 'active', label: t('stats.active', { count: activeJobs.length }) },
                { key: 'paused', label: t('stats.paused', { count: pausedJobs.length }) },
                { key: 'failed', label: t('stats.failed', { count: failedJobs.length }) },
              ] as const).map(({ key, label }) => (
                <Button
                  key={key}
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid={`cron-filter-${key}`}
                  aria-pressed={taskFilter === key}
                  onClick={() => setTaskFilter(key)}
                  className={cn(
                    'h-8 rounded-lg px-3 text-sm font-medium shadow-none',
                    taskFilter === key
                      ? 'bg-black/5 dark:bg-white/10 text-foreground'
                      : 'text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/5',
                  )}
                >
                  {label}
                </Button>
              ))}
            </div>
          )}
        </ManagementPageHeader>

        {/* Content Area */}
        <div className="clawx-scroll-fade -mr-2 min-h-0 flex-1 overflow-y-auto pr-2">
          {/* Gateway Warning */}
          {showGatewayUnavailableWarning && (
            <div className="mb-8 p-4 rounded-xl border border-yellow-500/50 bg-yellow-500/10 flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-yellow-600 dark:text-yellow-400" />
              <span className="text-yellow-700 dark:text-yellow-400 text-sm font-medium">{t('gatewayWarning')}</span>
            </div>
          )}

          {/* Error Display */}
          {error && (
            <div className="mb-8 p-4 rounded-xl border border-destructive/50 bg-destructive/10 flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-destructive" />
              <span className="text-destructive text-sm font-medium">{error}</span>
            </div>
          )}


          {/* Jobs List */}
          {safeJobs.length === 0 ? (
            <ListEmptyState
              icon={Clock}
              className="h-full"
              testId="cron-empty-state"
              description={t('empty.description')}
              action={
                <Button
                  onClick={(event) => {
                    dialogOpenerRef.current = event.currentTarget;
                    setEditingJob(undefined);
                    setShowDialog(true);
                  }}
                  disabled={!isGatewayRunning}
                  size="sm"
                >
                  <Plus className="h-4 w-4 mr-2" />
                  {t('empty.create')}
                </Button>
              }
            >
              {t('empty.title')}
            </ListEmptyState>
          ) : visibleJobs.length === 0 ? (
            <ListEmptyState icon={Clock} className="h-full" testId="cron-filtered-empty">
              {t('filteredEmpty')}
            </ListEmptyState>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {visibleJobs.map((job) => {
                const channelGroup = configuredChannels.find((group) => group.channelType === job.delivery?.channel);
                const account = channelGroup?.accounts.find((item) => item.accountId === job.delivery?.accountId);
                const deliveryAccountName = account ? getDeliveryAccountDisplayName(account, t) : undefined;
                return (
                  <CronJobCard
                    key={job.id}
                    job={job}
                    deliveryAccountName={deliveryAccountName}
                    triggering={runningJobId === job.id}
                    onToggle={(enabled) => handleToggle(job.id, enabled)}
                    onEdit={(opener) => {
                      dialogOpenerRef.current = opener;
                      setEditingJob(job);
                      setShowDialog(true);
                    }}
                    onDelete={(opener) => {
                      deleteOpenerRef.current = opener;
                      setJobToDelete({ id: job.id });
                    }}
                    onTriggerRequest={(opener) => {
                      runOpenerRef.current = opener ?? null;
                      setJobToRun(job);
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Create/Edit Dialog */}
      <TaskDialog
        open={showDialog}
        job={editingJob}
        configuredChannels={configuredChannels}
        returnFocusTo={dialogOpenerRef.current}
        onClose={() => {
          setShowDialog(false);
        }}
        onSave={handleSave}
      />

      <ConfirmDialog
        open={!!jobToDelete}
        title={t('common:actions.confirm', 'Confirm')}
        message={t('card.deleteConfirm')}
        confirmLabel={t('common:actions.delete', 'Delete')}
        cancelLabel={t('common:actions.cancel', 'Cancel')}
        variant="destructive"
        returnFocusTo={deleteOpenerRef.current}
        onConfirm={async () => {
          if (jobToDelete) {
            await deleteJob(jobToDelete.id);
            setJobToDelete(null);
            toast.success(t('toast.deleted'));
          }
        }}
        onCancel={() => setJobToDelete(null)}
      />

      {/* Run Now has real effects (a new session, possibly outbound messages):
          ask once, then run and surface the outcome from here. */}
      <ConfirmDialog
        open={!!jobToRun}
        title={t('card.runNowConfirmTitle')}
        message={t('card.runNowConfirmMessage')}
        confirmLabel={t('card.runNow')}
        cancelLabel={t('common:actions.cancel')}
        returnFocusTo={runOpenerRef.current}
        onConfirm={async () => {
          if (!jobToRun) return;
          const id = jobToRun.id;
          setRunningJobId(id);
          setJobToRun(null);
          try {
            await triggerJob(id);
            toast.success(t('toast.triggered'));
          } catch (error) {
            toast.error(t('toast.failedTrigger', { error: error instanceof Error ? error.message : String(error) }));
          } finally {
            setRunningJobId(null);
          }
        }}
        onCancel={() => setJobToRun(null)}
      />
    </div>
  );
}

export default Cron;
