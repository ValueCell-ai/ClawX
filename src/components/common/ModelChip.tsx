import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { ModelIcon } from './ModelIcon';

/** A model in a read-only inventory, distinct from a service or status badge. */
export function ModelChip({ modelName, className }: { modelName: string; className?: string }) {
  return (
    <Badge variant="secondary" title={modelName} className={cn('min-w-0 max-w-full gap-1.5 px-2 text-sm font-normal', className)}>
      <ModelIcon modelName={modelName} className="h-3.5 w-3.5" />
      <span className="truncate">{modelName}</span>
    </Badge>
  );
}
