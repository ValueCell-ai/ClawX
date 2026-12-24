import { describe, expect, it } from 'vitest'
import {
  getSessionDisplayTitle,
  isAcpWorkingDirectoryTruncatedTitle,
  isGatewayAcpPlaceholderDisplayName,
  isOpenClawSessionIdFallbackTitle,
  stripAcpWorkingDirectoryPrefix,
} from '@shared/chat/session-title'

describe('stripAcpWorkingDirectoryPrefix', () => {
  it('removes a leading Unix working-directory marker', () => {
    expect(
      stripAcpWorkingDirectoryPrefix(
        '[Working directory: ~/.openclaw/workspace]\n\nExplain this repository',
      ),
    ).toBe('Explain this repository')
  })

  it('removes a leading Windows working-directory marker', () => {
    expect(
      stripAcpWorkingDirectoryPrefix(
        '[Working directory: C:\\Users\\alex\\workspace\\ClawX]\r\n\r\nFix the test',
      ),
    ).toBe('Fix the test')
  })

  it('removes only the first of consecutive leading envelopes', () => {
    expect(
      stripAcpWorkingDirectoryPrefix(
        '[Working directory: /first]\n\n[Working directory: /second]\n\nPrompt',
      ),
    ).toBe('[Working directory: /second]\n\nPrompt')
  })

  it('preserves prompt indentation after the separator', () => {
    expect(
      stripAcpWorkingDirectoryPrefix(
        '[Working directory: ~/.openclaw/workspace]\n  Explain this repository',
      ),
    ).toBe('  Explain this repository')
  })

  it('preserves text without a working-directory marker', () => {
    expect(stripAcpWorkingDirectoryPrefix('Explain this repository')).toBe(
      'Explain this repository',
    )
  })

  it('preserves a non-leading working-directory marker', () => {
    expect(
      stripAcpWorkingDirectoryPrefix(
        'Question\n[Working directory: ~/.openclaw/workspace]',
      ),
    ).toBe('Question\n[Working directory: ~/.openclaw/workspace]')
  })
})

describe('isOpenClawSessionIdFallbackTitle', () => {
  const sessionId = '72e4b28b-8477-4e29-b57e-e14448fd42d0'

  it('identifies the UUID-prefix and date title generated for the same session', () => {
    expect(isOpenClawSessionIdFallbackTitle('72e4b28b (2026-07-22)', sessionId)).toBe(true)
  })

  it('does not discard user labels or another session prefix', () => {
    expect(isOpenClawSessionIdFallbackTitle('用浏览器打开B站', sessionId)).toBe(false)
    expect(isOpenClawSessionIdFallbackTitle('9add3001 (2026-07-22)', sessionId)).toBe(false)
    expect(isOpenClawSessionIdFallbackTitle('72e4b28b (2026-07-22)', undefined)).toBe(false)
  })
})

describe('getSessionDisplayTitle', () => {
  const session = {
    key: 'agent:main:session-a',
    sessionId: '72e4b28b-8477-4e29-b57e-e14448fd42d0',
    label: 'Generated title',
    derivedTitle: 'Derived title',
    displayName: 'Display name',
  }

  it('prefers the persisted user label shared by the sidebar and chat header', () => {
    expect(getSessionDisplayTitle(session, { [session.key]: 'Renamed conversation' }))
      .toBe('Renamed conversation')
  })

  it('skips an OpenClaw UUID fallback title', () => {
    expect(getSessionDisplayTitle({
      ...session,
      label: '72e4b28b (2026-07-22)',
    }, {})).toBe('Derived title')
  })

  it('falls back safely when session labels are unavailable', () => {
    expect(getSessionDisplayTitle(session)).toBe('Generated title')
  })

  it('removes cwd metadata from automatic display titles', () => {
    expect(getSessionDisplayTitle({
      key: session.key,
      derivedTitle: '[Working directory: ~/.openclaw/workspace]\n\nExplain this repository',
    })).toBe('Explain this repository')
  })

  it('skips a cwd envelope truncated before the prompt', () => {
    expect(getSessionDisplayTitle({
      key: session.key,
      derivedTitle: '[Working directory: ~/.openclaw/workspace]…',
      displayName: 'ClawX',
    })).toBe('ClawX')
  })

  it('preserves an explicit label that resembles a cwd envelope', () => {
    const explicitTitle = '[Working directory: ~/.openclaw/workspace]…'
    expect(getSessionDisplayTitle({
      key: session.key,
      label: explicitTitle,
      derivedTitle: 'Generated title',
    })).toBe(explicitTitle)
    expect(getSessionDisplayTitle(session, { [session.key]: explicitTitle })).toBe(explicitTitle)
  })

  it('skips the Gateway ACP placeholder display name at startup', () => {
    expect(getSessionDisplayTitle({
      key: session.key,
      displayName: 'ACP',
    })).toBe('')
  })

  it('skips internal values in every source and honors localized fallback text', () => {
    for (const marker of [session.key, session.sessionId, '[OpenClaw heartbeat poll]', 'HEARTBEAT_OK']) {
      const row = { ...session, label: marker, derivedTitle: marker, displayName: marker }
      expect(getSessionDisplayTitle(row, { [session.key]: marker }, 'Untitled')).toBe('Untitled')
      expect(getSessionDisplayTitle({ ...row, derivedTitle: 'First question' })).toBe('First question')
      expect(getSessionDisplayTitle(row, { [session.key]: 'My label' })).toBe('My label')
    }
  })

  it('only removes generated automation prefixes from scheduled tasks', () => {
    const key = 'agent:main:cron:job-id'
    const label = 'Automation: morning report'
    expect(getSessionDisplayTitle({ key, label })).toBe('morning report')
    expect(getSessionDisplayTitle({ key, label }, { [key]: 'Custom name' })).toBe('Custom name')
    expect(getSessionDisplayTitle({ key, label: 'Automation: job-id' }, {}, 'Untitled')).toBe('Untitled')
    expect(getSessionDisplayTitle({ key: session.key, label })).toBe(label)
    expect(getSessionDisplayTitle({ key: session.key, label: 'Explain HEARTBEAT_OK' })).toBe('Explain HEARTBEAT_OK')
  })

  it('prefers the derived title over the Gateway ACP placeholder display name', () => {
    expect(getSessionDisplayTitle({
      key: session.key,
      derivedTitle: 'Derived title',
      displayName: 'ACP',
    })).toBe('Derived title')
  })

  it('still shows a derived title that literally reads ACP', () => {
    expect(getSessionDisplayTitle({
      key: session.key,
      derivedTitle: 'ACP',
    })).toBe('ACP')
  })

  it('still shows an explicit user rename that literally reads ACP', () => {
    expect(getSessionDisplayTitle({
      key: session.key,
      label: 'ACP',
      displayName: 'ACP',
    })).toBe('ACP')
    expect(getSessionDisplayTitle({
      key: session.key,
      displayName: 'ACP',
    }, { [session.key]: 'ACP' })).toBe('ACP')
  })
})

describe('isGatewayAcpPlaceholderDisplayName', () => {
  it('matches the literal Gateway placeholder only', () => {
    expect(isGatewayAcpPlaceholderDisplayName('ACP')).toBe(true)
    expect(isGatewayAcpPlaceholderDisplayName('  ACP  ')).toBe(true)
    expect(isGatewayAcpPlaceholderDisplayName('acp')).toBe(false)
    expect(isGatewayAcpPlaceholderDisplayName('ACP protocol')).toBe(false)
    expect(isGatewayAcpPlaceholderDisplayName('')).toBe(false)
  })
})

describe('isAcpWorkingDirectoryTruncatedTitle', () => {
  it('identifies a cwd envelope truncated before the user prompt', () => {
    expect(
      isAcpWorkingDirectoryTruncatedTitle(
        '[Working directory: ~/workspace/clawx-playground]…',
      ),
    ).toBe(true)
  })

  it('preserves an ellipsis after the normal cwd separator', () => {
    expect(
      isAcpWorkingDirectoryTruncatedTitle(
        '[Working directory: ~/workspace/clawx-playground]\n\n…',
      ),
    ).toBe(false)
    expect(isAcpWorkingDirectoryTruncatedTitle('…')).toBe(false)
  })
})
