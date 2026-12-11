import { act } from 'react';
import { createRoot } from 'react-dom/client';

import type { LibrarySource } from './libraryTypes';
import RegulationTools from './RegulationTools';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/api/client', () => ({ default: { post } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/hooks', () => ({
  useMediaQuery: () => ({ isMobile: false, isDesktop: true }),
}));
vi.mock('@/conversation/CitationReader', async () => {
  const { PanelHeader } = await import('@/components/ui/side-panel');
  return {
    default: ({ source }: { source: { title: string } }) => (
      <PanelHeader title={source.title} />
    ),
  };
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('opens an outline citation in the side panel required by its reader', async () => {
  const source: LibrarySource = {
    id: 'regulation-id',
    name: 'Sample regulation',
    scope: 'public',
    metadata: {},
    status: 'ready',
    retriever: null,
    pdfs: [],
  };
  post.mockResolvedValue({
    ok: true,
    json: async () => ({
      documents: [
        {
          source_id: source.id,
          applicability: 'in_force',
          catalog: {},
          total_provisions: 1,
          provisions: [
            {
              evidence: [
                { source_id: source.id, chunk_key: 'a', text: 'Clause text' },
              ],
            },
          ],
        },
      ],
    }),
  });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const click = async (text: string) =>
    act(async () => {
      const button = [...container.querySelectorAll('button')].find(
        (element) => element.textContent === text,
      );
      expect(button).toBeDefined();
      button?.click();
    });
  try {
    await act(async () => {
      root.render(<RegulationTools selected={[source]} token="test" />);
    });
    await click('regulationTools.outline');
    await click('regulationTools.citation 1');
    expect(
      document.body.querySelector('[role="dialog"] [data-slot="panel-header"]')
        ?.textContent,
    ).toContain(source.name);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
