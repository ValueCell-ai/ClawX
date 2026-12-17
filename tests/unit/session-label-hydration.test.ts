import { describe, expect, it } from 'vitest';
import { createSessionLabelHydration } from '@/stores/chat/session-label-hydration';

const {
  beginSessionLabelHydration,
  clearSessionLabelHydrationTracking,
  finishSessionLabelHydration,
  getSessionLabelHydrationVersion,
  isSessionLabelHydrationVersionCurrent,
} = createSessionLabelHydration();

describe('session label hydration tracking', () => {
  it('does not share pending or completed requests with a recreated store', () => {
    const original = createSessionLabelHydration();
    const replacement = createSessionLabelHydration();
    for (const status of ['pending', 'labeled'] as const) {
      const session = { key: `agent:main:session-${status}`, updatedAt: 1001, workspacePath: '/project' };
      const { key } = session;
      const version = original.getSessionLabelHydrationVersion(session, {});
      expect(original.beginSessionLabelHydration(key, version)).toBe(true);
      if (status === 'labeled') original.finishSessionLabelHydration(key, version, status);
      expect(original.getSessionLabelHydrationCandidate(session, {}, {})).toBeNull();
      expect(replacement.getSessionLabelHydrationCandidate(session, {}, {})).toEqual({ sessionKey: key, version });
      expect(replacement.beginSessionLabelHydration(key, version)).toBe(true);
      original.clearSessionLabelHydrationTracking(key);
      expect(replacement.isSessionLabelHydrationVersionCurrent(key, version)).toBe(true);
    }
  });

  it('advances the incarnation when an identical session key is deleted and recreated', () => {
    const session = { key: 'agent:main:recreated', updatedAt: 1_700_000_000_000 };
    const oldVersion = getSessionLabelHydrationVersion(session, {});

    expect(beginSessionLabelHydration(session.key, oldVersion)).toBe(true);
    clearSessionLabelHydrationTracking(session.key);

    const newVersion = getSessionLabelHydrationVersion(session, {});
    expect(newVersion).not.toBe(oldVersion);
    expect(isSessionLabelHydrationVersionCurrent(session.key, oldVersion)).toBe(false);
    expect(isSessionLabelHydrationVersionCurrent(session.key, newVersion)).toBe(true);
    expect(beginSessionLabelHydration(session.key, oldVersion)).toBe(false);
    expect(beginSessionLabelHydration(session.key, newVersion)).toBe(true);
  });

  it('ignores a stale completion after the new incarnation has completed', () => {
    const session = { key: 'agent:main:completion-race', updatedAt: 1_700_000_000_000 };
    const oldVersion = getSessionLabelHydrationVersion(session, {});
    expect(beginSessionLabelHydration(session.key, oldVersion)).toBe(true);

    clearSessionLabelHydrationTracking(session.key);
    const newVersion = getSessionLabelHydrationVersion(session, {});
    expect(beginSessionLabelHydration(session.key, newVersion)).toBe(true);
    finishSessionLabelHydration(session.key, newVersion, 'labeled');
    finishSessionLabelHydration(session.key, oldVersion, 'error');

    expect(beginSessionLabelHydration(session.key, newVersion)).toBe(false);
  });
});
