import {
  allowedUniversityMode,
  type UniversityModelAvailability,
} from './universityModels';

const available: UniversityModelAvailability = {
  default_mode: 'auto',
  user_selection: true,
  qwen: { model: 'local', status: 'ready' },
  gemini: { model: 'cloud', status: 'ready', accepted_for_auto: true },
};

describe('allowedUniversityMode', () => {
  it.each(['auto', 'qwen', 'gemini'])(
    'restores the available %s selection',
    (mode) => {
      expect(allowedUniversityMode(mode, available)).toBe(mode);
    },
  );

  it('drops a cloud selection after consent or access is revoked', () => {
    expect(
      allowedUniversityMode('gemini', {
        ...available,
        gemini: { ...available.gemini, status: 'accessRevoked' },
      }),
    ).toBeUndefined();
  });

  it('honors locked routing and rejects invalid saved values', () => {
    expect(
      allowedUniversityMode('qwen', { ...available, user_selection: false }),
    ).toBeUndefined();
    expect(allowedUniversityMode('unknown', available)).toBeUndefined();
  });
});
