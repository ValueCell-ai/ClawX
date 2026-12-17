import * as React from 'react';

/** Nearest modal surface, used as the portal target for nested floating UI. */
export const FloatingContainerContext = React.createContext<HTMLElement | null>(null);
