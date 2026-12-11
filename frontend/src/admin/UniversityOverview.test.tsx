import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

import UniversityOverview from './UniversityOverview';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock('react-i18next', () => {
  const translate = (key: string) => key;
  return {
    useTranslation: () => ({
      t: translate,
      i18n: { resolvedLanguage: 'en' },
    }),
  };
});
vi.mock('../api/client', () => ({
  default: {
    get: async (url: string) => ({
      ok: true,
      json: async () => {
        if (url.includes('/users?')) return { users: [] };
        if (url.includes('/sources?')) return { sources: [] };
        return { accounts: 0, questions: 0, roles: {}, documents: {} };
      },
    }),
    post,
  },
}));
vi.mock('./UniversityLLMSettings', () => ({ default: () => null }));
vi.mock('./UniversityModelUsage', () => ({ default: () => null }));
vi.mock('../settings/UniversityProposalPanel', () => ({ default: () => null }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('UniversityOverview account feedback', () => {
  let element: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    post.mockReset();
    element = document.createElement('div');
    document.body.appendChild(element);
    root = createRoot(element);
  });

  afterEach(() => {
    act(() => root.unmount());
    element.remove();
  });

  it('announces a successful create and clears the notice on failure', async () => {
    post.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ message: 'Account already exists' }),
    });
    await act(async () =>
      root.render(
        <MemoryRouter>
          <UniversityOverview token="qa-token" />
        </MemoryRouter>,
      ),
    );

    const form = element.querySelector<HTMLInputElement>(
      'input[name="username"]',
    )!.form!;
    const submit = async () => {
      await act(async () => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });
    };
    await submit();
    expect(element.querySelector('[role="status"]')?.textContent).toBe(
      'admin.copy.account_created',
    );

    await submit();
    expect(element.querySelector('[role="status"]')?.textContent).toBe('');
    expect(element.querySelector('[role="alert"]')?.textContent).toBe(
      'Account already exists',
    );
  });
});
