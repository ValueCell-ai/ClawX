import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface ManagementPageHeaderProps {
  title: string;
  titleTestId?: string;
  description?: string;
  illustration?: string;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function ManagementPageHeader({
  title,
  titleTestId,
  description,
  illustration,
  actions,
  children,
  className,
}: ManagementPageHeaderProps) {
  return (
    <header className={cn('clawx-management-header mb-6 shrink-0', className)}>
      <div className={cn('grid items-end gap-x-6', actions && 'grid-cols-[minmax(0,1fr)_fit-content(62%)]')}>
        <div data-testid="management-header-copy" className="clawx-management-header-copy flex min-w-0 items-center">
          {illustration && (
            <img
              src={illustration}
              alt=""
              width={48}
              height={48}
              decoding="async"
              className="clawx-management-header-illustration pointer-events-none shrink-0 select-none object-cover object-[76%_center] mix-blend-multiply dark:mix-blend-screen dark:grayscale dark:invert"
              data-testid="management-header-illustration"
            />
          )}
          <div className="min-w-0">
            <h1 data-testid={titleTestId} className="break-words font-sans text-2xl font-medium tracking-normal text-foreground">{title}</h1>
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
        </div>
        {actions && (
          <div data-testid="management-header-actions" className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            {actions}
          </div>
        )}
      </div>
      {children && <div className="mt-6">{children}</div>}
    </header>
  );
}
