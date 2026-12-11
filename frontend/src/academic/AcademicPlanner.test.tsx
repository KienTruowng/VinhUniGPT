import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { selectToken } from '@/preferences/preferenceSlice';

import AcademicPlanner from './AcademicPlanner';

const fixture = vi.hoisted(() => ({ get: vi.fn(), token: 'student-a' }));
vi.mock('@/api/client', () => ({ default: { get: fixture.get } }));
vi.mock('react-redux', () => ({
  useSelector: (selector: unknown) =>
    selector === selectToken ? fixture.token : 'student',
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('AcademicPlanner', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    fixture.token = 'student-a';
    fixture.get.mockReset();
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(() => act(() => root.unmount()));

  const response = {
    ok: true,
    json: async () => ({
      revision: 1,
      record: { major: 'Student A profile', courses: [] },
      summary: {
        rule_applies: true,
        source: {
          url: 'https://example.test/regulation.pdf',
          document: '3596',
        },
        warnings: [],
        graduation: {
          credits: true,
          required_courses: null,
          reference: 'Điều 14 khoản 1',
        },
        second_program: {
          progress: true,
          year: true,
          branch_a: false,
          branch_b: true,
          reference: 'Điều 16 khoản 3',
        },
      },
    }),
  };

  it('shows both GPA branches and distinguishes missing graduation checks', async () => {
    fixture.get.mockResolvedValue(response);
    await act(async () => root.render(<AcademicPlanner />));
    expect(container.textContent).toContain(
      'academicPlanner.branch_a · academicPlanner.no',
    );
    expect(container.textContent).toContain(
      'academicPlanner.branch_b · academicPlanner.yes',
    );
    expect(container.textContent).toContain(
      'academicPlanner.required_credits · academicPlanner.yes',
    );
    expect(container.textContent).toContain(
      'academicPlanner.required_courses · academicPlanner.unknown',
    );
    expect(container.textContent).toContain(
      'academicPlanner.second_program_admission_met',
    );
  });

  it('clears the previous student before the new session has loaded', async () => {
    fixture.get
      .mockResolvedValueOnce(response)
      .mockImplementation(() => new Promise(() => {}));
    await act(async () => root.render(<AcademicPlanner />));
    expect(
      container.querySelector('input[value="Student A profile"]'),
    ).toBeTruthy();
    fixture.token = 'student-b';
    await act(async () => root.render(<AcademicPlanner />));
    expect(
      container.querySelector('input[value="Student A profile"]'),
    ).toBeNull();
    expect(container.textContent).toContain('academicPlanner.loading');
  });
});
