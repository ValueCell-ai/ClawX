import { useId, useState } from 'react';
import { Brain } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ThoughtItem } from '@/lib/acp/timeline-types';
import { AcpActivityToggle } from './AcpActivityToggle';
import { AcpRenderPart } from './AcpMessageSegment';

export function AcpThoughtBlock({ item, inProcess, isRunning }: {
  item: ThoughtItem;
  inProcess: boolean;
  isRunning: boolean;
}) {
  const { t } = useTranslation('chat');
  const contentId = useId();
  const [manualExpanded, setManualExpanded] = useState<boolean>();
  const expanded = manualExpanded ?? (isRunning || item.parts.some((part) => part.kind !== 'markdown'));

  return (
    <div data-testid="acp-thought-block" className="min-w-0 text-sm text-muted-foreground">
      <AcpActivityToggle
        expanded={expanded}
        inProcess={inProcess}
        aria-controls={contentId}
        onClick={() => setManualExpanded(!expanded)}
        className="w-full"
      >
        <Brain className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span>{t('acp.thought')}</span>
      </AcpActivityToggle>
      <div id={contentId} className="clawx-inline-disclosure" data-state={expanded ? 'open' : 'closed'}>
        <div className="min-h-0 min-w-0 overflow-hidden" aria-hidden={!expanded} inert={!expanded}>
          <div className="mt-1 flex min-w-0 flex-col gap-2 ps-7 [&_.clawx-streamdown]:text-muted-foreground [&_.clawx-streamdown_li::marker]:text-muted-foreground">
            {item.parts.map((part, index) => (
              <AcpRenderPart key={`${part.kind}:${index}`} part={part} tone="process" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
