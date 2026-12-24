import { existsSync, readFileSync } from 'node:fs'
import type { Heading, Root, RootContent } from 'mdast'
import { toString } from 'mdast-util-to-string'

export type TocEntry = { id: string; text: string; depth: 2 | 3 }

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'section'

const headingsIn = (node: Root | RootContent): Heading[] => (node.type === 'heading' ? [node] : 'children' in node ? node.children.flatMap(headingsIn) : [])

/** An id per heading, de-duplicated with -2, -3. */
function idsOf(headings: Heading[]) {
  const ids = new Set<string>()
  for (const heading of headings) {
    const base = slugify(toString(heading))
    let id = base
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`
    ids.add(id)
  }
  return [...ids]
}

/** The English post that content/blog/<slug>/<lang>.mdx translates, or null for a post in English. */
function englishOf(path = '') {
  const english = path.replace(/\/[^/]+\.mdx$/, '.mdx')
  return english !== path && existsSync(english) ? readFileSync(english, 'utf8') : null
}

/**
 * Compile-time remark plugin for blog posts (mdx.config.ts). Gives each heading an id, turns `#` into h2 so the post title
 * stays the page's only h1, and exports the h2 and h3 as `toc` from the compiled module, so the table of contents links to
 * exactly the ids the page renders and the Worker needs no Markdown parser. A translation's headings take the English
 * post's ids, in order, so a link to a section works in every language.
 */
export function remarkBlogHeadings(this: { parse: (text: string) => unknown }) {
  return (tree: Root, file: { path?: string }) => {
    const headings = headingsIn(tree)
    const english = englishOf(file.path)
    const englishIds = english ? idsOf(headingsIn(this.parse(english) as Root)) : []
    // An outdated translation can have other headings than the English of today. Its own ids are unique then.
    const ids = englishIds.length === headings.length ? englishIds : idsOf(headings)
    const toc: TocEntry[] = []
    headings.forEach((node, i) => {
      node.depth = Math.max(node.depth, 2) as Heading['depth']
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id: ids[i] } }
      if (node.depth <= 3) toc.push({ id: ids[i], text: toString(node), depth: node.depth as 2 | 3 })
    })
    // `export const toc = JSON.parse("…")`, written as the estree MDX compiles ESM from.
    const init = { type: 'CallExpression', optional: false, callee: { type: 'MemberExpression', computed: false, optional: false, object: { type: 'Identifier', name: 'JSON' }, property: { type: 'Identifier', name: 'parse' } }, arguments: [{ type: 'Literal', value: JSON.stringify(toc) }] }
    const declaration = { type: 'VariableDeclaration', kind: 'const', declarations: [{ type: 'VariableDeclarator', id: { type: 'Identifier', name: 'toc' }, init }] }
    const estree = { type: 'Program', sourceType: 'module', body: [{ type: 'ExportNamedDeclaration', specifiers: [], source: null, attributes: [], declaration }] }
    tree.children.unshift({ type: 'mdxjsEsm', value: '', data: { estree } } as unknown as RootContent)
  }
}
