import type { TFunction } from 'i18next';
import type { CronJob, CronSchedule } from '@/types/cron';

// Parse cron schedule to human-readable format
// Handles both plain cron strings and Gateway CronSchedule objects:
//   { kind: "cron", expr: "...", tz?: "..." }
//   { kind: "every", everyMs: number }
//   { kind: "at", at: "..." }
export function parseCronSchedule(schedule: unknown, t: TFunction<'cron'>): string {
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
        return t('schedule.onceAt', { time: formatRunTime(new Date(s.at), t) });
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
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return cron;

  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
  if (month !== '*') return cron;

  const isNum = (value: string) => /^\d+$/.test(value);
  if (minute === '*' && hour === '*' && dayOfMonth === '*' && dayOfWeek === '*') return t('presets.everyMinute');
  if (/^\*\/\d+$/.test(minute) && hour === '*' && dayOfMonth === '*' && dayOfWeek === '*') return t('schedule.everyMinutes', { count: Number(minute.slice(2)) });
  if (hour === '*' && dayOfMonth === '*' && dayOfWeek === '*' && isNum(minute)) {
    return minute === '0' ? t('presets.everyHour') : t('schedule.hourlyAt', { minute: minute.padStart(2, '0') });
  }
  if (!isNum(hour) || !isNum(minute)) return cron;
  if (dayOfMonth === '*' && dayOfWeek === '1-5') {
    return t('schedule.weekdaysAt', { time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}` });
  }
  if (dayOfWeek !== '*' && dayOfMonth === '*') {
    const dayLabel =
      isNum(dayOfWeek) && Number(dayOfWeek) <= 6
        ? t(`weekdays.${WEEKDAY_KEYS[Number(dayOfWeek)]}` as const)
        : dayOfWeek;
    return t('schedule.weeklyAt', { day: dayLabel, time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}` });
  }
  if (dayOfMonth !== '*' && dayOfWeek !== '*') return cron;
  if (dayOfMonth !== '*') {
    return t('schedule.monthlyAtDay', { day: dayOfMonth, time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}` });
  }
  return t('schedule.dailyAt', { time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}` });
}

export type ScheduleMode = 'recurring' | 'once';
export type RecurrenceKind = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'custom';

export const RECURRENCE_KINDS: RecurrenceKind[] = ['hourly', 'daily', 'weekdays', 'weekly', 'custom'];
// cron day-of-week is 0-6 with 0 = Sunday
export const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export interface ScheduleFormState {
  mode: ScheduleMode;
  recurrence: RecurrenceKind;
  timeOfDay: string; // HH:MM for daily/weekdays/weekly
  weekday: number; // 0-6 for weekly
  hourlyMinute: number; // 0-59 for hourly
  customCron: string;
  onceDate: string; // YYYY-MM-DD
  onceTime: string; // HH:MM
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function toDateInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function toTimeInputValue(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function defaultScheduleForm(): ScheduleFormState {
  return {
    mode: 'recurring',
    recurrence: 'daily',
    timeOfDay: '09:00',
    weekday: 1,
    hourlyMinute: 0,
    customCron: '',
    onceDate: '',
    onceTime: '',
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
  if (Number(minute) > 59 || Number(hour) > 23) {
    return { ...base, mode: 'recurring', recurrence: 'custom', customCron: trimmed };
  }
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

export function parseScheduleToForm(job?: CronJob): ScheduleFormState {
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

export function buildScheduleFromForm(form: ScheduleFormState): string | CronSchedule {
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

export function computeNextRunPreviewFromForm(form: ScheduleFormState, now = new Date()): Date | null {
  if (form.mode === 'once') {
    const dateTime = new Date(`${form.onceDate}T${form.onceTime || '00:00'}`);
    return Number.isNaN(dateTime.getTime()) ? null : dateTime;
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
      return next;
    }
    case 'daily': {
      next.setHours(hour, minute, 0, 0);
      if (next <= now) next.setDate(next.getDate() + 1);
      return next;
    }
    case 'weekdays': {
      next.setHours(hour, minute, 0, 0);
      while (next <= now || next.getDay() === 0 || next.getDay() === 6) {
        next.setDate(next.getDate() + 1);
        next.setHours(hour, minute, 0, 0);
      }
      return next;
    }
    case 'weekly': {
      next.setHours(hour, minute, 0, 0);
      const dayDelta = (form.weekday - next.getDay() + 7) % 7;
      next.setDate(next.getDate() + dayDelta);
      if (next <= now) next.setDate(next.getDate() + 7);
      return next;
    }
    case 'custom': {
      const expr = form.customCron.trim();
      const parsed = parseCronExprToForm(expr, defaultScheduleForm());
      if (parsed.recurrence !== 'custom') return computeNextRunPreviewFromForm(parsed, now);
      // Only estimate patterns we understand. Gateway owns actual run times.
      const interval = /^(?:\*|\*\/(\d+)) \* \* \* \*$/.exec(expr);
      if (interval) {
        const step = Number(interval[1] ?? 1);
        if (step < 1 || step > 59) return null;
        const minute = next.getMinutes();
        next.setMinutes(Math.min(60, minute + step - minute % step));
        return next;
      }
      if (expr === '0 9 1 * *') {
        next.setDate(1);
        next.setHours(9, 0, 0, 0);
        if (next <= now) next.setMonth(next.getMonth() + 1);
        return next;
      }
      return null;
    }
  }
}

// Seed a new one-time draft once. Switching tabs must preserve user edits.
export function switchScheduleMode(form: ScheduleFormState, mode: ScheduleMode, now = new Date()): ScheduleFormState {
  if (mode !== 'once' || form.onceTime) return { ...form, mode };
  const next = computeNextRunPreviewFromForm(form, now)
    ?? computeNextRunPreviewFromForm(defaultScheduleForm(), now)!;
  return { ...form, mode, onceDate: toDateInputValue(next), onceTime: toTimeInputValue(next) };
}

export function formatRunTime(date: Date, t: TFunction<'cron'>, now = new Date()): string {
  if (!Number.isFinite(date.getTime())) return '—';
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const delta = (day(date) - day(now)) / 86_400_000;
  const label = delta === 0 ? t('date.today') : delta === 1 ? t('date.tomorrow') : delta === -1 ? t('date.yesterday')
    : date.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric',
      year: now.getFullYear() === date.getFullYear() ? undefined : 'numeric' });
  return `${label} ${toTimeInputValue(date)}`;
}
