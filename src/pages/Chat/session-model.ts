import { useEffect, useRef, useState } from 'react';
import { hostApi } from '@/lib/host-api';
import { useChatStore } from '@/stores/chat';
import { useComposerDraftStore } from '@/stores/composer-drafts';
import type { ChatSession } from '@shared/chat/types';

type SessionModel = Awaited<ReturnType<typeof hostApi.sessions.getModel>>;

// A newly mounted composer can revisit a session while its previous write is in flight.
const writes = new Map<string, Promise<SessionModel>>();
const selectionErrors = new Map<string, { instance: string; error: string }>();

// OpenClaw can reset a conversation without changing its routing key.
function instanceKey(key: string, session?: ChatSession) {
  return JSON.stringify([key, session?.sessionId, !!session?.createdLocally]);
}

function currentInstance(key: string) {
  return instanceKey(key, useChatStore.getState().sessions?.find(session => session.key === key));
}

export function getSessionModelSelectionError(sessionKey: string) {
  const failure = selectionErrors.get(sessionKey);
  return failure && failure.instance === currentInstance(sessionKey) ? failure.error : undefined;
}

export async function readSessionModel(sessionKey: string) {
  await writes.get(currentInstance(sessionKey))?.catch(() => {});
  return hostApi.sessions.getModel(sessionKey);
}

async function writeSessionModel(sessionKey: string, modelRef: string | null | undefined, createIfMissing = false, thinkingLevel?: string | null) {
  const instance = currentInstance(sessionKey);
  const previous = writes.get(instance);
  const write = () => createIfMissing || thinkingLevel !== undefined
    ? hostApi.sessions.setModel(sessionKey, modelRef, {
      ...(createIfMissing ? { createIfMissing } : {}),
      ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
    })
    : hostApi.sessions.setModel(sessionKey, modelRef);
  const request = previous
    ? previous.catch(() => {}).then(write)
    : write();
  writes.set(instance, request);
  try {
    return await request;
  } finally {
    if (writes.get(instance) === request) writes.delete(instance);
  }
}

export function applyDraftSessionModel(sessionKey: string, createIfMissing: boolean) {
  const { modelRefs, thinkingLevels } = useComposerDraftStore.getState();
  const pending = modelRefs[sessionKey];
  const level = thinkingLevels[sessionKey];
  if (!pending && !level) return writes.get(currentInstance(sessionKey));
  return writeSessionModel(sessionKey, pending, createIfMissing, level).then((value) => {
    const drafts = useComposerDraftStore.getState();
    if (level && drafts.thinkingLevels[sessionKey] === level) drafts.setThinkingLevel(sessionKey, null);
    if (pending && drafts.modelRefs[sessionKey] === pending) drafts.setModelRef(sessionKey, null);
    return value;
  });
}

export function useSessionModel(
  sessionKey: string,
  session: ChatSession | undefined,
  canRead: boolean,
  sending: boolean,
  agentModelRef: string | null | undefined,
) {
  const local = session?.createdLocally === true;
  const instance = instanceKey(sessionKey, session);
  const draft = useComposerDraftStore((state) => state.modelRefs[sessionKey]);
  const draftLevel = useComposerDraftStore((state) => state.thinkingLevels[sessionKey]);
  const [draftProfile, setDraftProfile] = useState<{
    sessionKey: string; modelRef: string; thinking: SessionModel['thinking'];
  } | null>(null);
  const [snapshot, setSnapshot] = useState<{ key: string; value: SessionModel } | null>(null);
  const [writingKey, setWritingKey] = useState<string | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const revision = useRef(0);
  useEffect(() => {
    if (selectionErrors.get(sessionKey)?.instance !== instance) selectionErrors.delete(sessionKey);
    const request = ++revision.current;
    let cancelled = false;
    if (sessionKey && !local && canRead) {
      void readSessionModel(sessionKey).then((value) => {
        if (!cancelled && revision.current === request) setSnapshot({ key: instance, value });
      }).catch(() => {
        if (!cancelled && revision.current === request) setSnapshot(null);
      });
    }
    return () => { cancelled = true; };
  }, [sessionKey, instance, session?.sessionModelRevision, session?.thinkingLevel, agentModelRef, local, canRead, sending, draft, readAttempt]);

  const observed = snapshot?.key === instance ? snapshot.value : undefined;
  const isDraft = local || (!session && observed?.exists === false);
  const draftModel = isDraft ? draft || agentModelRef : null;
  useEffect(() => {
    if (!draftModel || !canRead) return;
    let cancelled = false;
    void hostApi.sessions.getDraftThinking(sessionKey, draftModel).then((thinking) => {
      if (!cancelled) setDraftProfile({ sessionKey, modelRef: draftModel, thinking: thinking ?? undefined });
    }).catch(() => {
      if (!cancelled) setDraftProfile({ sessionKey, modelRef: draftModel, thinking: undefined });
    });
    return () => { cancelled = true; };
  }, [canRead, draftModel, sessionKey]);

  const select = async (modelRef: string | null | undefined, thinkingLevel?: string | null) => {
    const stage = () => {
      const drafts = useComposerDraftStore.getState();
      if (modelRef !== undefined) {
        selectionErrors.delete(sessionKey);
        drafts.setModelRef(sessionKey, modelRef);
        if (modelRef !== (draft || agentModelRef)) drafts.setThinkingLevel(sessionKey, null);
      } else if (thinkingLevel !== undefined) drafts.setThinkingLevel(sessionKey, thinkingLevel);
    };
    if (local) {
      stage();
      return;
    }
    const request = ++revision.current;
    setWritingKey(instance);
    try {
      // An Agent's main session can exist even when the sidebar omits it.
      // Stage a first-prompt choice only if the Gateway confirms the row is absent.
      if (!session) {
        const observed = snapshot?.key === instance ? snapshot.value : await readSessionModel(sessionKey);
        if (currentInstance(sessionKey) !== instance) return;
        if (observed.exists === false) {
          stage();
          if (revision.current === request) setSnapshot({ key: instance, value: observed });
          return;
        }
      }
      const value = await writeSessionModel(sessionKey, modelRef, false, thinkingLevel);
      if (currentInstance(sessionKey) !== instance) return;
      // A previous failed first send may still have a pending model on this session.
      const drafts = useComposerDraftStore.getState();
      if (modelRef !== undefined) {
        selectionErrors.delete(sessionKey);
        drafts.setModelRef(sessionKey, null);
      }
      drafts.setThinkingLevel(sessionKey, null);
      if (revision.current === request) {
        setSnapshot({ key: instance, value });
        if (value.thinking || observed?.thinking) setReadAttempt((n) => n + 1);
      }
    } catch (error) {
      if (currentInstance(sessionKey) !== instance) return;
      if (modelRef !== undefined) selectionErrors.set(sessionKey, { instance, error: String(error) });
      throw error;
    } finally {
      setWritingKey((key) => key === instance ? null : key);
    }
  };
  let value: SessionModel | undefined;
  if (draft || local) value = { modelRef: draft ?? null };
  else if (snapshot?.key === instance) value = snapshot.value;
  const currentDraftProfile = draftProfile?.modelRef === draftModel && draftProfile?.sessionKey === sessionKey
    ? draftProfile : null;
  const thinking = isDraft
    ? currentDraftProfile?.thinking && { ...currentDraftProfile.thinking, selectedLevel: draftLevel }
    : value?.thinking;
  return {
    value,
    thinking,
    thinkingLoading: Boolean(draftModel && canRead && !currentDraftProfile),
    select,
    failed: selectionErrors.get(sessionKey)?.instance === instance,
    writing: writingKey === instance,
    refresh: () => setReadAttempt((n) => n + 1),
  };
}
