import { Button } from './button';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Shared navigation/detail frame for service configuration and file reading. */
export function SplitPanelLayout({
  label, navigation, navigationHeader, navigationFooter, navigationTestId, listTestId,
  detailTestId, detailKey, detailLayout = 'form', compactView, children,
}: {
  label: string;
  navigation: ReactNode;
  navigationHeader?: ReactNode;
  navigationFooter?: ReactNode;
  navigationTestId?: string;
  listTestId?: string;
  detailTestId?: string;
  detailKey?: string;
  detailLayout?: 'form' | 'preview';
  compactView?: 'navigation' | 'detail';
  children: ReactNode;
}) {
  const preview = detailLayout === 'preview';
  return (
    <div className={cn('grid min-h-0 flex-1 sm:grid-cols-[13rem_minmax(0,1fr)]', compactView ? 'grid-cols-1' : 'grid-cols-[minmax(8rem,30%)_minmax(0,1fr)]')}>
      <div role="group" aria-label={label} data-testid={navigationTestId}
        className={cn('min-h-0 min-w-0 flex-col border-r border-border', compactView === 'detail' ? 'hidden sm:flex' : 'flex')}>
        {navigationHeader && <div className="shrink-0 p-2 sm:px-3">{navigationHeader}</div>}
        <div data-testid={listTestId} className="clawx-scroll-fade min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2 sm:px-3">
          {navigation}
        </div>
        {navigationFooter && <div className="shrink-0 border-t border-border p-2 sm:px-3">{navigationFooter}</div>}
      </div>
      <div key={detailKey} data-testid={detailTestId} className={cn(
        'min-w-0',
        preview ? 'min-h-0 flex-col overflow-hidden' : 'clawx-scroll-fade space-y-4 overflow-y-auto overscroll-contain p-3 sm:p-5',
        compactView === 'navigation' ? (preview ? 'hidden sm:flex' : 'hidden sm:block') : preview && 'flex',
      )}>
        {children}
      </div>
    </div>
  );
}

export function SplitPanelOption({ selected, icon, children, ...props }: Omit<ComponentPropsWithoutRef<typeof Button>, 'variant' | 'size' | 'className'> & {
  selected: boolean;
  icon: ReactNode;
}) {
  return (
    <Button
      {...props}
      type="button"
      variant="ghost"
      size="sm"
      aria-pressed={selected}
      className={cn(
        'h-auto min-h-9 w-full justify-start gap-2 whitespace-normal px-2 py-1.5 text-left focus-visible:ring-inset focus-visible:ring-offset-0',
        selected && 'bg-accent hover:bg-accent dark:hover:bg-accent',
      )}
    >
      {icon}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </Button>
  );
}

export function SplitPanelHeading({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      {icon}
      <div className="min-w-0">
        <h3 className="break-words text-base font-medium">{title}</h3>
        {children}
      </div>
    </div>
  );
}
