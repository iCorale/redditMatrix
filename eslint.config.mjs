import ts from '@typescript-eslint/eslint-plugin'
import parser from '@typescript-eslint/parser'
import stylistic from '@stylistic/eslint-plugin'
import svelte from 'eslint-plugin-svelte'

export default [
  {
    ignores: [
      'tests/browser/feed.test.mjs',
      'tests/partial.test.mjs',
      'tests/video-source.test.mjs'
    ]
  },
  ...svelte.configs.base,
  {
    files: ['**/*.{ts,svelte,mjs}'],
    plugins: { '@typescript-eslint': ts, '@stylistic': stylistic },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-debugger': 'error',
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
      'no-unreachable': 'error',
      'no-constant-binary-expression': 'error',
      'no-async-promise-executor': 'error',
      'no-promise-executor-return': ['error', { allowVoid: true }],
      'no-unsafe-finally': 'error',
      'no-fallthrough': 'error',
      'no-loss-of-precision': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { args: 'after-used', argsIgnorePattern: '^_' }
      ],
      '@stylistic/no-trailing-spaces': 'error',
      '@stylistic/eol-last': ['error', 'always'],
      '@stylistic/no-multiple-empty-lines': ['error', { max: 2, maxEOF: 0 }]
    }
  },
  { files: ['**/*.ts'], languageOptions: { parser } },
  {
    files: ['**/*.svelte'],
    languageOptions: { parserOptions: { parser } },
    rules: {
      'svelte/no-at-html-tags': 'error',
      'svelte/valid-compile': 'error',
      'svelte/no-reactive-reassign': 'error'
    }
  }
]
