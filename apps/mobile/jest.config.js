/**
 * React Native component tests (ADR 0004, phase 04; owner decision 41, D2): Jest with the Expo
 * preset and React Native Testing Library. Vitest stays the runner for everything else; this one
 * only renders the app's screens. pnpm keeps packages under node_modules/.pnpm, so the preset's
 * transform allow-list is widened to reach React Native and Expo there.
 */
module.exports = {
  preset: 'jest-expo',
  setupFiles: ['<rootDir>/test/component/setup.ts'],
  testMatch: ['<rootDir>/test/component/**/*.test.tsx'],
  transformIgnorePatterns: [
    'node_modules/(?!(\\.pnpm/[^/]+/node_modules/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@testing-library|qrcode-generator|test-renderer))',
    'node_modules/\\.pnpm/(?!(react-native|@react-native|expo|@expo|@testing-library|qrcode-generator|test-renderer)[^/]*/)',
  ],
};
