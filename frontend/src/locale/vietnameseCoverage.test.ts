import { describe, expect, it } from 'vitest';

import en from './en.json';
import vi from './vi.json';

type Tree = { [key: string]: string | Tree };

function strings(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[prefix + key, value] as [string, string]]
      : strings(value, `${prefix}${key}.`),
  );
}

const placeholders = (text: string) =>
  (
    text.match(
      /\{\{[^{}]+\}\}|\$t\([^)]+\)|<\/?(?:[A-Za-z][\w-]*|\d+)(?:\s+[^<>]*)?\s*\/?>/g,
    ) ?? []
  ).sort();

describe('Vietnamese interface catalogue', () => {
  it('covers every shipped English UI key and preserves its interpolation slots', () => {
    const vietnamese = new Map(strings(vi));
    const problems: string[] = [];
    for (const [key, original] of strings(en)) {
      const localized = vietnamese.get(key);
      if (localized === undefined || (original.trim() && !localized.trim())) {
        problems.push(`${key} is missing`);
      } else if (
        placeholders(original).join('|') !== placeholders(localized).join('|')
      ) {
        problems.push(`${key} has different placeholders`);
      }
    }
    expect(problems).toEqual([]);
  });
});
