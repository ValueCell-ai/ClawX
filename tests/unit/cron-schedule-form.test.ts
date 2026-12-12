import { describe, expect, it } from 'vitest';
import { computeNextRunPreviewFromForm, parseScheduleToForm, switchScheduleMode } from '../../src/pages/Cron/schedule';

describe('scheduled task time previews', () => {
  const daily = parseScheduleToForm();
  const evening = new Date(2026, 11, 12, 22, 30, 10);

  it('seeds a single run from the next valid local time, including after midnight', () => {
    expect(switchScheduleMode(daily, 'once', evening)).toMatchObject({ onceDate: '2026-12-13', onceTime: '09:00' });
    expect(switchScheduleMode(daily, 'once', new Date(2026, 11, 12, 8))).toMatchObject({ onceDate: '2026-12-12', onceTime: '09:00' });
    expect(switchScheduleMode({ ...daily, recurrence: 'weekdays' }, 'once', evening))
      .toMatchObject({ onceDate: '2026-12-14', onceTime: '09:00' });
  });

  it('preserves the single-run draft across tab switches', () => {
    const draft = { ...switchScheduleMode(daily, 'once', evening), onceDate: '2027-01-01', onceTime: '11:45' };
    expect(switchScheduleMode(switchScheduleMode(draft, 'recurring'), 'once', evening)).toEqual(draft);
  });

  it('advances past a matching five-minute boundary and avoids guessing unknown schedules', () => {
    const custom = { ...daily, recurrence: 'custom' as const, customCron: '*/5 * * * *' };
    expect(computeNextRunPreviewFromForm(custom, evening)).toEqual(new Date(2026, 11, 12, 22, 35));
    expect(computeNextRunPreviewFromForm({ ...custom, customCron: '0 9 1 1 *' }, evening)).toBeNull();
  });
});
