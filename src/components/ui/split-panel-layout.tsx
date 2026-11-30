import type { ReactNode } from 'react';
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
