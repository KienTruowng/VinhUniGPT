import { beforeAll, describe, expect, it } from 'vitest';

import type { i18n as I18n } from 'i18next';
import { setUiLanguage } from './uiLanguage';

let i18n: I18n;

beforeAll(async () => {
  localStorage.removeItem('vinhunigpt:language');
  localStorage.setItem('docsgpt-locale', 'undefined');
  Object.defineProperty(navigator, 'languages', {
    value: ['ru-RU', 'en-US'],
    configurable: true,
  });
  i18n = (await import('./i18n')).default;
});

describe('i18n language detection', () => {
  it('uses Vietnamese when the stored preference is invalid', () => {
    expect(i18n.resolvedLanguage).toBe('vi');
    expect(document.documentElement.lang).toBe('vi');
    expect(i18n.t('newChat')).toBe('Cuộc trò chuyện mới');
  });

  it('defaults to Vietnamese even when the browser prefers another language', async () => {
    localStorage.removeItem('docsgpt-locale');
    await i18n.changeLanguage();
    expect(i18n.resolvedLanguage).toBe('vi');
  });

  it.each(['en', 'en-US', 'en_GB'])(
    'opens in Vietnamese when an older build stored %s',
    async (legacy) => {
      localStorage.setItem('docsgpt-locale', legacy);
      await i18n.changeLanguage();
      expect(i18n.resolvedLanguage).toBe('vi');
      expect(localStorage.getItem('docsgpt-locale')).toBe(legacy);
    },
  );

  it('preserves a saved language preference', async () => {
    localStorage.setItem('docsgpt-locale', 'fr');
    await i18n.changeLanguage();
    expect(i18n.resolvedLanguage).toBe('fr');
  });

  it('keeps an explicit English choice made in the new settings', async () => {
    localStorage.setItem('docsgpt-locale', 'fr');
    await setUiLanguage(i18n, 'en');
    expect(localStorage.getItem('vinhunigpt:language')).toBe('en');
    await i18n.changeLanguage();
    expect(i18n.resolvedLanguage).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    localStorage.removeItem('vinhunigpt:language');
  });

  it('supports Traditional Chinese', async () => {
    await i18n.changeLanguage('zh-TW');
    expect(i18n.language).toBe('zh-TW');
  });

  it('reads the zhTW code older builds stored as zh-TW', () => {
    localStorage.setItem('docsgpt-locale', 'zhTW');
    const detector = i18n.services.languageDetector as {
      detect: () => string[];
    };
    expect(detector.detect()[0]).toBe('zh-TW');
  });

  it('reads stored Hong Kong, Macau and Hant variants as Traditional', () => {
    const detector = i18n.services.languageDetector as {
      detect: () => string[];
    };
    for (const code of ['zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW']) {
      localStorage.setItem('docsgpt-locale', code);
      expect(detector.detect()[0]).toBe('zh-TW');
    }
  });

  it('counts with the Chinese plural rule, which has no _one', async () => {
    await i18n.changeLanguage('zh-TW');
    expect(
      i18n.t('settings.connectors.parameters.fixedCount', {
        count: 1,
        formatted: '1',
      }),
    ).toBe('已固定 1 個');
  });

  it('picks Japanese for a Japanese browser', async () => {
    await i18n.changeLanguage('ja-JP');
    expect(i18n.language).toBe('ja');
  });

  it('reads the jp code older builds stored as ja', () => {
    localStorage.setItem('docsgpt-locale', 'jp');
    const detector = i18n.services.languageDetector as {
      detect: () => string[];
    };
    expect(detector.detect()[0]).toBe('ja');
  });

  it('counts with the Japanese plural rule, which has no _one', async () => {
    await i18n.changeLanguage('ja');
    expect(
      i18n.t('settings.connectors.parameters.fixedCount', {
        count: 1,
        formatted: '1',
      }),
    ).toBe('1 件固定');
  });

  it('accepts French and reduces a French region to it', async () => {
    await i18n.changeLanguage('fr-CA');
    expect(i18n.language).toBe('fr');
  });
});

describe('html lang', () => {
  it('follows the UI language as a BCP 47 tag', async () => {
    // A page that declares English while showing Spanish invites the
    // browser's translator, whose DOM rewrites crash React.
    await i18n.changeLanguage('de');
    expect(document.documentElement.lang).toBe('de');
    await i18n.changeLanguage('fr');
    expect(document.documentElement.lang).toBe('fr');
    await i18n.changeLanguage('zh-TW');
    expect(document.documentElement.lang).toBe('zh-TW');
    await i18n.changeLanguage('ja');
    expect(document.documentElement.lang).toBe('ja');
  });
});
