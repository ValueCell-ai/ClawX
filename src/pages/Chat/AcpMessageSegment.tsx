import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Streamdown, type Components } from 'streamdown';
import { BrowserLink } from '@/components/common/BrowserLink';
import { Button } from '@/components/ui/button';
import {
  streamdownAnimation,
  streamdownControls,
  streamdownLinkSafety,
  streamdownPlugins,
  chatStreamdownRehypePlugins,
} from '@/components/markdown/streamdown-config';
import type { MessageSegmentItem, RenderPart } from '@/lib/acp/timeline-types';
import { cn } from '@/lib/utils';
import { localFileReferenceFromHref } from '@/lib/markdown-file-links';
import { AcpMarkdownFileLink } from './AcpMarkdownFileLink';
import { AcpImagePart, isSafeAcpImageSource } from './AcpImagePart';
import { AcpAttachmentPart } from './AcpAttachmentPart';

type RenderTone = 'assistant' | 'user' | 'process';

const chatRemend = { linkMode: 'text-only' } as const;

function AcpMarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const { t } = useTranslation('chat');
  const imageSource = typeof src === 'string' ? src : '';
  if (!imageSource || !isSafeAcpImageSource(imageSource)) return null;

  return (
    <img
      src={imageSource}
      alt={typeof alt === 'string' ? alt : t('acp.image')}
      className="max-w-full rounded-lg"
    />
  );
}

const chatMarkdownComponents: Components = {
  strong: ({ children }) => (
    <strong className="font-semibold" data-streamdown="strong">
      {children}
    </strong>
  ),
  a: ({ href, children }) => {
    const uri = localFileReferenceFromHref(href);
    if (uri) return <AcpMarkdownFileLink uri={uri}>{children}</AcpMarkdownFileLink>;
    return href ? <BrowserLink href={href}>{children}</BrowserLink> : <>{children}</>;
  },
  img: ({ src, alt }) => (
    <AcpMarkdownImage
      src={typeof src === 'string' ? src : undefined}
      alt={typeof alt === 'string' ? alt : undefined}
    />
  ),
  inlineCode: ({ children }) => (
    <code className="break-all font-mono text-sm">
      {children}
    </code>
  ),
};

function normalizeLatexDelimiters(input: string): string {
  if (!input || (input.indexOf('\\(') === -1 && input.indexOf('\\[') === -1)) return input;

  const parts = input.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part || part.startsWith('```') || part.startsWith('`')) continue;
    let next = part.replace(/\\\[([\s\S]+?)\\\]/g, (_m, body: string) => `\n$$\n${body.trim()}\n$$\n`);
    next = next.replace(/\\\(([\s\S]+?)\\\)/g, (_m, body: string) => `$$${body}$$`);
    parts[i] = next;
  }
  return parts.join('');
}

function AcpMarkdownPart({ text, isAnimating = false }: { text: string; isAnimating?: boolean }) {
  const { t } = useTranslation('common');
  const containerRef = useRef<HTMLDivElement>(null);
  const translations = useMemo(() => ({
    copyCode: t('markdown.copyCode'),
  }), [t]);

  useEffect(() => {
    if (isAnimating) return;

    for (const element of containerRef.current?.querySelectorAll<HTMLElement>('[data-sd-animate]') ?? []) {
      element.removeAttribute('data-sd-animate');
      element.style.removeProperty('--sd-animation');
      element.style.removeProperty('--sd-duration');
      element.style.removeProperty('--sd-easing');
      element.style.removeProperty('--sd-delay');
      if (!element.style.length) element.removeAttribute('style');
    }
  }, [isAnimating]);

  return (
    <div ref={containerRef} className="contents">
      <Streamdown
        animated={isAnimating ? streamdownAnimation : false}
        className="clawx-markdown clawx-streamdown prose prose-sm min-w-0 max-w-none [overflow-wrap:anywhere] text-foreground dark:prose-invert"
        components={chatMarkdownComponents}
        controls={streamdownControls}
        isAnimating={isAnimating}
        lineNumbers={false}
        linkSafety={streamdownLinkSafety}
        mode="streaming"
        parseIncompleteMarkdown={isAnimating}
        plugins={streamdownPlugins}
        rehypePlugins={chatStreamdownRehypePlugins}
        remend={isAnimating ? chatRemend : undefined}
        translations={translations}
      >
        {normalizeLatexDelimiters(text)}
      </Streamdown>
    </div>
  );
}

function AcpErrorPart({ message }: { message: string }) {
  const { t } = useTranslation('chat');

  return (
    <div className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-surface-input px-3 py-2 text-sm text-red-700 dark:text-red-400">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium">{t('acp.unsupportedContent')}</p>
        <p className="break-words text-xs opacity-80">{message}</p>
      </div>
    </div>
  );
}

function clipboardTextForPart(part: RenderPart): string {
  return part.kind === 'markdown' ? part.text : '';
}

export function clipboardTextForParts(parts: RenderPart[]): string {
  return parts
    .map(clipboardTextForPart)
    .filter((text) => text.trim().length > 0)
    .join('\n\n');
}

function AcpAssistantCopyButton({ text }: { text: string }) {
  const { t } = useTranslation('chat');
  const [copied, setCopied] = useState(false);

  const copyContent = useCallback(async () => {
    if (!text.trim()) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }, [text]);

  const label = copied ? t('acp.copied') : t('acp.copy');

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      data-testid="acp-assistant-copy"
      aria-label={label}
      title={label}
      onClick={() => void copyContent()}
      className="-my-1 size-6 text-muted-foreground"
    >
      {copied ? (
        <Check className="size-3 text-green-700 dark:text-green-400" aria-hidden="true" />
      ) : (
        <Copy className="size-3" aria-hidden="true" />
      )}
    </Button>
  );
}

export const AcpAssistantHoverBar = memo(function AcpAssistantHoverBar({
  text,
  completedAtMs,
}: {
  text: string;
  completedAtMs?: number;
}) {
  const { i18n } = useTranslation('chat');
  const date = completedAtMs != null && completedAtMs > 0 ? new Date(completedAtMs) : null;
  const hasTime = date && Number.isFinite(date.getTime());
  if (!text && !hasTime) return null;

  return (
    <div className="flex max-w-full items-center gap-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none">
      {text && <AcpAssistantCopyButton text={text} />}
      {hasTime && (
        <time data-testid="acp-turn-reply-time" dateTime={date.toISOString()} className="text-meta font-normal text-muted-foreground">
          {date.toLocaleString(i18n.language, {
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
          })}
        </time>
      )}
    </div>
  );
});

export const AcpRenderPart = memo(function AcpRenderPart({
  part,
  tone = 'assistant',
  isAnimating = false,
}: {
  part: RenderPart;
  tone?: RenderTone;
  isAnimating?: boolean;
}) {
  if (part.kind === 'markdown') {
    if (tone === 'user') {
      return (
        <div className="min-w-0 max-w-full rounded-2xl bg-message-user px-4 py-3 text-foreground [overflow-wrap:anywhere]">
          <p className="whitespace-pre-wrap">{part.text}</p>
        </div>
      );
    }
    return <AcpMarkdownPart text={part.text} isAnimating={isAnimating} />;
  }

  if (part.kind === 'image') return <AcpImagePart part={part} />;
  if (part.kind === 'attachment') return <AcpAttachmentPart part={part} />;
  return <AcpErrorPart message={part.message} />;
});

export const AcpMessageSegment = memo(function AcpMessageSegment({ item }: { item: MessageSegmentItem }) {
  const isUser = item.role === 'user';
  const clipboardText = useMemo(() => clipboardTextForParts(item.parts), [item.parts]);
  const orderedParts = useMemo(() => isUser
    ? [
      ...item.parts.filter((part) => part.kind !== 'attachment'),
      ...item.parts.filter((part) => part.kind === 'attachment'),
    ]
    : item.parts, [isUser, item.parts]);

  return (
    <div
      data-testid={isUser ? 'acp-user-message' : 'acp-assistant-message'}
      className={cn('group flex w-full', isUser && 'justify-end')}
    >
      <div className={cn('flex min-w-0 flex-col gap-2', isUser ? 'max-w-[80%] items-end' : 'w-full items-start')}>
        {orderedParts.map((part, index) => (
          <AcpRenderPart key={`${part.kind}:${index}`} part={part} tone={item.role} />
        ))}
        {!isUser && clipboardText.trim().length > 0 && <AcpAssistantHoverBar text={clipboardText} />}
      </div>
    </div>
  );
});
