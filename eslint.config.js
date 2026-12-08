import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', '.claude', '.wrangler', '.tanstack', 'src/routeTree.gen.ts', 'worker-configuration.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: { '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/server/social/tokens.ts', 'src/server/db/client.ts', 'src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXOpeningElement[name.name='select']",
          message: 'Use Picker from src/components/ui.tsx, not a native <select> (AGENTS.md, Design: Shape).',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^#/server/db/schema$|/schema$)',
              importNames: ['connectionToken'],
              message: 'Sealed tokens are read and written only in src/server/social/tokens.ts.',
            },
            {
              regex: '(^#/server/social/seal$|^\\./seal$)',
              importNames: ['open'],
              message: 'Open sealed tokens only in src/server/social/tokens.ts.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/routes/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}', 'src/lib/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(#/server/db/|drizzle-orm)',
              allowTypeImports: true,
              message:
                'Routes, components and lib are adapters. Query the database in an operation under src/server and call it (AGENTS.md, Architecture: headless-first).',
            },
          ],
        },
      ],
    },
  },
)
