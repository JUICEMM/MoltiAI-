// ESLint flat config (V2-M0). `npm run lint` must report 0 errors and 0 warnings.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      '.output/**',
      '.nitro/**',
      '.vercel/**',
      'dist/**',
      'coverage/**',
      'tmp/**',
      'evidence/**',
      'MoltiAI-/**',
      'public/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['server/**/*.{ts,mjs,js}', 'services/**/*.ts', 'scripts/**/*.{ts,mjs,js}', 'legacy-api/**/*.{mjs,js}', 'workflows/**/*.js', 'middleware.js', 'vite.config.mjs', 'eslint.config.js', 'tests/**/*.ts', 'vitest.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
);
