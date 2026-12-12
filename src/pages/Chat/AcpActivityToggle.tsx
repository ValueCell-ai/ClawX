import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function AcpActivityToggle({
  expanded, inProcess, className, children, ...props
}: ButtonProps & { expanded: boolean; inProcess: boolean }) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <Button
      type="button"
      variant="ghost"
      aria-expanded={expanded}
      className={cn(
        'h-auto min-w-0 justify-start gap-2 rounded-lg px-1 text-left leading-5',
        inProcess ? 'py-0.5 text-muted-foreground' : 'py-1',
        className,
      )}
      {...props}
    >
      <Chevron className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {children}
    </Button>
  );
}
