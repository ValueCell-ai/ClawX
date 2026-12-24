import type { ReactNode } from 'react';
import wordmark from '@/assets/brand/clawx-wordmark.png';
import { cn } from '@/lib/utils';

/** The approved compact wordmark, tinted with the current theme foreground. */
export function BrandWordmark({ className, testId, children }: {
  className?: string;
  testId?: string;
  children?: ReactNode;
}) {
  return (
    <span
      aria-hidden={children ? undefined : true}
      className={cn('block bg-current', className)}
      data-testid={testId}
      style={{
        maskImage: `url(${wordmark})`,
        maskSize: 'contain',
        maskRepeat: 'no-repeat',
        maskPosition: 'center',
      }}
    >
      {children && <span className="sr-only">{children}</span>}
    </span>
  );
}
