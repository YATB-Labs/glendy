/** A video in a post, streamed from the blog's R2 bucket at /blog-media/<key>. Every post can use it without an import. */
export function Video({ src, caption, poster }: { src: string; caption: string; poster?: string }) {
  return (
    <figure className="mt-8">
      <video src={src} poster={poster} controls playsInline preload="metadata" aria-label={caption} className="w-full rounded-2xl border border-zinc-200 bg-zinc-950" />
      <figcaption className="mt-3 text-center text-sm text-zinc-500">{caption}</figcaption>
    </figure>
  )
}
