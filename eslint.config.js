import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // Build output and everything the QA harness writes (Playwright reports
  // bundle their own minified JS; .gitignore does not apply to ESLint), plus
  // _archive/, an old reference copy of the app that is not built or run.
  globalIgnores(['dist', 'playwright-report', 'playwright-report-sr', 'test-results', 'tests/e2e/qa-output', 'tests/e2e-sr/logs', '_archive']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      // Core no-unused-vars does not see JSX use, so capitalized names
      // (components such as a destructured `Icon`) are exempt as variables
      // and as parameters.
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]', argsIgnorePattern: '^[A-Z_]' }],
    },
  },
])
