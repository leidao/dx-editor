import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'

const typed = ['**/*.{ts,tsx}']
export default [
  { ignores: ['docs/**', 'dist/**', 'dist-ssr/**', 'playwright-report/**', 'test-results/**'] },
  js.configs.recommended,
  { files: ['src/**/*.{ts,tsx,js,mjs}'], languageOptions: { globals: globals.browser } },
  { files: ['*.{js,ts}', '**/*.mjs', 'e2e/**/*.ts'], languageOptions: { globals: globals.node } },
  ...tseslint.configs.recommended.map(config => ({ ...config, files: typed })),
  {
    files: typed,
    languageOptions: {
      parserOptions: {
        warnOnUnsupportedTypeScriptVersion: false
      }
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      'prefer-const': ['error', { ignoreReadBeforeAssign: true }],
      '@typescript-eslint/no-explicit-any': 'off',
      'no-case-declarations': 'off',
      'no-irregular-whitespace': 'off'
    }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': hooks },
    rules: hooks.configs.recommended.rules
  }
]
