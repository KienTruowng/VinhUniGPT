import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dispatch = vi.fn();
vi.mock('react-redux', () => ({
  useSelector: () => [],
  useDispatch: () => dispatch,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { changeLanguage: () => undefined, language: 'en' },
  }),
}));
vi.mock('../hooks', () => ({
  useDarkTheme: () => [false, () => undefined],
}));
vi.mock('../components/PageToolbar', () => ({ default: () => null }));
vi.mock('./TaskModelSection', () => ({
  default: () => <h2>settings.general.sections.models</h2>,
}));

import General from './General';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  dispatch.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('General danger zone', () => {
  it('is the tinted card with the header inside and one field pill', async () => {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <General />
        </MemoryRouter>,
      ),
    );
    const button = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'settings.general.deleteAllLabel',
    )!;
    expect(button.dataset.variant).toBe('destructive-outline');
    expect(button.dataset.size).toBe('field');
    expect(button.dataset.shape).toBe('pill');
    const card = button.closest<HTMLElement>('[data-slot="card"]')!;
    expect(card.dataset.tone).toBe('destructive');
    expect(card.dataset.padding).toBe('lg');
    const header = card.querySelector('[data-slot="section-header"]')!;
    expect(header.querySelector('h2')?.textContent).toBe(
      'settings.general.sections.dangerZone',
    );
    // It names the workspace whose chats it deletes.
    expect(header.textContent).toContain(
      'settings.general.deleteAllInWorkspace',
    );
    // No SettingRow left inside the zone.
    expect(card.querySelector('[data-slot="setting-row"]')).toBeNull();
    await act(async () => button.click());
    expect(dispatch).toHaveBeenCalled();
  });
});

describe('General sections', () => {
  // The chat prompt is picked on the Prompts page now.
  it('has Appearance, Models and the danger zone, and no Chat section', async () => {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <General />
        </MemoryRouter>,
      ),
    );
    const headings = Array.from(container.querySelectorAll('h2')).map(
      (h) => h.textContent,
    );
    expect(headings).toEqual([
      'settings.general.sections.appearance',
      'settings.general.sections.models',
      'brand.name',
      'settings.general.sections.dangerZone',
    ]);
    expect(container.textContent).not.toContain('settings.general.prompt');
    expect(container.textContent).not.toContain(
      'brand.attribution.description',
    );
    expect(container.querySelector('a[href="/settings/legal"]')).toBeNull();
    expect(
      container.querySelector('a[href="/licenses/docsgpt.txt"]'),
    ).toBeNull();
  });
});
