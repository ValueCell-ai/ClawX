import { describe, expect, it } from 'vitest';
import { conciseAssistantTurn, groupAcpTimelineItems } from '@/lib/acp/timeline-groups';
import { applyAcpSessionUpdate, createEmptyAcpTimeline } from '@/lib/acp/reducer';
import type { AcpTimelineSnapshot, MessageSegmentItem, TimelineItem, ToolCallItem } from '@/lib/acp/timeline-types';

function timelineWithItems(items: AcpTimelineSnapshot['itemsById']): AcpTimelineSnapshot {
  return {
    ...createEmptyAcpTimeline('agent:main:session-1', 1),
    itemOrder: Object.keys(items),
    itemsById: items,
  };
}

describe('conciseAssistantTurn', () => {
  const message = (id: string): MessageSegmentItem => ({
    kind: 'message-segment', role: 'assistant', id, messageId: id, segmentIndex: 0,
    parts: [{ kind: 'markdown', text: id }],
  });
  const tool = (id: string): ToolCallItem => ({
    kind: 'tool-call', id, toolCallId: id, title: id, status: 'completed', outputParts: [], locations: [],
  });
  const thought = { kind: 'thought', id: 'thinking', messageId: 'thinking', parts: message('Thinking').parts } as const;

  it('folds thoughts after the last tool without folding subsequent reply segments', () => {
    const a = message('First');
    const b = message('Second');
    const later = { ...thought, id: 'later' };
    expect(conciseAssistantTurn([tool('sessions_yield'), thought, a, later, b], 'complete'))
      .toEqual({ items: [a, b], processLength: 2 });
    expect(conciseAssistantTurn([thought, a], 'complete')).toEqual({ items: [a], processLength: 1 });
    expect(conciseAssistantTurn([a, thought], 'complete')).toEqual({ items: [a], processLength: 0 });
  });

  it('folds untimed replay thoughts without treating unconfirmed live chunks as settled', () => {
    const snapshot = createEmptyAcpTimeline('agent:main:s1', 1);
    const reply = message('Reply');
    for (const historical of [true, false]) {
      const updated = applyAcpSessionUpdate(snapshot, {
        sessionId: snapshot.sessionId,
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking' } },
      }, { historical });
      const items = [updated.itemsById[updated.itemOrder[0]], reply];
      expect(conciseAssistantTurn(items).items).toEqual(historical ? [reply] : items);
    }
  });

  it('keeps both reply segments after the last tool and exposes earlier deliverables and errors', () => {
    const image: MessageSegmentItem = {
      ...message('image'), parts: [{ kind: 'image', source: 'data:image/png;base64,test' }],
    };
    const error: MessageSegmentItem = {
      ...message('error'), parts: [{ kind: 'error', message: 'An attachment could not be opened.' }],
    };
    const answer = [message('Reply part one'), message('Reply part two')];
    const items = [message('I will inspect'), tool('read'), image, error, message('First findings'), tool('check'), ...answer];
    expect(conciseAssistantTurn(items, 'complete')).toEqual({
      items: [image, error, ...answer],
      processLength: 6,
    });
  });

  it('leaves unconfirmed, unfinished, and reply-less turns inline', () => {
    const reply = message('The answer');
    const read = tool('read');
    const receipt: MessageSegmentItem = {
      ...message('Generating the image'),
      compat: { source: 'image-generation', evidenceId: 'receipt', provisionalText: true },
    };
    const cases: TimelineItem[][] = [
      [reply],
      [thought],
      [read, thought],
      [thought, receipt],
      [thought, message('  ')],
      [reply, read, thought],
      [reply, read],
      [read, receipt],
      [{ ...read, status: 'running' }, reply],
      [read, reply, { kind: 'permission', id: 'request', requestId: 'request', title: 'Continue', options: [], status: 'pending' }],
    ];
    for (const items of cases) {
      const display = conciseAssistantTurn(items, 'complete');
      expect(display.items).toBe(items);
      expect(display.processLength).toBe(0);
    }

    const live = [read, reply];
    expect(conciseAssistantTurn([thought, reply], 'running').items).toEqual([thought, reply]);
    expect(conciseAssistantTurn(live, 'running')).toEqual({ items: live, processLength: 0 });
    expect(conciseAssistantTurn(live)).toEqual({ items: live, processLength: 0 });
    expect(conciseAssistantTurn([{ ...read, historical: true }, reply])).toEqual({ items: [reply], processLength: 1 });
  });
});

describe('groupAcpTimelineItems', () => {
  it('keeps a late acknowledgment before its image without moving either across another task or turn', () => {
    const message = (id: string, role: 'user' | 'assistant' = 'assistant'): MessageSegmentItem => ({
      kind: 'message-segment', role, id, messageId: id, segmentIndex: 0, parts: [{ kind: 'markdown', text: id }],
    });
    const imageResult = (id: string): MessageSegmentItem => ({
      ...message(id), parts: [{ kind: 'image', source: 'data:image/png;base64,test', mimeType: 'image/png' }],
      compat: { source: 'image-generation', evidenceId: id },
    });
    const tool = (id: string, taskId: string, dispatch = false): ToolCallItem => {
      const content = [{ type: 'text', text: `Background task started for image generation (tool:image_generate:${taskId}).` }];
      const output = dispatch
        ? { details: { tool: { id: 'openclaw:core:image_generate' }, result: { content } } }
        : { content };
      return {
        kind: 'tool-call', id, toolCallId: id, title: dispatch ? 'dispatch_action' : 'image_generate',
        status: 'completed', output, outputParts: [], locations: [],
      };
    };
    const first = '11111111-1111-4111-8111-111111111111';
    const second = '22222222-2222-4222-8222-222222222222';
    const items = [
      message('prompt', 'user'), tool('dispatch', first, true), imageResult('first-image'), tool('child', first),
      message('first-ack'), tool('second-tool', second), imageResult('second-image'), message('second-ack'),
      message('next-prompt', 'user'), message('next-answer'),
    ];
    const displayed = (count: number) => {
      const snapshot = timelineWithItems(Object.fromEntries(items.slice(0, count).map((item) => [item.id, item])));
      return groupAcpTimelineItems(snapshot).map((group) => group.items.map((item) => item.id));
    };
    expect(displayed(3)).toEqual([['prompt'], ['dispatch', 'first-image']]);
    expect(displayed(5)).toEqual([['prompt'], ['dispatch', 'child', 'first-ack', 'first-image']]);
    expect(displayed(items.length)).toEqual([
      ['prompt'], ['dispatch', 'child', 'first-ack', 'first-image', 'second-tool', 'second-ack', 'second-image'],
      ['next-prompt'], ['next-answer'],
    ]);
    // The requester can send its receipt via a different message tool. The
    // image remains paired with that receipt even if replay put it upstream.
    const photo = imageResult('photo');
    const receipt = message('message-receipt');
    photo.compat = { source: 'image-generation', evidenceId: 'photo', taskId: first };
    receipt.compat = { source: 'image-generation', evidenceId: 'receipt', taskId: first, provisionalText: true };
    const messageTool: ToolCallItem = {
      kind: 'tool-call', id: 'message-tool', toolCallId: 'message-tool', title: 'message',
      status: 'completed', outputParts: [], locations: [],
    };
    const delivery = [items[0]!, items[1]!, photo, messageTool, receipt];
    const groups = groupAcpTimelineItems(timelineWithItems(Object.fromEntries(delivery.map((item) => [item.id, item]))));
    expect(groups[1]?.items.map((item) => item.id)).toEqual(['dispatch', 'message-tool', 'message-receipt', 'photo']);
  });

  it('preserves unchanged item references so rendered history can bail out', () => {
    const item: AcpTimelineSnapshot['itemsById'][string] = {
      kind: 'message-segment',
      id: 'assistant-a:0',
      role: 'assistant',
      messageId: 'assistant-a',
      segmentIndex: 0,
      parts: [{ kind: 'markdown', text: 'Stable history' }],
    };

    const [group] = groupAcpTimelineItems(timelineWithItems({ [item.id]: item }));

    expect(group?.items[0]).toBe(item);
  });

  it('groups assistant text, tool calls, and later assistant text into one assistant turn', () => {
    const groups = groupAcpTimelineItems(timelineWithItems({
      'assistant-a:0': {
        kind: 'message-segment',
        id: 'assistant-a:0',
        role: 'assistant',
        messageId: 'assistant-a',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'I will inspect.' }],
      },
      'tool:read': {
        kind: 'tool-call',
        id: 'tool:read',
        toolCallId: 'read',
        title: 'Read file',
        status: 'completed',
        outputParts: [{ kind: 'markdown', text: 'file contents' }],
        locations: [],
      },
      'assistant-a:1': {
        kind: 'message-segment',
        id: 'assistant-a:1',
        role: 'assistant',
        messageId: 'assistant-a',
        segmentIndex: 1,
        parts: [{ kind: 'markdown', text: 'The file is safe.' }],
      },
    }));

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: 'assistant-turn' });
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['assistant-a:0', 'tool:read', 'assistant-a:1']);
  });

  it('splits assistant turns at user message boundaries', () => {
    const groups = groupAcpTimelineItems(timelineWithItems({
      'user-a:0': {
        kind: 'message-segment',
        id: 'user-a:0',
        role: 'user',
        messageId: 'user-a',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'First question' }],
      },
      'assistant-a:0': {
        kind: 'message-segment',
        id: 'assistant-a:0',
        role: 'assistant',
        messageId: 'assistant-a',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'First answer' }],
      },
      'user-b:0': {
        kind: 'message-segment',
        id: 'user-b:0',
        role: 'user',
        messageId: 'user-b',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'Second question' }],
      },
      'assistant-b:0': {
        kind: 'message-segment',
        id: 'assistant-b:0',
        role: 'assistant',
        messageId: 'assistant-b',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'Second answer' }],
      },
    }));

    expect(groups.map((group) => group.kind)).toEqual(['user', 'assistant-turn', 'user', 'assistant-turn']);
    expect(groups[1]).toMatchObject({ kind: 'assistant-turn', userMessageId: 'user-a' });
    expect(groups[1]?.items.map((item) => item.id)).toEqual(['assistant-a:0']);
    expect(groups[3]).toMatchObject({ kind: 'assistant-turn', userMessageId: 'user-b' });
    expect(groups[3]?.items.map((item) => item.id)).toEqual(['assistant-b:0']);
  });

  it('keeps consecutive user segments in one user display block', () => {
    const groups = groupAcpTimelineItems(timelineWithItems({
      'user-a:0': {
        kind: 'message-segment',
        id: 'user-a:0',
        role: 'user',
        messageId: 'user-a',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'First user segment' }],
      },
      'user-b:0': {
        kind: 'message-segment',
        id: 'user-b:0',
        role: 'user',
        messageId: 'user-b',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'Second user segment' }],
      },
    }));

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: 'user' });
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['user-a:0', 'user-b:0']);
  });

  it('renders assistant-side items before the first user message instead of dropping them', () => {
    const groups = groupAcpTimelineItems(timelineWithItems({
      'thought:assistant-a': {
        kind: 'thought',
        id: 'thought:assistant-a',
        messageId: 'assistant-a',
        parts: [{ kind: 'markdown', text: 'Thinking...' }],
      },
    }));

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: 'assistant-turn' });
    expect(groups[0]).not.toHaveProperty('userMessageId');
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['thought:assistant-a']);
  });

  it('does not use messageId, toolCallId, or _meta to decide grouping ownership', () => {
    const groups = groupAcpTimelineItems(timelineWithItems({
      'assistant-shared:0': {
        kind: 'message-segment',
        id: 'assistant-shared:0',
        role: 'assistant',
        messageId: 'same-message-id',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'Before tool' }],
      },
      'tool:shared': {
        kind: 'tool-call',
        id: 'tool:shared',
        toolCallId: 'same-message-id',
        title: 'Tool with confusing id',
        status: 'running',
        outputParts: [],
        locations: [],
      },
      'assistant-other:0': {
        kind: 'message-segment',
        id: 'assistant-other:0',
        role: 'assistant',
        messageId: 'different-message-id',
        segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'After tool' }],
      },
    }));

    expect(groups).toHaveLength(1);
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['assistant-shared:0', 'tool:shared', 'assistant-other:0']);
  });

  it('lifts ordered attachments from assistant messages, thoughts, and tool output', () => {
    const ref = { sessionKey: 'agent:main:session-1', generation: 1, uri: 'file:///workspace/file.txt' };
    const attachment = (attachmentId: string, name: string) => ({
      kind: 'attachment' as const,
      attachmentId,
      reference: { uri: ref.uri, name },
      source: 'acp-resource' as const,
      access: {
        status: 'available' as const,
        identity: `opaque-${attachmentId}`,
        target: { kind: 'local' as const, scope: 'workspace' as const, ref },
        mimeType: 'text/plain',
        size: 12,
      },
    });
    const groups = groupAcpTimelineItems(timelineWithItems({
      'assistant-a:0': {
        kind: 'message-segment', id: 'assistant-a:0', role: 'assistant', messageId: 'assistant-a', segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'Message body' }, attachment('message-file', 'message.txt')],
      },
      'thought:assistant-a': {
        kind: 'thought', id: 'thought:assistant-a', messageId: 'assistant-a',
        parts: [attachment('thought-file', 'thought.txt'), { kind: 'markdown', text: 'Thought body' }],
      },
      'thought:attachment-only': {
        kind: 'thought', id: 'thought:attachment-only', messageId: 'attachment-only',
        parts: [attachment('extra-file', 'extra.txt')],
      },
      'tool:read': {
        kind: 'tool-call', id: 'tool:read', toolCallId: 'read', title: 'Read file', status: 'completed', historical: true,
        outputParts: [{ kind: 'markdown', text: 'Tool body' }, attachment('tool-file', 'tool.txt')], locations: [],
      },
    }));

    expect(groups).toHaveLength(1);
    const group = groups[0];
    expect(group?.kind).toBe('assistant-turn');
    if (!group || group.kind !== 'assistant-turn') throw new Error('expected assistant group');
    expect(group.attachments.map((part) => part.attachmentId)).toEqual(['message-file', 'thought-file', 'extra-file', 'tool-file']);
    expect(group.items).toHaveLength(3);
    expect(group.items[0]).toMatchObject({ parts: [{ kind: 'markdown', text: 'Message body' }] });
    expect(group.items[1]).toMatchObject({ parts: [{ kind: 'markdown', text: 'Thought body' }] });
    expect(group.items[2]).toMatchObject({ outputParts: [{ kind: 'markdown', text: 'Tool body' }] });
  });

  it('lifts user attachments across segments while retaining every prose segment first', () => {
    const ref = { sessionKey: 'agent:main:session-1', generation: 1, uri: 'file:///workspace/file.txt' };
    const attachment = (attachmentId: string, name: string) => ({
      kind: 'attachment' as const,
      attachmentId,
      reference: { uri: ref.uri, name },
      source: 'acp-resource' as const,
      access: {
        status: 'available' as const,
        identity: `opaque-${attachmentId}`,
        target: { kind: 'local' as const, scope: 'staging' as const, ref },
        mimeType: 'text/plain',
        size: 12,
      },
    });
    const groups = groupAcpTimelineItems(timelineWithItems({
      'user-a:0': {
        kind: 'message-segment', id: 'user-a:0', role: 'user', messageId: 'user-a', segmentIndex: 0,
        parts: [attachment('user-file-a', 'a.txt'), { kind: 'markdown', text: 'First prose' }],
      },
      'user-a:1': {
        kind: 'message-segment', id: 'user-a:1', role: 'user', messageId: 'user-a', segmentIndex: 1,
        parts: [{ kind: 'markdown', text: 'Second prose' }, attachment('user-file-b', 'b.txt')],
      },
    }));

    expect(groups).toHaveLength(1);
    const group = groups[0];
    expect(group?.kind).toBe('user');
    if (!group || group.kind !== 'user') throw new Error('expected user group');
    expect(group.items.map((item) => item.parts)).toEqual([
      [{ kind: 'markdown', text: 'First prose' }],
      [{ kind: 'markdown', text: 'Second prose' }],
    ]);
    expect(group.attachments.map((part) => part.attachmentId)).toEqual(['user-file-a', 'user-file-b']);
  });

  it('keeps a marked compatibility attachment visible when the turn has no ordinary assistant message', () => {
    const ref = { sessionKey: 'agent:main:session-1', generation: 1, uri: '/workspace/report.pdf' };
    const groups = groupAcpTimelineItems(timelineWithItems({
      'user-report:0': {
        kind: 'message-segment', id: 'user-report:0', role: 'user', messageId: 'user-report', segmentIndex: 0,
        parts: [{ kind: 'markdown', text: 'Create report' }],
      },
      'compat:openclaw-media:evidence:0': {
        kind: 'message-segment',
        id: 'compat:openclaw-media:evidence:0',
        role: 'assistant',
        messageId: 'compat:openclaw-media:evidence',
        segmentIndex: 0,
        compat: { source: 'openclaw-media', evidenceId: 'evidence' },
        parts: [{
          kind: 'attachment',
          attachmentId: 'report',
          reference: { uri: ref.uri, name: 'report.pdf' },
          source: 'openclaw-media',
          evidenceId: 'evidence',
          access: {
            status: 'available', identity: 'opaque-report', mimeType: 'application/pdf', size: 12,
            target: { kind: 'local', scope: 'workspace', ref },
          },
        }],
      },
    }));

    expect(groups).toHaveLength(2);
    expect(groups[1]).toMatchObject({
      kind: 'assistant-turn',
      items: [],
      attachments: [{ attachmentId: 'report', source: 'openclaw-media' }],
    });
  });
});
