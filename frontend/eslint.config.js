import tseslint from 'typescript-eslint';

const layers = ['types', 'utils', 'services', 'hooks', 'components', 'features', 'app'];
const features = ['auth', 'dashboard', 'scheduling', 'gate', 'coordination', 'reports', 'admin'];

// A layer may import only layers to its left (types < utils < services < hooks < components < features < app).
const pat = (names) => names.flatMap((n) => [`@/${n}`, `@/${n}/**`, `**/../${n}`, `**/../${n}/**`]);
const ladder = layers.slice(0, -1).map((l, i) => ({
  files: [`src/${l}/**/*.{ts,tsx}`],
  rules: {
    'no-restricted-imports': ['error', { patterns: [{ group: pat(layers.slice(i + 1)), message: `${l} must not import a layer to its right` }] }],
  },
}));

// Features never import other features.
const featureRules = features.map((f) => ({
  files: [`src/features/${f}/**/*.{ts,tsx}`],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [{
        group: features.filter((o) => o !== f).flatMap((o) => [`@/features/${o}`, `@/features/${o}/**`, `**/features/${o}`, `**/features/${o}/**`]),
        message: 'features never import other features',
      }],
    }],
  },
}));

export default tseslint.config(
  { ignores: ['dist/**', '.vite/**', 'dev-dist/**', 'node_modules/**', 'coverage/**', 'playwright-report/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Use services/apiClient.ts' }],
      'no-restricted-syntax': ['error',
        { selector: "CallExpression[callee.property.name='toLocaleString'][arguments.length=0]", message: 'Format times via utils/time with timeZone Asia/Kolkata.' },
      ],
    },
  },
  ...ladder,
  ...featureRules,
  { files: ['src/services/apiClient.ts'], rules: { 'no-restricted-globals': 'off' } },
  { files: ['src/{types,services,hooks}/**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': 'error' } },
  { files: ['**/*.test.{ts,tsx}', 'tests/**'], rules: { 'no-restricted-globals': 'off', 'no-restricted-syntax': 'off' } },
);
