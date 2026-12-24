import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MainLayout } from '@/components/layout/MainLayout';

vi.mock('@/components/layout/Sidebar', () => ({
  Sidebar: () => <aside data-testid="sidebar" />,
}));

vi.mock('@/components/layout/TitleBar', () => ({
  TitleBar: () => <div data-testid="titlebar" />,
}));

describe('MainLayout platform layout', () => {
  it('uses a left/right shell on macOS with a top drag strip over content', () => {
    window.electron.platform = 'darwin';

    render(<MainLayout />);

    expect(screen.getByTestId('main-layout')).toHaveClass('flex-row');
    expect(screen.getByTestId('main-content')).toHaveClass('relative');
    expect(screen.getByTestId('mac-main-drag-region')).toHaveClass('drag-region');
  });

  it('keeps the Windows title bar above the content and outside the full-height sidebar', () => {
    window.electron.platform = 'win32';

    render(<MainLayout />);

    const content = screen.getByTestId('main-content');
    expect(content.previousElementSibling).toBe(screen.getByTestId('titlebar'));
    expect(content.parentElement).not.toContainElement(screen.getByTestId('sidebar'));
    expect(content).not.toHaveClass('border-t');
    expect(screen.queryByTestId('mac-main-drag-region')).not.toBeInTheDocument();
  });
});
