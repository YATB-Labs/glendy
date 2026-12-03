import { createServerFn } from '@tanstack/react-start'
import { getShowcaseCarousel } from './carousel'
import { listShowcasePosts } from './posts'

/** What the landing page's demos show: the showcase posts and carousel, each null without one. Public: no session. */
export const getShowcase = createServerFn({ method: 'GET' }).handler(async () => {
  const [posts, carousel] = await Promise.all([listShowcasePosts(), getShowcaseCarousel()])
  return { posts: posts.ok ? posts.posts : [], carousel: carousel.ok ? carousel.carousel : null }
})
