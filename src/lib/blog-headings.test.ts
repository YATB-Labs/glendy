import { evaluate } from '@mdx-js/mdx'
import { renderToString } from 'react-dom/server'
import * as runtime from 'react/jsx-runtime'
import { describe, expect, it } from 'vitest'
import { remarkBlogHeadings, type TocEntry } from './blog-headings'

const compile = async (mdx: string) => {
  const { default: Post, toc } = (await evaluate(mdx, { ...runtime, remarkPlugins: [remarkBlogHeadings] })) as unknown as { default: () => unknown; toc: TocEntry[] }
  return { html: renderToString(runtime.jsx(Post as never, {})), toc }
}

describe('remarkBlogHeadings', () => {
  it('ids every heading, renders # as h2, and exports the h2 and h3 as toc', async () => {
    const { html, toc } = await compile('# Top\n\n## Why it works\n\n### Why it works\n\n#### Deeper\n\n```\n## not a heading\n```')
    expect(html).toBe('<h2 id="top">Top</h2>\n<h2 id="why-it-works">Why it works</h2>\n<h3 id="why-it-works-2">Why it works</h3>\n<h4 id="deeper">Deeper</h4>\n<pre><code>## not a heading\n</code></pre>')
    expect(toc).toEqual([
      { id: 'top', text: 'Top', depth: 2 },
      { id: 'why-it-works', text: 'Why it works', depth: 2 },
      { id: 'why-it-works-2', text: 'Why it works', depth: 3 },
    ])
  })

  it('uses the heading text without its Markdown for the id and the toc', async () => {
    const { html, toc } = await compile('## Use **1080×1350** for `4:5`')
    expect(html).toContain('<h2 id="use-1080-1350-for-4-5">')
    expect(toc).toEqual([{ id: 'use-1080-1350-for-4-5', text: 'Use 1080×1350 for 4:5', depth: 2 }])
  })
})
