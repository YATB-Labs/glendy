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
// One chunk per post, so a post's components load only on its page.
const modules = import.meta.glob<Module>('/content/blog/*.mdx')
const loaded = new Map<string, Module>()
const bodies = Object.fromEntries(
  Object.entries(modules).map(([path, load]) => [
    path,
    lazy(() => {
      const module = loaded.get(path)
      // A module the loader already fetched resolves synchronously, so the server renders the post, not an empty Suspense.
      return module ? ({ then: (resolve: (m: Module) => void) => resolve(module) } as Promise<Module>) : load()
    }),
  ]),
)
const pathOf = (slug: string) => `/content/blog/${slug}.mdx`

/** Fetches a post's compiled .mdx before render. The route's loader calls it on the server and on client navigation. */
export async function loadPostBody(slug: string) {
  loaded.set(pathOf(slug), await modules[pathOf(slug)]())
}

/** The post's body. On the first page load the browser fetches the chunk and hydrates over the server's HTML. */
export function PostBody({ slug }: { slug: string }) {
  const Body = bodies[pathOf(slug)]
  return (
    <Suspense>
      <Body components={components} />
    </Suspense>
  )
}
