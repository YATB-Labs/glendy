// The landing page's "who's making this" section: a letter from Thomas on a soft card, with covers of his
// latest TikToks taped around it, his video counts as stickers that link to his profiles, and glendy peeking over.
import { GlendyMark } from '#/components/glendy-mark'
import { useI18n } from '#/i18n/react'
import type { Locale } from '#/i18n/config'
import { founder, founderPhoto } from '#/lib/site'

const plus = (n: number, locale: Locale, notation?: 'compact') => `${new Intl.NumberFormat(locale, { notation }).format(n)}+`
const PARAGRAPHS = ['landing.founderP1', 'landing.founderP2', 'landing.founderP3', 'landing.founderP4', 'landing.founderP5'] as const

// A sticker or taped cover: straightens and lifts on hover.
const LIFT = 'transition duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-safe:hover:-translate-y-1 motion-safe:hover:rotate-0'
const STICKER = `flex flex-col rounded-3xl px-5 py-3 shadow-soft focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500 ${LIFT}`
const COVER = `absolute w-32 aspect-[9/16] rounded-3xl object-cover ring-[5px] ring-white shadow-soft max-lg:hidden ${LIFT}`

/** A platform's numbers as a sticker that links to Thomas's profile there: followers big, videos under them. */
function Sticker({ href, stat, platform, followers, made = 'landing.founderVideos', className, muted }: { href: string; stat: { followers: number; videos: number }; platform: string; followers: 'landing.founderFollowers' | 'landing.founderSubscribers'; made?: 'landing.founderVideos' | 'landing.founderPosts'; className: string; muted: string }) {
  const { t, locale } = useI18n()
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`${className} ${STICKER}`}>
      <span className="flex items-baseline gap-2">
        <span className="font-display text-3xl leading-none font-extrabold">{plus(stat.followers, locale, 'compact')}</span>
        <span className="text-sm font-semibold">
          {t(followers, { platform })}
        </span>
      </span>
      <span className={`mt-1 text-xs font-medium ${muted}`}>{t(made, { total: plus(stat.videos, locale) })}</span>
    </a>
  )
}

/**
 * Who's making this. `covers` are Thomas's video covers to tape around the letter, newest first; without them the
 * letter goes untaped.
 */
export function Founder({ covers }: { covers: string[] }) {
  const { t } = useI18n()
  const { byline, counts, profiles } = founder
  return (
    <section id="founder" aria-labelledby="founder-heading" className="scroll-mt-4 overflow-hidden bg-brand-50 px-4 py-20 sm:py-28">
      <div className="relative mx-auto max-w-6xl">
        {/* Taped over the letter's top-left corner, in front of the card. */}
        {covers[0] && <img src={covers[0]} alt="" className={`-top-12 left-[calc(50%-27rem)] z-10 -rotate-9 ${COVER}`} />}
        {covers[1] && <img src={covers[1]} alt="" className={`right-8 bottom-0 rotate-8 ${COVER}`} />}

        <article className="relative mx-auto max-w-2xl rounded-[2.5rem] bg-white px-6 pt-12 pb-8 shadow-soft sm:px-14 sm:pt-14 sm:pb-10">
          <GlendyMark size={88} mood="happy" className="absolute -top-11 right-8 rotate-10 sm:right-11" />
          <h2 id="founder-heading" className="font-display text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
            {t('landing.founderHeading')}
          </h2>
          <div className="mt-6 space-y-4 text-pretty text-zinc-600 sm:text-lg">
            {PARAGRAPHS.map((key) => (
              <p key={key}>{t(key)}</p>
            ))}
          </div>
          <div className="mt-8 flex items-center gap-4">
            <img src={founderPhoto} alt={byline} width={52} height={52} className="size-13 shrink-0 rounded-full object-cover ring-2 ring-brand-500 ring-offset-2" />
            <p className="min-w-0 font-semibold text-zinc-900">{byline}</p>
          </div>
        </article>

        <ul aria-label={t('landing.founderWhere')} className="mt-10 flex flex-wrap justify-center gap-3 xl:contents">
          <li className="rotate-6 xl:absolute xl:top-24 xl:-right-2">
            <Sticker href={profiles.tiktok} stat={counts.tiktok} platform="TikTok" followers="landing.founderFollowers" className="bg-zinc-900 text-white" muted="text-white/75" />
          </li>
          <li className="-rotate-4 xl:absolute xl:top-52 xl:-right-6">
            <Sticker href={profiles.instagram} stat={counts.instagram} platform="Instagram" followers="landing.founderFollowers" made="landing.founderPosts" className="bg-brand-100 text-brand-700" muted="text-brand-700/80" />
          </li>
          <li className="-rotate-6 xl:absolute xl:bottom-28 xl:-left-4">
            <Sticker href={profiles.youtube} stat={counts.youtube} platform="YouTube" followers="landing.founderSubscribers" className="bg-white text-zinc-900" muted="text-zinc-600" />
          </li>
        </ul>
      </div>
    </section>
  )
}
