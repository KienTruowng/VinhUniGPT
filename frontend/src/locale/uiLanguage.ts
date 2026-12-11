import type { i18n } from 'i18next';

export const DEFAULT_LANGUAGE = 'vi';
export const SUPPORTED_LANGUAGES = [
  'vi',
  'en',
  'es',
  'fr',
  'ja',
  'zh',
  'zh-TW',
  'ru',
  'de',
];
const LEGACY_LANGUAGE_KEY = 'docsgpt-locale';
const LANGUAGE_CHOICE_KEY = 'vinhunigpt:language';

function toAppLanguage(value: string | null): string | undefined {
  const tag = value?.trim().toLowerCase().replaceAll('_', '-');
  if (!tag) return undefined;
  if (tag === 'jp') return 'ja';
  if (tag === 'zhtw' || /^zh-(hant|hk|mo|tw)(?:-|$)/.test(tag)) return 'zh-TW';
  if (!/^[a-z]{2}(?:-[a-z0-9]+)*$/.test(tag)) return undefined;
  const language = tag.split('-')[0];
  return SUPPORTED_LANGUAGES.includes(language) ? language : undefined;
}

export function preferredLanguage(): string {
  try {
    const choice = toAppLanguage(
      window.localStorage.getItem(LANGUAGE_CHOICE_KEY),
    );
    if (choice) return choice;
    // Older builds cached inferred languages and deliberate choices under one key.
    const legacy = toAppLanguage(
      window.localStorage.getItem(LEGACY_LANGUAGE_KEY),
    );
    if (legacy && legacy !== 'en') return legacy;
  } catch {
    // Use Vietnamese when site storage is blocked.
  }
  return DEFAULT_LANGUAGE;
}

export function setUiLanguage(
  i18n: Pick<i18n, 'changeLanguage'>,
  value: string,
) {
  const language = toAppLanguage(value);
  if (!language) return;
  try {
    window.localStorage.setItem(LANGUAGE_CHOICE_KEY, language);
  } catch {
    // The current page can still use the selected language.
  }
  return i18n.changeLanguage(language);
}
