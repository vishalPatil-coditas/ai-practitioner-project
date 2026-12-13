import tseslint from 'typescript-eslint';

// Time rule (Global Constraints): no new Date()/Date.now()/moment/dayjs outside common/time.
const timeBans = {
  'no-restricted-syntax': [
    'error',
    { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: 'Use the injected Clock (common/time).' },
    { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: 'Use the injected Clock (common/time).' },
  ],
  'no-restricted-imports': ['error', { paths: [
    { name: 'moment', message: 'Use common/time.' },
    { name: 'dayjs', message: 'Use common/time.' },
  ] }],
};

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**'] },
  ...tseslint.configs.recommended,
  { files: ['src/**/*.ts'], rules: timeBans },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/config/**', 'src/main.ts', 'src/database/seeds/**', '**/*.spec.ts'],
    rules: { 'no-restricted-properties': ['error', { object: 'process', property: 'env', message: 'Read configuration through AppConfig (config/).' }] },
  },
  { files: ['src/common/time/**', '**/*.spec.ts', 'test/**'], rules: { 'no-restricted-syntax': 'off', 'no-restricted-imports': 'off' } },
);
