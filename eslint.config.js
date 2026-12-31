import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// ml-2, left-0, text-right, rounded-tl-lg and the like. left-1/2 stays: with -translate-x-1/2 it centers in both directions.
const SIDE = String.raw`/(^|[\s:!])-?((scroll-)?[mp][lr]-[\d[]|(left|right)-(?!1\u002f2)([\d[]|auto|full|px)|(text-(left|right)|border-[lr]|rounded-([lr]|[tb][lr]))(?![a-z]))/`
const physicalSides = [`Literal[value=${SIDE}]`, `TemplateElement[value.raw=${SIDE}]`].map((selector) => ({
  selector,
  message: 'Use the logical class, which follows the language’s direction: ms-, pe-, start-, text-end, rounded-ss- … Put dir="ltr" on a picture that must not mirror (AGENTS.md, Languages).',
}))

const restrictedSyntax = [
  {
    selector: "JSXOpeningElement[name.name='select']",
    message: 'Use Picker from src/components/ui.tsx, not a native <select> (AGENTS.md, Design: Shape).',
  },
  ...['Literal[value=/api\\.cloudflare\\.com|cloudflarestorage\\.com/]', 'TemplateElement[value.raw=/api\\.cloudflare\\.com|cloudflarestorage\\.com/]'].map((selector) => ({
    selector,
    message: 'The app reaches Cloudflare only through bindings, never the Cloudflare or R2 S3 API with a token (AGENTS.md, Cloudflare: one token).',
  })),
  {
    selector: "CallExpression[callee.property.name='run'][callee.object.property.name='AI']",
    message: 'Call runModel in src/server/carousel/ai.ts: calls to the AI binding that run at once share their options.',
  },
  ...physicalSides,
]

const brandCreator = {
  selector: "MemberExpression[property.name='ownerUserId']",
  message: 'A brand has members: check with requireBrand, requireManager or memberOf in src/server/brands.ts. ownerUserId only says who made it (docs/design/team-membership.md).',
}

// Words a person reads or hears: two letters in a row, in JSX text or in one of these attributes, alone or picked by a condition. A key of a message ('common.save') isn't one.
const WORDS = '/^(?![a-z][A-Za-z]*[.][A-Za-z0-9]+$)[^]*[A-Za-zÀ-ÿ]{2}/'
const SENTENCE = '/^[A-ZÀ-Þ][^ ]* [a-zß-ÿ]/'
const SPOKEN = '/^(aria-label|aria-description|aria-roledescription|aria-valuetext|alt|title|placeholder|label|hint|subtitle|description|detail)$/'
const hardcodedCopy = [
  ...[
    `JSXText[value=${WORDS}]`,
    `JSXAttribute[name.name=${SPOKEN}] > Literal[value=${WORDS}]`,
    `JSXAttribute[name.name=${SPOKEN}] > JSXExpressionContainer > :matches(Literal[value=${WORDS}], TemplateLiteral:has(TemplateElement[value.raw=${WORDS}]))`,
    `JSXAttribute[name.name=${SPOKEN}] > JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression) > :matches(Literal[value=${WORDS}], TemplateLiteral:has(TemplateElement[value.raw=${WORDS}]))`,
    `:matches(JSXElement, JSXFragment) > JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression) > :matches(Literal[value=${WORDS}], TemplateLiteral:has(TemplateElement[value.raw=${WORDS}]))`,
    `:matches(JSXElement, JSXFragment) > JSXExpressionContainer > TemplateLiteral:has(TemplateElement[value.raw=${WORDS}])`,
    `Property[key.name=/^(title|label|hint|detail|description|placeholder|message)$/] > Literal.value[value=${WORDS}]`,
    // A sentence anywhere else, such as a table from an error code to its words: a capital, then a lowercase word. Not an
    // error for developers, nor the `text` of a slide's layer.
    `Literal[value=${SENTENCE}]:not(NewExpression[callee.name=/Error$/] > Literal, Property[key.name='text'] > Literal)`,
    `TemplateElement[value.raw=${SENTENCE}]`,
  ].map((selector) => ({
    selector,
    message: "Put this text in src/i18n/locales and write it with t() from useI18n(). A name that is the same in every language goes in as {'TikTok'} (AGENTS.md, Languages).",
  })),
  {
    selector: ":matches(NewExpression[callee.object.name='Intl'], CallExpression[callee.property.name=/^toLocale/]) > Literal:first-child[value=/^en/]",
    message: 'Format with the locale from useI18n(), so dates and numbers match the language of the page.',
  },
  {
    selector: "NewExpression[callee.object.name='Intl'][callee.property.name='ListFormat']",
    message: 'Join names with list() from useI18n(), which keeps them in order in right-to-left languages (AGENTS.md, Languages).',
  },
]

export default tseslint.config(
  { ignores: ['dist', '.claude', '.wrangler', '.tanstack', 'src/routeTree.gen.ts', 'worker-configuration.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: { '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }] },
  },
  // French sets a no-break space before : ; ! and ?, also in a text that has the product's name.
  { files: ['src/i18n/locales/**/*.ts'], rules: { 'no-irregular-whitespace': ['error', { skipTemplates: true }] } },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/server/social/tokens.ts', 'src/server/db/client.ts', 'src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...restrictedSyntax, brandCreator],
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
  { files: ['src/server/brands.ts', 'src/server/db/schema.ts'], rules: { 'no-restricted-syntax': ['error', ...restrictedSyntax] } },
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
  {
    files: ['src/router.tsx', 'src/routes/**/*.tsx', 'src/components/**/*.tsx'],
    // English on purpose: the legal texts and a developer's page.
    ignores: ['src/routes/{privacy,terms,dev.mascot}.tsx', 'src/components/legal.tsx'],
    rules: { 'no-restricted-syntax': ['error', ...restrictedSyntax, ...hardcodedCopy] },
  },
)
