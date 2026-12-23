import js from '@eslint/js';
import babelParser from '@babel/eslint-parser';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

/**
 * ESLint flat config (ESLint 10).
 *
 * Uses @babel/eslint-parser instead of typescript-eslint because this project
 * uses TypeScript 7.0.2 (native compiler without the legacy JS compiler API
 * required by typescript-eslint <6.1.0 peer constraints).
 *
 * Type-checking and undefined-symbol checks are enforced by `npm run typecheck`
 * (`tsc --noEmit`). Rules that produce false positives on TypeScript-only
 * syntax (such as `no-undef` on type annotations and `no-redeclare` on
 * overloads/merged declarations) are delegated to TypeScript.
 */
export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      '.agents/**',
      '.aistudio/**',
      '.github/**',
      'public/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    languageOptions: {
      parser: babelParser,
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          babelrc: false,
          configFile: false,
          parserOpts: {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
          },
        },
      },
    },
    rules: {
      // Handled accurately by `tsc --noEmit` (TypeScript 7.0.2).
      'no-undef': 'off',
      'no-redeclare': 'off',
      'no-unused-vars': 'off',
      'no-dupe-class-members': 'off',
    },
  },
  {
    files: ['src/**/*.{tsx,jsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
];
