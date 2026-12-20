import { Suspense, lazy, type ComponentProps, type ComponentType } from 'react'
import { Video } from './video'

// What a post's Markdown elements render as, plus the components every post can use without an import.
const components = {
  table: (props: ComponentProps<'table'>) => (
    <div className="blog-table">
      <table {...props} />
    </div>
  ),
  img: (props: ComponentProps<'img'>) => <img loading="lazy" {...props} />,
  Video,
}

type Module = { default: ComponentType<{ components: typeof components }> }
const slugOf = (path: string) => path.split('/').pop()!.replace(/\.mdx$/, '')
// One chunk per post, so a post's components load only on its page. Drafts are globbed in dev only, as in src/lib/blog.ts.
const modules = Object.fromEntries(
  Object.entries({
    ...import.meta.glob<Module>('/content/blog/*.mdx'),
    ...(import.meta.env.DEV ? import.meta.glob<Module>('/content/blog/drafts/*.mdx') : {}),
  }).map(([path, load]) => [slugOf(path), load]),
)
const loaded = new Map<string, Module>()
const bodies = Object.fromEntries(
  Object.entries(modules).map(([slug, load]) => [
    slug,
    lazy(() => {
      const module = loaded.get(slug)
      // A module the loader already fetched resolves synchronously, so the server renders the post, not an empty Suspense.
      return module ? ({ then: (resolve: (m: Module) => void) => resolve(module) } as Promise<Module>) : load()
    }),
  ]),
)

/** Fetches a post's compiled .mdx before render. The route's loader calls it on the server and on client navigation. */
export async function loadPostBody(slug: string) {
  loaded.set(slug, await modules[slug]())
}

/** The post's body. On the first page load the browser fetches the chunk and hydrates over the server's HTML. */
export function PostBody({ slug }: { slug: string }) {
  const Body = bodies[slug]
  return (
    <Suspense>
      <Body components={components} />
    </Suspense>
  )
}
