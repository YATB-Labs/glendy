import type { Heading, Root, RootContent } from 'mdast'
import { toString } from 'mdast-util-to-string'

export type TocEntry = { id: string; text: string; depth: 2 | 3 }

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'section'

/**
 * Compile-time remark plugin for blog posts (mdx.config.ts). Gives each heading an id (de-duplicated with -2, -3), turns
 * `#` into h2 so the post title stays the page's only h1, and exports the h2 and h3 as `toc` from the compiled module, so
 * the table of contents links to exactly the ids the page renders and the Worker needs no Markdown parser.
 */
export function remarkBlogHeadings() {
  return (tree: Root) => {
    const toc: TocEntry[] = []
    const ids = new Set<string>()
    const walk = (node: Root | RootContent) => {
      if (node.type === 'heading') {
        const text = toString(node)
        const base = slugify(text)
        let id = base
        for (let n = 2; ids.has(id); n++) id = `${base}-${n}`
        ids.add(id)
        node.depth = Math.max(node.depth, 2) as Heading['depth']
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } }
        if (node.depth <= 3) toc.push({ id, text, depth: node.depth as 2 | 3 })
      }
      if ('children' in node) for (const child of node.children) walk(child)
    }
    walk(tree)
    // `export const toc = JSON.parse("…")`, written as the estree MDX compiles ESM from.
    const init = { type: 'CallExpression', optional: false, callee: { type: 'MemberExpression', computed: false, optional: false, object: { type: 'Identifier', name: 'JSON' }, property: { type: 'Identifier', name: 'parse' } }, arguments: [{ type: 'Literal', value: JSON.stringify(toc) }] }
    const declaration = { type: 'VariableDeclaration', kind: 'const', declarations: [{ type: 'VariableDeclarator', id: { type: 'Identifier', name: 'toc' }, init }] }
    const estree = { type: 'Program', sourceType: 'module', body: [{ type: 'ExportNamedDeclaration', specifiers: [], source: null, attributes: [], declaration }] }
    tree.children.unshift({ type: 'mdxjsEsm', value: '', data: { estree } } as unknown as RootContent)
  }
}
