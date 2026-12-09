import * as React from 'react';
import type { ComponentPropsWithoutRef } from 'react';
import * as Primitive from '@radix-ui/react-popover';
import { cn } from '@/lib/utils';
import { FloatingContainerContext } from './floating-container';

export { Root as Popover, Trigger as PopoverTrigger, Anchor as PopoverAnchor } from '@radix-ui/react-popover';
export type PopoverContentProps = ComponentPropsWithoutRef<typeof Primitive.Content> & {
  /** Portal into this element instead of document.body (e.g. inside a modal
   * dialog's scroll-lock shield, so wheel events over the menu are not swallowed). */
  container?: HTMLElement | null;
};

export const PopoverContent = React.forwardRef<React.ElementRef<typeof Primitive.Content>, PopoverContentProps>(
  ({ className, sideOffset = 8, collisionPadding = 12, container, ...props }, ref) => {
    const modalContainer = React.useContext(FloatingContainerContext);
    return (
    <Primitive.Portal container={container === undefined ? modalContainer : container}>
      <Primitive.Content ref={ref} sideOffset={sideOffset} collisionPadding={collisionPadding}
        data-slot="popover-content"
        className={cn('clawx-floating-surface clawx-popover-surface z-[80] max-w-[calc(100vw-24px)] outline-none', className)} {...props} />
    </Primitive.Portal>
    );
  },
);
PopoverContent.displayName = 'PopoverContent';
