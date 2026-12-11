import i18n, { type BackendModule } from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';

import { intlLocale } from '../utils/dateTimeUtils';

import en from './en.json';
import {
  DEFAULT_LANGUAGE,
  preferredLanguage,
  SUPPORTED_LANGUAGES,
} from './uiLanguage';
import vi from './vi.json';

const localeLoaders = new Map<string, () => Promise<{ default: object }>>([
  ['de', () => import('./de.json')],
  ['es', () => import('./es.json')],
  ['fr', () => import('./fr.json')],
  ['ja', () => import('./jp.json')],
  ['ru', () => import('./ru.json')],
  ['zh', () => import('./zh.json')],
  ['zh-TW', () => import('./zh-TW.json')],
]);

const optionalLocaleBackend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, _namespace, callback) {
    const load = localeLoaders.get(language);
    if (!load) {
      callback(null, false);
      return;
    }
    load().then(
      (messages) => callback(null, messages.default),
      (error: Error) => callback(error, false),
    );
  },
};

const languageDetector = new LanguageDetector();
languageDetector.addDetector({
  name: 'vinhUniPreference',
  lookup: preferredLanguage,
});

i18n
  .use(languageDetector)
  .use(optionalLocaleBackend)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      vi: { translation: vi },
    },
    partialBundledLanguages: true,
    fallbackLng: { vi: [], default: ['en', DEFAULT_LANGUAGE] },
    supportedLngs: SUPPORTED_LANGUAGES,
    detection: { order: ['vinhUniPreference'], caches: [] },
  });

const syncHtmlLang = (language: string) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = intlLocale(language);
  }
};
i18n.on('languageChanged', syncHtmlLang);
syncHtmlLang(i18n.resolvedLanguage ?? DEFAULT_LANGUAGE);

export default i18n;
