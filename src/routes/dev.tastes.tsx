import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, TEXTAREA, buttonClass } from '#/components/ui'

// A dev-only clickable prototype of Tastes (docs/design/tastes.md). Fake data, no server calls, nothing saved.
// Every screen and state is one `?screen=` value, so screenshots and reviewers can deep-link to it.
const SCREENS = [
  'list-empty',
  'list',
  'new',
  'edit',
  'add-skill',
  'reorder',
  'drag',
  'errors',
  'limit',
  'delete',
  'picker',
  'picker-open',
] as const
type Screen = (typeof SCREENS)[number]

export const Route = createFileRoute('/dev/tastes')({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  validateSearch: (search: Record<string, unknown>): { screen: Screen } => ({
    screen: SCREENS.includes(search.screen as Screen) ? (search.screen as Screen) : 'list',
  }),
  head: () => ({ meta: [{ title: 'Tastes prototype' }] }),
  component: Prototype,
})

// ---------------------------------------------------------------------------------------------------------------
// Fake data. A reference "slide" is drawn as a colored card with words on it, standing in for an uploaded image.

type Ref = { id: string; bg: string; fg: string; words: string; state?: 'uploading' | 'failed'; progress?: number }
type Skill = { id: string; name: string; body: string }
type Taste = { id: string; title: string; goTo?: boolean; skills: Skill[]; refs: Ref[]; edited: string }

const COZY: Taste = {
  id: 't1',
  title: 'Cozy explainer',
  goTo: true,
  edited: '2 days ago',
  skills: [
    { id: 's1', name: 'Tone', body: 'Talk like a friend texting you. Short sentences, lowercase, no corporate words. One idea per slide.' },
    { id: 's2', name: 'Layout', body: 'Text in the top third. Let the photo breathe underneath. Slide 1 is a big question, the last slide asks people to save it.' },
    { id: 's3', name: 'Typography', body: 'Heavy rounded sans, all lowercase, never more than 12 words on a slide. Highlight one word in a soft pill.' },
    { id: 's4', name: "Do's and don'ts", body: "Do: end with a question.\nDon't: emojis on slides, hashtags, \"in this post\"." },
  ],
  refs: [
    { id: 'r1', bg: 'bg-amber-50', fg: 'text-orange-700', words: 'why is my sourdough flat?' },
    { id: 'r2', bg: 'bg-orange-100', fg: 'text-zinc-900', words: 'it’s the starter. always.' },
    { id: 'r3', bg: 'bg-amber-100', fg: 'text-red-700', words: 'feed it twice a day' },
    { id: 'r4', bg: 'bg-stone-100', fg: 'text-zinc-800', words: 'warm spot. 26°c.' },
    { id: 'r5', bg: 'bg-orange-50', fg: 'text-orange-800', words: 'float test 🫧' },
    { id: 'r6', bg: 'bg-amber-200', fg: 'text-zinc-900', words: 'save this for sunday' },
  ],
}

const TASTES: Taste[] = [
  COZY,
  {
    id: 't2',
    title: 'Bold hot takes',
    edited: 'last week',
    skills: [
      { id: 's1', name: 'Tone', body: 'Confident and a little spicy. Open with a claim people want to argue with.' },
      { id: 's2', name: 'Color', body: 'Black slides, one electric yellow word each.' },
      { id: 's3', name: 'Hook', body: 'First slide: 5 words max.' },
    ],
    refs: [
      { id: 'r1', bg: 'bg-zinc-900', fg: 'text-yellow-300', words: 'stop posting daily' },
      { id: 'r2', bg: 'bg-zinc-800', fg: 'text-white', words: 'nobody’s watching. yet.' },
      { id: 'r3', bg: 'bg-yellow-300', fg: 'text-zinc-900', words: 'do this instead' },
      { id: 'r4', bg: 'bg-zinc-900', fg: 'text-yellow-300', words: '3 posts. 1 idea.' },
    ],
  },
  {
    id: 't3',
    title: 'Soft pastel diary',
    edited: 'Nov 2',
    skills: [
      { id: 's1', name: 'Vibe', body: 'Journal pages. Handwritten feel, pastel paper, tiny doodles in the corners.' },
      { id: 's2', name: 'Layout', body: 'Lots of empty space. Text bottom-left.' },
    ],
    refs: [
      { id: 'r1', bg: 'bg-pink-100', fg: 'text-pink-700', words: 'a slow sunday' },
      { id: 'r2', bg: 'bg-violet-100', fg: 'text-violet-700', words: 'coffee, then pages' },
      { id: 'r3', bg: 'bg-sky-100', fg: 'text-sky-700', words: 'walk, no phone' },
      { id: 'r4', bg: 'bg-rose-100', fg: 'text-rose-700', words: 'early night' },
      { id: 'r5', bg: 'bg-lime-100', fg: 'text-lime-800', words: 'repeat' },
    ],
  },
  { id: 't4', title: 'Untitled taste', edited: 'just now', skills: [], refs: [] },
]

const isReady = (t: Taste) => t.refs.length > 0 || t.skills.some((s) => s.body.trim())

const SUGGESTED: { name: string; hint: string }[] = [
  { name: 'Tone', hint: 'e.g. Talk like a friend texting you. Short sentences, no corporate words.' },
  { name: 'Layout', hint: 'e.g. One big idea per slide. Text in the top third, photo breathing below.' },
  { name: 'Typography', hint: 'e.g. Heavy sans, all lowercase, 12 words max per slide.' },
  { name: 'Color', hint: 'e.g. Cream backgrounds and one pop of tomato red. Never neon.' },
  { name: 'Hook', hint: 'e.g. Slide 1 is a bold claim or a question. Never “in this post”.' },
  { name: "Do's and don'ts", hint: "e.g. Do: end with a question. Don't: emojis or hashtags on slides." },
]

const MAX_REFS = 20

// ---------------------------------------------------------------------------------------------------------------
// Shell: a copy of the app sidebar's look (src/routes/_app.tsx) with Tastes added, so screens read in context.

const NAV = ['Analytics', 'Publish', 'Video to carousel', 'Tastes'] as const
const ITEM = 'flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium md:h-10'

function Shell({ current, children }: { current: (typeof NAV)[number]; children: ReactNode }) {
  return (
    <div className="min-h-dvh md:flex">
      <aside className="sticky top-0 z-10 flex flex-wrap items-center gap-y-2 border-b border-zinc-200 bg-white px-4 pt-3 pb-2 md:h-dvh md:w-60 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:border-r md:border-b-0 md:px-3 md:py-4">
        <div className="md:px-3 md:pb-4">
          <span className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight">
            <GlendyMark size={32} />
            glendy
          </span>
        </div>
        <nav aria-label="App" className="order-last w-full md:order-none">
          <ul className="-mx-1 flex gap-1 overflow-x-auto md:mx-0 md:flex-col">
            {NAV.map((label) => (
              <li key={label}>
                <span
                  aria-current={label === current ? 'page' : undefined}
                  className={`${ITEM} text-zinc-600 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700`}
                >
                  {label}
                </span>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-3 md:mt-auto md:ml-0 md:flex-col md:items-stretch md:border-t md:border-zinc-200 md:px-3 md:pt-4">
          <div className="hidden min-w-0 text-sm md:block">
            <p className="truncate font-medium">Dana Kim</p>
            <p className="truncate text-zinc-500">dana@example.com</p>
          </div>
          <span className={`${buttonClass('secondary', 'sm')} md:w-full`}>Log out</span>
        </div>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Pieces

function Plus() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
      <path d="M8 3v10M3 8h10" />
    </svg>
  )
}

function X({ className = 'size-3.5' }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={`fill-none stroke-current stroke-2 [stroke-linecap:round] ${className}`}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

function Chevron() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-4 fill-zinc-500">
      <path d="M5.2 7.6a.75.75 0 0 1 1.06.02L10 11.6l3.74-3.98a.75.75 0 1 1 1.1 1.02l-4.3 4.57a.75.75 0 0 1-1.1 0L5.18 8.66a.75.75 0 0 1 .02-1.06Z" />
    </svg>
  )
}

/** A stand-in for an uploaded reference image: a 4:5 slide with words on it. */
function RefSlide({ r, className = '' }: { r: Ref; className?: string }) {
  return (
    <div className={`aspect-[4/5] overflow-hidden [container-type:inline-size] ${r.bg} ${className}`}>
      <p className={`p-[10cqw] font-['TikTok_Sans'] text-[11cqw] leading-[1.05] font-extrabold break-words ${r.fg}`}>{r.words}</p>
    </div>
  )
}

/** Three reference slides fanned like a hand of cards. Hovering the card fans them out a little more. */
function Fan({ refs, size = 'md' }: { refs: Ref[]; size?: 'sm' | 'md' }) {
  const w = size === 'sm' ? 'w-7' : 'w-20 sm:w-24'
  if (refs.length === 0) {
    return (
      <div className={`flex aspect-[4/5] ${w} items-center justify-center rounded-xl border-2 border-dashed border-zinc-200`}>
        {size === 'md' && <GlendyMark size={36} tone="muted" animated={false} />}
      </div>
    )
  }
  const shown = refs.slice(0, 3)
  const tilt = ['-rotate-6 group-hover:-rotate-12 -translate-x-1/3 group-hover:-translate-x-1/2', 'rotate-0 z-10', 'rotate-6 group-hover:rotate-12 translate-x-1/3 group-hover:translate-x-1/2']
  return (
    <div className={`relative ${w} aspect-[4/5]`}>
      {shown.map((r, i) => (
        <div
          key={r.id}
          className={`absolute inset-0 origin-bottom transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none ${shown.length === 1 ? 'z-10' : tilt[shown.length === 2 ? i * 2 : i]}`}
        >
          <RefSlide r={r} className={`${size === 'sm' ? 'rounded-md' : 'rounded-xl'} shadow-md ring-1 ring-black/5`} />
        </div>
      ))}
    </div>
  )
}

function summary(t: Taste) {
  const s = t.skills.filter((k) => k.body.trim()).length
  return [s && `${s} ${s === 1 ? 'skill' : 'skills'}`, t.refs.length && `${t.refs.length} ${t.refs.length === 1 ? 'slide' : 'slides'}`].filter(Boolean).join(' · ')
}

function GoToPill() {
  return <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">Go-to</span>
}

// ---------------------------------------------------------------------------------------------------------------
// 1. List and empty state (/tastes)

function NewTasteLink({ go }: { go: Go }) {
  return (
    <button type="button" onClick={() => go('new')} className={buttonClass()}>
      <Plus />
      New taste
    </button>
  )
}

function ListPage({ tastes, go }: { tastes: Taste[]; go: Go }) {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tastes</h1>
          <p className="mt-1 text-sm text-zinc-600">Styles glendy follows when it writes your first draft.</p>
        </div>
        {tastes.length > 0 && <NewTasteLink go={go} />}
      </div>
      {tastes.length === 0 ? (
        <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <GlendyMark size={72} mood="happy" className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold tracking-tight">What’s your taste?</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
            Show glendy the slides you wish you’d made and say what you love about them. Your first drafts start out looking like you.
          </p>
          <div className="mt-6">
            <NewTasteLink go={go} />
          </div>
        </div>
      ) : (
        <ul className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tastes.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => go(isReady(t) ? 'edit' : 'new')}
                className={`group flex w-full flex-col items-stretch p-4 text-left transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 ${CARD}`}
              >
                <div className="flex h-36 items-center justify-center rounded-2xl bg-zinc-50 group-hover:bg-white">
                  <Fan refs={t.refs} />
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <span className="truncate font-medium text-zinc-900">{t.title}</span>
                  {t.goTo && <GoToPill />}
                </div>
                <p className="mt-0.5 truncate text-sm text-zinc-500">
                  {isReady(t) ? `${summary(t)} · edited ${t.edited}` : 'Empty so far. Add a slide or a skill.'}
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Create and edit (/tastes/new, /tastes/$tasteId). One page; it autosaves like the carousel editor.

type EditorMode = 'new' | 'edit' | 'add-skill' | 'reorder' | 'drag' | 'errors' | 'limit' | 'delete'

function EditorPage({ mode, go }: { mode: EditorMode; go: Go }) {
  const fresh = mode === 'new'
  const [title, setTitle] = useState(fresh ? '' : mode === 'errors' ? 'Bold hot takes' : COZY.title)
  const [skills, setSkills] = useState<Skill[]>(fresh ? [] : COZY.skills)
  const [refs, setRefs] = useState<Ref[]>(() => {
    if (fresh) return []
    if (mode === 'limit')
      return Array.from({ length: MAX_REFS }, (_, i) => ({ ...COZY.refs[i % COZY.refs.length], id: `L${i}` }))
    if (mode === 'errors')
      return [...COZY.refs.slice(0, 4), { id: 'up', bg: 'bg-orange-100', fg: 'text-zinc-900', words: 'knead less', state: 'uploading', progress: 0.62 }, { id: 'bad', bg: 'bg-stone-200', fg: 'text-zinc-700', words: 'proof overnight', state: 'failed' }]
    return COZY.refs
  })
  const [menu, setMenu] = useState(mode === 'add-skill')
  const [confirming, setConfirming] = useState(mode === 'delete')

  function move(from: number, to: number) {
    if (to < 0 || to >= refs.length) return
    const next = [...refs]
    const [r] = next.splice(from, 1)
    next.splice(to, 0, r)
    setRefs(next)
  }

  const used = new Set(skills.map((s) => s.name))
  const saveState = fresh && !title ? 'Starts saving once you add something' : 'Saved'

  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-20">
      <button type="button" onClick={() => go('list')} className="text-sm font-medium text-brand-700 hover:underline">
        ← Tastes
      </button>

      {confirming ? (
        <div role="alertdialog" aria-labelledby="del-title" className={`mt-4 p-5 sm:p-6 ${CARD} border-red-100`}>
          <div className="flex items-start gap-4">
            <GlendyMark size={48} mood="error" className="hidden sm:block" />
            <div className="min-w-0 flex-1">
              <h2 id="del-title" className="text-lg font-semibold tracking-tight">Delete “{title}”?</h2>
              <p className="mt-1 text-sm text-zinc-600">
                Its {refs.length} reference slides and {skills.length} skills go with it. Carousels you already made with this taste keep their look.
              </p>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <button type="button" onClick={() => setConfirming(false)} className={buttonClass('secondary', 'sm')}>
                  Keep it
                </button>
                <button type="button" onClick={() => go('list')} className={buttonClass('danger', 'sm')}>
                  Delete taste
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          <label htmlFor="taste-title" className="sr-only">
            Taste name
          </label>
          <input
            id="taste-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            placeholder="Name this taste"
            aria-invalid={mode === 'errors' || undefined}
            aria-describedby={mode === 'errors' ? 'title-error' : undefined}
            className="-mx-3 w-full rounded-2xl border border-transparent px-3 py-1 text-2xl font-semibold tracking-tight placeholder:text-zinc-300 hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none aria-invalid:border-red-300"
          />
          {mode === 'errors' ? (
            <p id="title-error" className="mt-1 text-sm text-red-700">
              You already have a taste called “Bold hot takes”. Pick another name.
            </p>
          ) : (
            <p className="mt-1 text-sm text-zinc-500">{saveState}</p>
          )}
        </div>
        {!fresh && (
          <div className="flex items-center gap-2">
            <button type="button" aria-pressed className="h-9 rounded-full border border-brand-100 bg-brand-50 px-4 text-sm font-medium text-brand-700">
              ★ Go-to taste
            </button>
            <button type="button" onClick={() => setConfirming(true)} className={buttonClass('secondary', 'sm')}>
              Delete
            </button>
          </div>
        )}
      </div>

      {/* Reference slides */}
      <section aria-labelledby="refs-h" className="mt-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="refs-h" className="text-lg font-semibold tracking-tight">
            Slides you love
          </h2>
          <span className={`text-sm ${refs.length >= MAX_REFS ? 'font-medium text-brand-700' : 'text-zinc-500'}`}>
            {refs.length} of {MAX_REFS}
          </span>
        </div>
        <p className="mt-1 text-sm text-zinc-600">Screenshots of carousels or single slides. Drag to reorder; the first one is the cover.</p>

        {refs.length === 0 ? (
          <DropZone big dragging={mode === 'drag'} />
        ) : (
          <ul className={`mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6 ${mode === 'drag' ? 'rounded-3xl bg-brand-50/60 p-3 ring-2 ring-brand-500' : ''}`}>
            {refs.map((r, i) => (
              <RefTile key={r.id} r={r} index={i} total={refs.length} dragging={mode === 'reorder' && i === 2} onMove={move} onRemove={() => setRefs(refs.filter((x) => x.id !== r.id))} />
            ))}
            {refs.length < MAX_REFS && (
              <li>
                <DropZone dragging={mode === 'drag'} />
              </li>
            )}
          </ul>
        )}

        {mode === 'errors' && (
          <div role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
            <p className="font-medium">2 files didn’t make it in</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>
                <span className="font-medium">IMG_2210.HEIC</span>: glendy reads JPEG, PNG and WebP. Export it as a JPEG and drop it again.
              </li>
              <li>
                <span className="font-medium">whole-deck.png</span> is 14 MB. The limit is 10 MB a slide.
              </li>
            </ul>
          </div>
        )}
        {mode === 'limit' && (
          <p className="mt-4 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
            <GlendyMark size={28} mood="happy" />
            That’s 20, a full mood board. Remove one to make room for another.
          </p>
        )}
        {mode === 'drag' && refs.length > 0 && (
          <p className="mt-3 text-center text-sm font-medium text-brand-700">Let go to add 3 slides</p>
        )}
      </section>

      {/* Skills */}
      <section aria-labelledby="skills-h" className="mt-10">
        <h2 id="skills-h" className="text-lg font-semibold tracking-tight">
          Skills
        </h2>
        <p className="mt-1 text-sm text-zinc-600">Say what makes it yours. One skill per idea: tone, layout, type, color, anything.</p>

        {skills.length > 0 && (
          <ul className="mt-4 grid gap-3 lg:grid-cols-2">
            {skills.map((s) => (
              <li key={s.id} className={`p-4 ${CARD}`}>
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Skill name"
                    defaultValue={s.name}
                    maxLength={40}
                    className="min-w-0 flex-1 rounded-full border border-transparent px-2 py-1 text-sm font-semibold text-zinc-900 hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${s.name}`}
                    onClick={() => setSkills(skills.filter((x) => x.id !== s.id))}
                    className="flex size-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                  >
                    <X />
                  </button>
                </div>
                <textarea
                  aria-label={`${s.name} guidance`}
                  defaultValue={s.body}
                  rows={3}
                  maxLength={2000}
                  placeholder={SUGGESTED.find((x) => x.name === s.name)?.hint ?? 'Describe it the way you’d brief a designer.'}
                  className={`mt-2 resize-y text-sm ${TEXTAREA}`}
                />
              </li>
            ))}
          </ul>
        )}

        <div className="relative mt-4">
          <div className="flex flex-wrap gap-2">
            {SUGGESTED.filter((x) => !used.has(x.name))
              .slice(0, fresh ? 6 : 0)
              .map((x) => (
                <button
                  key={x.name}
                  type="button"
                  onClick={() => setSkills([...skills, { id: crypto.randomUUID(), name: x.name, body: '' }])}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-dashed border-zinc-300 px-4 text-sm text-zinc-700 hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700"
                >
                  <Plus />
                  {x.name}
                </button>
              ))}
            <button type="button" aria-expanded={menu} onClick={() => setMenu(!menu)} className={buttonClass('secondary', 'sm')}>
              <Plus />
              {fresh ? 'Your own skill' : 'Add a skill'}
            </button>
          </div>
          {menu && (
            <div role="menu" className={`absolute z-20 mt-2 w-72 p-2 ${CARD}`}>
              {SUGGESTED.map((x) => (
                <button
                  key={x.name}
                  role="menuitem"
                  type="button"
                  disabled={used.has(x.name)}
                  onClick={() => {
                    setSkills([...skills, { id: crypto.randomUUID(), name: x.name, body: '' }])
                    setMenu(false)
                  }}
                  className="flex w-full items-center justify-between rounded-2xl px-3 py-2 text-left text-sm hover:bg-zinc-50 disabled:text-zinc-400 disabled:hover:bg-transparent"
                >
                  {x.name}
                  {used.has(x.name) && <span className="text-xs">Added</span>}
                </button>
              ))}
              <div className="my-1 h-px bg-zinc-100" />
              <button role="menuitem" type="button" className="w-full rounded-2xl px-3 py-2 text-left text-sm font-medium text-brand-700 hover:bg-brand-50">
                Blank skill
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  )
}

function DropZone({ big = false, dragging }: { big?: boolean; dragging: boolean }) {
  return (
    <label
      className={`flex cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed text-center transition-colors ${
        dragging ? 'border-brand-500 bg-brand-50/60' : 'border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50'
      } ${big ? 'mt-4 px-6 py-12' : 'aspect-[4/5] h-full p-2'}`}
    >
      <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" />
      {big ? (
        <>
          <GlendyMark size={56} mood={dragging ? 'happy' : 'idle'} />
          <p className="mt-3 font-medium text-zinc-900">{dragging ? 'Ooh, let go!' : 'Drop slides you love'}</p>
          <p className="mt-1 text-sm text-zinc-600">
            or <span className="font-medium text-brand-700">choose files</span>, or paste a screenshot. JPEG, PNG or WebP, up to 10 MB each, 20 in all.
          </p>
        </>
      ) : (
        <>
          <span className="flex size-9 items-center justify-center rounded-full bg-zinc-100 text-zinc-600">
            <Plus />
          </span>
          <span className="mt-2 text-xs font-medium text-zinc-600">Add slides</span>
        </>
      )}
    </label>
  )
}

function RefTile({
  r,
  index,
  total,
  dragging,
  onMove,
  onRemove,
}: {
  r: Ref
  index: number
  total: number
  dragging: boolean
  onMove: (from: number, to: number) => void
  onRemove: () => void
}) {
  return (
    <li className={`group relative ${dragging ? 'z-10 scale-105 rotate-2 shadow-xl' : ''} transition-transform motion-reduce:transition-none`}>
      <div className={`overflow-hidden rounded-2xl ring-1 ring-black/5 ${dragging ? 'ring-3 ring-brand-500' : ''}`}>
        <RefSlide r={r} className={r.state ? 'opacity-50' : ''} />
      </div>
      {index === 0 && !r.state && <span className="absolute bottom-1.5 left-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-800">Cover</span>}
      {r.state === 'uploading' && (
        <div className="absolute inset-x-2 bottom-2" role="progressbar" aria-valuenow={Math.round((r.progress ?? 0) * 100)} aria-label="Uploading">
          <div className="h-1.5 overflow-hidden rounded-full bg-white/80">
            <div className="h-full rounded-full bg-brand-500" style={{ width: `${(r.progress ?? 0) * 100}%` }} />
          </div>
        </div>
      )}
      {r.state === 'failed' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-white/80 p-2 text-center">
          <p className="text-xs font-medium text-red-700">Upload failed</p>
          <button type="button" className="h-8 rounded-full bg-zinc-900 px-3 text-xs font-medium text-white">
            Retry
          </button>
        </div>
      )}
      <button
        type="button"
        aria-label={`Remove slide ${index + 1}`}
        onClick={onRemove}
        className="absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-sm hover:bg-white sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
      >
        <X />
      </button>
      {/* Keyboard and screen-reader reorder. Pointer users drag the tile itself. */}
      <div className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:inset-x-1 focus-within:bottom-1 focus-within:flex focus-within:justify-between">
        <button type="button" disabled={index === 0} onClick={() => onMove(index, index - 1)} className="rounded-full bg-white px-2 text-xs">
          ← Earlier
        </button>
        <button type="button" disabled={index === total - 1} onClick={() => onMove(index, index + 1)} className="rounded-full bg-white px-2 text-xs">
          Later →
        </button>
      </div>
    </li>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Picking a taste in /carousels/new (mock only: nothing is passed to generation yet)

function PickerPage({ open, go }: { open: boolean; go: Go }) {
  const [selected, setSelected] = useState<string | null>(COZY.id)
  const [sheet, setSheet] = useState(open)
  const taste = TASTES.find((t) => t.id === selected) ?? null
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-56 lg:pb-20">
      <span className="text-sm font-medium text-brand-700">← Video to carousel</span>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">Pick a video</h1>
      <p className="mt-1 text-sm text-zinc-600">Videos from your connected accounts. Carousels and photos are already slides.</p>
      <div className="mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
        <div>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {['All accounts', '@dana.cooks · TikTok', '@dana.kim · Instagram'].map((a, i) => (
              <span key={a} className={`flex h-9 shrink-0 items-center rounded-full border px-4 text-sm ${i === 0 ? 'border-brand-100 bg-brand-50 font-medium text-brand-700' : 'border-zinc-200 text-zinc-600'}`}>
                {a}
              </span>
            ))}
          </div>
          <ul className="mt-5 grid grid-cols-3 gap-x-2 gap-y-4 sm:gap-x-4 xl:grid-cols-4">
            {['Sourdough that actually rises', 'My 5am routine', 'Kitchen tour 2026', 'Knife skills in 60s', 'What I eat in a day', 'Budget pantry haul'].map((c, i) => (
              <li key={c}>
                <div className={`relative aspect-[9/16] overflow-hidden rounded-2xl bg-gradient-to-br ${['from-amber-200 to-orange-400', 'from-sky-200 to-indigo-400', 'from-lime-200 to-emerald-400', 'from-rose-200 to-pink-400', 'from-violet-200 to-fuchsia-400', 'from-stone-200 to-stone-400'][i]} ${i === 0 ? 'ring-3 ring-brand-500 ring-offset-2' : ''}`}>
                  <span className="absolute top-1.5 left-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-800">Video</span>
                </div>
                <p className="mt-2 line-clamp-2 text-xs text-zinc-800 sm:text-sm">{c}</p>
              </li>
            ))}
          </ul>
        </div>
        <aside className="fixed inset-x-0 bottom-0 z-20 space-y-3 border-t border-zinc-200 bg-white px-4 pt-3 pb-4 shadow-soft lg:sticky lg:top-8 lg:z-auto lg:self-start lg:border-0 lg:p-0 lg:shadow-none">
          <div className="mx-auto hidden aspect-[9/16] w-full max-w-[13rem] overflow-hidden rounded-[2.5rem] border-[6px] border-zinc-900 bg-gradient-to-br from-amber-200 to-orange-400 lg:block" />
          <div className="flex items-center gap-3 lg:hidden">
            <div className="aspect-[9/16] w-10 rounded-lg bg-gradient-to-br from-amber-200 to-orange-400" />
            <div className="min-w-0 text-sm">
              <p className="truncate font-medium">Sourdough that actually rises</p>
              <p className="truncate text-xs text-zinc-500">@dana.cooks · TikTok · 0:48</p>
            </div>
          </div>

          {/* The taste control */}
          <div className="relative">
            <p id="taste-label" className="mb-1.5 text-sm font-medium text-zinc-700">
              Taste
            </p>
            <button
              type="button"
              aria-labelledby="taste-label"
              aria-haspopup="listbox"
              aria-expanded={sheet}
              onClick={() => setSheet(!sheet)}
              className="flex h-12 w-full items-center gap-3 rounded-full border border-zinc-200 bg-white pr-4 pl-2 text-left text-sm hover:border-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <span className="flex w-10 justify-center">{taste ? <Fan refs={taste.refs} size="sm" /> : <GlendyMark size={28} />}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{taste ? taste.title : 'glendy’s call'}</span>
              <Chevron />
            </button>
            {sheet && <TasteList selected={selected} onPick={(id) => { setSelected(id); setSheet(false) }} go={go} />}
          </div>

          <span className={`w-full ${buttonClass()}`}>Convert to carousel</span>
          <p className="hidden text-center text-xs text-zinc-500 lg:block">
            {taste ? `glendy writes the draft in your “${taste.title}” style.` : 'glendy downloads the video and gets it ready for slides. About a minute.'}
          </p>
        </aside>
      </div>
    </main>
  )
}

function TasteList({ selected, onPick, go }: { selected: string | null; onPick: (id: string | null) => void; go: Go }) {
  const options: (Taste | null)[] = [null, ...TASTES]
  return (
    <>
      <div className="fixed inset-0 z-30 bg-zinc-950/30 lg:hidden" aria-hidden />
      <div
        role="listbox"
        aria-label="Taste"
        className="fixed inset-x-0 bottom-0 z-40 max-h-[75dvh] overflow-y-auto rounded-t-3xl bg-white p-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft lg:absolute lg:inset-x-auto lg:right-0 lg:bottom-auto lg:mt-2 lg:w-80 lg:rounded-3xl lg:border lg:border-zinc-100"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-zinc-200 lg:hidden" />
        <p className="px-3 pt-1 pb-2 text-sm font-semibold lg:hidden">Pick a taste</p>
        {options.map((t) => {
          const ready = t === null || isReady(t)
          const id = t?.id ?? null
          return (
            <button
              key={id ?? 'none'}
              type="button"
              role="option"
              aria-selected={selected === id}
              aria-disabled={!ready || undefined}
              onClick={() => ready && onPick(id)}
              className="flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-zinc-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-selected:bg-brand-50"
            >
              <span className="flex w-12 shrink-0 justify-center">{t ? <Fan refs={t.refs} size="sm" /> : <GlendyMark size={30} animated={false} />}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{t ? t.title : 'glendy’s call'}</span>
                  {t?.goTo && <GoToPill />}
                </span>
                <span className="block truncate text-xs text-zinc-500">
                  {t ? (ready ? summary(t) : 'Empty. Add a slide or a skill first.') : 'No taste. glendy picks a style from the video.'}
                </span>
              </span>
              {selected === id && (
                <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                  <path d="M3 8.5l3.2 3L13 4.5" />
                </svg>
              )}
            </button>
          )
        })}
        <div className="my-1 h-px bg-zinc-100" />
        <button type="button" onClick={() => go('new')} className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-sm font-medium text-brand-700 hover:bg-brand-50">
          <Plus />
          New taste
        </button>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------------------------------------------

type Go = (screen: Screen) => void

function Prototype() {
  const { screen } = Route.useSearch()
  const navigate = Route.useNavigate()
  const go: Go = (s) => void navigate({ search: { screen: s } })
  const picker = screen === 'picker' || screen === 'picker-open'
  return (
    <>
      <Shell current={picker ? 'Video to carousel' : 'Tastes'}>
        {screen === 'list-empty' && <ListPage tastes={[]} go={go} />}
        {screen === 'list' && <ListPage tastes={TASTES} go={go} />}
        {picker && <PickerPage key={screen} open={screen === 'picker-open'} go={go} />}
        {!picker && screen !== 'list' && screen !== 'list-empty' && <EditorPage key={screen} mode={screen} go={go} />}
      </Shell>
      <nav
        aria-label="Prototype screens"
        data-proto-nav
        className="fixed right-3 bottom-3 z-50 hidden max-w-[22rem] flex-wrap gap-1 rounded-3xl border border-zinc-200 bg-white/95 p-2 text-xs shadow-soft md:flex"
      >
        {SCREENS.map((s) => (
          <Link key={s} to="/dev/tastes" search={{ screen: s }} aria-current={s === screen ? 'page' : undefined} className="rounded-full px-2.5 py-1 text-zinc-600 hover:bg-zinc-100 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700">
            {s}
          </Link>
        ))}
      </nav>
    </>
  )
}
