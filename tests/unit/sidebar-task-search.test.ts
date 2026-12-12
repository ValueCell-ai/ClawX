import { describe, expect, it } from 'vitest';
import { matchesTaskSearch } from '@/components/layout/task-search';

const session = { key: 'agent:research:session-1', derivedTitle: 'Résumé for October' };
const match = (query: string, labels = {}) => matchesTaskSearch(query, session, labels, 'Research assistant', 'Reports', '/projects/reports');

describe('task catalog metadata search', () => {
  it('matches normalized title, assistant and workspace terms together', () => {
    expect(match('resume OCTOBER')).toBe(true);
    expect(match('research reports')).toBe(true);
    expect(match('/projects')).toBe(true);
    expect(match('october missing')).toBe(false);
    expect(match('  ')).toBe(true);
  });
  it('matches the visible title without indexing internal fallback keys or scheduled prefixes', () => {
    const missing = { key: 'agent:main:session-123', displayName: 'agent:main:session-123' };
    const scheduled = { key: 'agent:main:cron:job', label: 'Automation: Briefing' };
    expect(matchesTaskSearch('未命名', missing, {}, '', '', '', '未命名对话')).toBe(true);
    expect(matchesTaskSearch('session-123', missing, {}, '', '', '', '未命名对话')).toBe(false);
    expect(matchesTaskSearch('automation', scheduled, {}, '', '', '')).toBe(false);
    expect(matchesTaskSearch('briefing', scheduled, {}, '', '', '')).toBe(true);
  });

  it('uses renamed display titles without turning protocol ids into searchable content', () => {
    expect(match('Final brief', { [session.key]: 'Final brief' })).toBe(true);
    expect(match('October', { [session.key]: 'Final brief' })).toBe(false);
    expect(match('session-1')).toBe(false);
  });
});
