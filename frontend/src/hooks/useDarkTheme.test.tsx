import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDarkTheme } from './index';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('useDarkTheme', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.setItem('selectedTheme', 'Light');
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addListener: () => {},
      removeListener: () => {},
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('updates every consumer when one of them toggles the theme', async () => {
    let toggle: (() => void) | undefined;
    let logoIsDark: boolean | undefined;

    function Settings() {
      const [, toggleTheme] = useDarkTheme();
      toggle = toggleTheme;
      return null;
    }
    function Logo() {
      [logoIsDark] = useDarkTheme();
      return null;
    }

    const root = createRoot(container);
    await act(async () => {
      root.render(
        <>
          <Settings />
          <Logo />
        </>,
      );
    });
    expect(logoIsDark).toBe(false);

    await act(async () => toggle?.());
    expect(logoIsDark).toBe(true);

    await act(async () => toggle?.());
    expect(logoIsDark).toBe(false);

    await act(async () => root.unmount());
  });

  it('follows system changes when System is selected again', async () => {
    const listeners = new Set<(event: { matches: boolean }) => void>();
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: (
        _: string,
        listener: (event: { matches: boolean }) => void,
      ) => listeners.add(listener),
      removeEventListener: (
        _: string,
        listener: (event: { matches: boolean }) => void,
      ) => listeners.delete(listener),
    }));
    let theme: ReturnType<typeof useDarkTheme>;
    function Settings() {
      theme = useDarkTheme();
      return null;
    }
    const root = createRoot(container);
    await act(async () => root.render(<Settings />));
    await act(async () => {
      for (const listener of listeners) listener({ matches: true });
    });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await act(async () => theme[4]('System'));
    expect(localStorage.getItem('selectedTheme')).toBeNull();
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await act(async () => {
      for (const listener of listeners) listener({ matches: false });
    });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    await act(async () => root.unmount());
  });

  it('resets both Safari bars once per theme change, not on load', async () => {
    const strips = (edge: 'top' | 'bottom') =>
      document.querySelectorAll(`[data-slot="${edge}-tint-reset"]`).length;
    let toggle: (() => void) | undefined;

    function Settings() {
      const [, toggleTheme] = useDarkTheme();
      toggle = toggleTheme;
      return null;
    }
    function Logo() {
      useDarkTheme();
      return null;
    }

    const root = createRoot(container);
    await act(async () => {
      root.render(
        <>
          <Settings />
          <Logo />
        </>,
      );
    });
    expect(strips('bottom')).toBe(0);
    expect(strips('top')).toBe(0);

    // Both consumers apply the new theme; one strip is enough.
    await act(async () => toggle?.());
    expect(strips('bottom')).toBe(1);
    expect(strips('top')).toBe(1);

    await act(async () => root.unmount());
  });

  it('remembers the last manual selection while following the system across a reload', async () => {
    let current!: ReturnType<typeof useDarkTheme>;
    function Settings() {
      current = useDarkTheme();
      return null;
    }
    let root = createRoot(container);
    await act(async () => root.render(<Settings />));
    await act(async () => current[4]('Dark'));
    await act(async () => current[4]('System'));
    expect(current[0]).toBe(false);
    await act(async () => root.unmount());

    root = createRoot(container);
    await act(async () => root.render(<Settings />));
    expect(current[3]).toBe('System');
    expect(current[5]).toBe('Dark');
    await act(async () => current[4](current[5]));
    expect(current[0]).toBe(true);
    await act(async () => root.unmount());
  });
});
