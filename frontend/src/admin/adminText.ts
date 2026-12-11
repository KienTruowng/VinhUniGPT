import i18next from 'i18next';

import en from '../locale/en.json';

const english = en.admin.copy as Record<string, string>;

/** Localizes admin labels used in render helpers as well as components. */
export function adminText(
  key: string,
  values: Record<string, string | number> = {},
): string {
  const fallback = english[key] ?? key;
  if (!i18next.isInitialized) {
    return fallback.replace(/\{\{(\w+)\}\}/g, (match, slot: string) =>
      String(values[slot] ?? match),
    );
  }
  return i18next.t(`admin.copy.${key}`, {
    defaultValue: fallback,
    replace: values,
    interpolation: { escapeValue: false },
  });
}
