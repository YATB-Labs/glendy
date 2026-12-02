// The landing page's "who's making this" section: a letter from Thomas on a soft card, with covers of his
// latest TikToks taped around it, his video counts as stickers that link to his profiles, and glendy peeking over.
import { GlendyMark } from '#/components/glendy-mark'
import { landingCopy } from '#/lib/site'

const copy = landingCopy.founder
const plus = (n: number) => `${new Intl.NumberFormat('en-US').format(n)}+`

// A sticker or taped cover: straightens and lifts on hover.
const LIFT = 'transition duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-safe:hover:-translate-y-1 motion-safe:hover:rotate-0'
const STICKER = `inline-flex items-baseline gap-2 rounded-full px-5 py-3 shadow-soft focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500 ${LIFT}`
const COVER = `absolute w-32 aspect-[9/16] rounded-3xl object-cover ring-[5px] ring-white shadow-soft max-lg:hidden ${LIFT}`

/**
 * Who's making this. `covers` are Thomas's video covers to tape around the letter, newest first; without them the
 * letter goes untaped.
 */
export function Founder({ covers }: { covers: string[] }) {
  const { counts, profiles } = copy
  return (
    <section aria-labelledby="founder-heading" className="overflow-hidden bg-brand-50 px-4 py-20 sm:py-28">
      <div className="relative mx-auto max-w-6xl">
        {/* Taped over the letter's top-left corner, in front of the card. */}
        {covers[0] && <img src={covers[0]} alt="" className={`-top-12 left-[calc(50%-27rem)] z-10 -rotate-9 ${COVER}`} />}
        {covers[1] && <img src={covers[1]} alt="" className={`right-8 bottom-0 rotate-8 ${COVER}`} />}

        <article className="relative mx-auto max-w-2xl rounded-[2.5rem] bg-white px-6 pt-12 pb-8 shadow-soft sm:px-14 sm:pt-14 sm:pb-10">
          <GlendyMark size={88} mood="happy" className="absolute -top-11 right-8 rotate-10 sm:right-11" />
          <h2 id="founder-heading" className="font-display text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
            {copy.heading}
          </h2>
          <div className="mt-6 space-y-4 text-pretty text-zinc-600 sm:text-lg">
            {copy.paragraphs.map((p) => (
              <p key={p.slice(0, 24)}>{p}</p>
            ))}
          </div>
          <div className="mt-8 flex items-center gap-4">
            <img src="/landing/thomas.jpg" alt="" width={52} height={52} className="size-13 shrink-0 rounded-full object-cover ring-2 ring-brand-500 ring-offset-2" />
            <p className="min-w-0 font-semibold text-zinc-900">{copy.byline}</p>
          </div>
        </article>

        <ul aria-label="Where I post" className="mt-10 flex flex-wrap justify-center gap-3 lg:contents">
          <li className="rotate-6 lg:absolute lg:top-24 lg:right-24">
            <a href={profiles.tiktok} target="_blank" rel="noreferrer" className={`bg-zinc-900 text-white ${STICKER}`}>
              <span className="font-display text-3xl leading-none font-extrabold">{plus(counts.tiktok)}</span>
              <span className="text-sm font-semibold text-white/80">TikToks</span>
            </a>
          </li>
          <li className="-rotate-4 lg:absolute lg:top-48 lg:right-14">
            <a href={profiles.instagram} target="_blank" rel="noreferrer" className={`bg-brand-100 text-brand-700 ${STICKER}`}>
              <span className="font-display text-3xl leading-none font-extrabold">{plus(counts.instagram)}</span>
              <span className="text-sm font-semibold">Instagram posts</span>
            </a>
          </li>
          <li className="-rotate-6 lg:absolute lg:bottom-28 lg:left-12">
            <a href={profiles.youtube} target="_blank" rel="noreferrer" className={`bg-white text-zinc-900 ${STICKER}`}>
              <span className="font-display text-3xl leading-none font-extrabold text-brand-600">{plus(counts.youtube)}</span>
              <span className="text-sm font-semibold text-zinc-600">YouTube videos</span>
            </a>
          </li>
        </ul>
      </div>
    </section>
  )
}
