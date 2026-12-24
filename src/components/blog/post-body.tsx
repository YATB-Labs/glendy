import { Suspense, lazy, type ComponentProps, type ComponentType } from 'react'
import { DEFAULT_LOCALE } from '#/i18n/config'
import { useI18n } from '#/i18n/react'
import { localizePath } from '#/i18n/urls'
import type { BlogPost } from '#/lib/blog'
import { Video } from './video'

/** A link to a post or the changelog stays in the page's language. */
function PostLink({ href, ...props }: ComponentProps<'a'>) {
  const { lang } = useI18n()
  return <a href={href && localizePath(href, lang)} {...props} />
}

// What a post's Markdown elements render as, plus the components every post can use without an import.
const components = {
  table: (props: ComponentProps<'table'>) => (
    <div className="blog-table">
      <table {...props} />
    </div>
  ),
  img: (props: ComponentProps<'img'>) => <img loading="lazy" {...props} />,
  a: PostLink,
  Video,
}

type Module = { default: ComponentType<{ components: typeof components }> }
// "<slug>" for a post in English, "<slug>/<lang>" for a translation.
const nameOf = (path: string) => path.replace(/^\/content\/blog\/(?:drafts\/)?|\.mdx$/g, '')
const bodyName = ({ slug, lang }: Pick<BlogPost, 'slug' | 'lang'>) => (lang === DEFAULT_LOCALE ? slug : `${slug}/${lang}`)
// One chunk per post and language, so a post's components load only on its page. Drafts are globbed in dev only, as in src/lib/blog.ts.
const modules = Object.fromEntries(
  Object.entries({
    ...import.meta.glob<Module>(['/content/blog/*.mdx', '/content/blog/*/*.mdx', '!/content/blog/drafts/*']),
    ...(import.meta.env.DEV ? import.meta.glob<Module>('/content/blog/drafts/*.mdx') : {}),
  }).map(([path, load]) => [nameOf(path), load]),
)
const loaded = new Map<string, Module>()
const bodies = Object.fromEntries(
  Object.entries(modules).map(([name, load]) => [
    name,
    lazy(() => {
      const module = loaded.get(name)
      // A module the loader already fetched resolves synchronously, so the server renders the post, not an empty Suspense.
      return module ? ({ then: (resolve: (m: Module) => void) => resolve(module) } as Promise<Module>) : load()
    }),
  ]),
)

/** Fetches a post's compiled .mdx before render. The route's loader calls it on the server and on client navigation. */
export async function loadPostBody(post: Pick<BlogPost, 'slug' | 'lang'>) {
  const name = bodyName(post)
  loaded.set(name, await modules[name]())
}

/** The post's body. On the first page load the browser fetches the chunk and hydrates over the server's HTML. */
export function PostBody({ post }: { post: Pick<BlogPost, 'slug' | 'lang'> }) {
  const Body = bodies[bodyName(post)]
  return (
    <Suspense>
      <Body components={components} />
    </Suspense>
  )
}
