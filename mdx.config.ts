import mdx from '@mdx-js/rollup'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import { LOCALES, type Locale } from './src/i18n/config.ts'
import { keepSizes } from './src/i18n/sizes.ts'
import { remarkBlogHeadings } from './src/lib/blog-headings.ts'

/** Compiles blog posts (content/blog/*.mdx and their translations, content/blog/<slug>/<lang>.mdx) to React components, for vite.config.ts and vitest.config.ts. */
export function blogMdx() {
  const plugin = mdx({ remarkPlugins: [remarkFrontmatter, remarkGfm, remarkBlogHeadings] })
  return {
    ...plugin,
    // Before React, so it sees the JSX.
    enforce: 'pre' as const,
    // Leave ids with a query alone: src/lib/blog.ts reads the same files with ?raw, and the plugin ignores queries.
    transform(code: string, id: string) {
      if (id.includes('?')) return undefined
      const lang = /\/([^/]+)\.mdx$/.exec(id)?.[1] ?? ''
      return plugin.transform.call(this, lang in LOCALES ? keepSizes(code, lang as Locale) : code, id)
    },
  }
}
