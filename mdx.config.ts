import mdx from '@mdx-js/rollup'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import { remarkBlogHeadings } from './src/lib/blog-headings.ts'

/** Compiles blog posts (content/blog/*.mdx) to React components, for vite.config.ts and vitest.config.ts. */
export function blogMdx() {
  const plugin = mdx({ remarkPlugins: [remarkFrontmatter, remarkGfm, remarkBlogHeadings] })
  return {
    ...plugin,
    // Before React, so it sees the JSX.
    enforce: 'pre' as const,
    // Leave ids with a query alone: src/lib/blog.ts reads the same files with ?raw, and the plugin ignores queries.
    transform(code: string, id: string) {
      return id.includes('?') ? undefined : plugin.transform.call(this, code, id)
    },
  }
}
