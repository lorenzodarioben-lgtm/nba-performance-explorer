import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      'backend/build/**',
      'frontend/build/**',
      'backend/build-5d/**',
      '**/coverage/**',
      '**/node_modules/**',
      'test-results/**',
      'ml/work/**',
      'ml/env/**',
      'ml/.venv/**',
      'scorefast/public/**',
      'scorefast/built/**',
      'scorefast/.wrangler/**',
      'daycheck.cjs',
      'calendarcheck.cjs',
      'e2e/.artifacts/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['scorefast/start.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        __DAY_RANGE__: 'readonly',
        __ROUTE_FILES__: 'readonly',
      },
    },
  },
  ...tseslint.configs.recommended,
  {
    files: ['scorefast/preview.mjs', 'scripts/build-edge-data.mjs'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
  {
    files: ['scorefast/preview.mjs'],
    languageOptions: { globals: { caches: 'readonly' } },
  },
  {
    files: ['frontend/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  {
    files: ['frontend/src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        {
          allowConstantExport: true,
        },
      ],
    },
  },
  {
    files: ['frontend/src/**/*.{ts,tsx}'],
    ignores: ['frontend/src/routing/**', '**/*.test.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react-router',
              importNames: ['useSearchParams'],
              message:
                'Use routing/useSearchParams, which keeps quick successive changes.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'scripts/**/*.mjs',
      'ml/**/*.{ts,mjs}',
      'portable/**/*.mjs',
      'scorefast/**/*.mjs',
    ],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['backend/**/*.ts', 'packages/contracts/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
);
