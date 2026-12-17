import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ListEmptyStateProps {
  /** The page's own icon, matching its navigation entry (skills → Puzzle, cron → Clock). */
  icon: LucideIcon;
  /** The one-line statement of what is absent. */
  children: ReactNode;
  /** Optional second line, e.g. what the user can do first. */
  description?: ReactNode;
  /** Optional single action for an actionable (first-run) absence. */
  action?: ReactNode;
  /** Placement in the caller's layout: `col-span-full` inside a grid, `h-full` inside a scroll area. */
  className?: string;
  testId?: string;
}

/**
 * Empty state of a management list or one of its filter tabs: fills the list
 * area and centers the faded page icon over one muted line of copy. Shared by
 * every management page so tabs and lists do not grow their own variants.
 */
export function ListEmptyState({ icon: Icon, children, description, action, className, testId }: ListEmptyStateProps) {
  return (
    <div data-testid={testId} className={cn('flex flex-col items-center justify-center p-6 text-center text-muted-foreground', className)}>
      <Icon className="h-10 w-10 mb-4 opacity-50" />
      <p>{children}</p>
      {description && <p className="mt-1 text-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
