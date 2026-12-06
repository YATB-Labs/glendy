import { describe, expect, it } from 'vitest'
import { MAX_ALTERNATES } from '#/lib/carousel-doc'
import { varyBrief, varyTarget, VarySlide } from './board-agent'
import type { BoardTags } from './refs'

/** Carousel c1, drafted, with slides s1 and s2, where s2 has the alternate s2a; and c2, still drafting, with slide t1. */
const tags = (): BoardTags => ({
  carousels: new Map([
    ['c1', { title: 'Hooks', drafted: true }],
    ['c2', { title: 'Untitled', drafted: false }],
  ]),
  slides: new Map([
    ['s1', { carouselId: 'c1', index: 0 }],
    ['s2', { carouselId: 'c1', index: 1 }],
    ['s2a', { carouselId: 'c1', index: 1, alternate: 1 }],
    ['t1', { carouselId: 'c2', index: 0 }],
  ]),
})

const vary = (input: Partial<{ carouselId: string; slideId: string; count: number }>) => ({ carouselId: 'c1', slideId: 's2', count: 2, brief: 'Bolder.', ...input })

describe('varyTarget', () => {
  it('varies a selected slide of a drafted carousel on the board, by its number', () => {
    expect(varyTarget(tags(), vary({}))).toEqual({ ok: true, input: vary({}), number: 2, title: 'Hooks' })
  })

  it("varies an alternate's slot by its selected slide", () => {
    expect(varyTarget(tags(), vary({ slideId: 's2a' }))).toMatchObject({ ok: true, input: { slideId: 's2' }, number: 2 })
  })

  it('refuses a carousel not drafted or not on the board, and a slide not in the carousel', () => {
    expect(varyTarget(tags(), vary({ carouselId: 'c2', slideId: 't1' }))).toEqual({ ok: false, text: 'There is no drafted carousel with the id c2 on this board.' })
    expect(varyTarget(tags(), vary({ carouselId: 'nope' }))).toMatchObject({ ok: false })
    expect(varyTarget(tags(), vary({ slideId: 't1' }))).toEqual({ ok: false, text: 'There is no slide with the id t1 in that carousel.' })
    expect(varyTarget(tags(), vary({ slideId: 'sl_missing00' }))).toMatchObject({ ok: false })
  })

  it('refuses more versions than the slot has room for', () => {
    const full = tags()
    for (let n = 2; n < MAX_ALTERNATES; n++) full.slides.set(`s2a${n}`, { carouselId: 'c1', index: 1, alternate: n })
    expect(varyTarget(full, vary({ count: 1 }))).toMatchObject({ ok: true })
    expect(varyTarget(full, vary({ count: 2 }))).toEqual({ ok: false, text: 'Slide 2 has room for 1 more version, at most.' })
  })

  it('counts versions an earlier call in the same answer asked for against the room', () => {
    const full = tags()
    for (let n = 2; n < MAX_ALTERNATES - 2; n++) full.slides.set(`s2a${n}`, { carouselId: 'c1', index: 1, alternate: n })
    expect(varyTarget(full, vary({ count: 3 }))).toMatchObject({ ok: true })
    expect(varyTarget(full, vary({ slideId: 's2a', count: 2 }), new Map([['s2', 2]]))).toEqual({ ok: false, text: 'Slide 2 has room for 1 more version, at most.' })
  })
})

describe('vary_slide', () => {
  it('takes 1 to 4 versions', () => {
    expect([0, 1, 4, 5, 1.5].map((count) => VarySlide.safeParse(vary({ count })).success)).toEqual([false, true, true, false, false])
  })

  it("briefs the task with the slide's place and id, the count, and the creator's ask", () => {
    const target = varyTarget(tags(), vary({ slideId: 's2a', count: 3 }))
    if (!target.ok) throw new Error(target.text)
    const brief = varyBrief(target)
    expect(brief).toMatch(/^Make 3 new versions of slide 2 of "Hooks" \(slide id s2\): Bolder\./)
    expect(brief).toContain('slide.addAlternate op on slide id s2')
    expect(brief).toContain('Add exactly 3')
  })
})
