const { transformIgnorePatterns } = require('jest-expo/jest-preset');

module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/tests/**/*.test.ts?(x)'],
  // The native Markdown lexer imports marked's ESM entry point.
  transformIgnorePatterns: transformIgnorePatterns.map(pattern =>
    pattern.replace('(?!(.pnpm|', '(?!(marked/|github-slugger/|.pnpm|')),
};
