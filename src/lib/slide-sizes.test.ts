import { describe, expect, it } from 'vitest'
import { Aspect, exportSize } from './carousel-doc'
import { PLATFORM_SIZES, ratioOf } from './slide-sizes'

const of = (platform: string) => PLATFORM_SIZES.find((p) => p.name === platform)!.sizes.map((s) => [s.use, exportSize(s.aspect).join('x'), s.times])

describe('PLATFORM_SIZES', () => {
  it('has 31 sizes, each one an aspect the tools take', () => {
    const all = PLATFORM_SIZES.flatMap((p) => p.sizes)
    expect(all).toHaveLength(31)
    expect(all.filter((s) => !Aspect.safeParse(s.aspect).success)).toEqual([])
  })

  it("keeps a platform's px, makes its ratios at 1080, and enlarges what is too small in whole steps", () => {
    expect(of('Pinterest')).toEqual([
      ['editor.usePin1', '1080x1620', 1],
      ['editor.usePin2', '1080x1920', 1],
      ['editor.usePin3', '1200x472', 2],
      ['editor.usePin4', '1000x1500', 1],
      ['editor.useBoardLarge', '666x450', 3],
      ['editor.useBoardSmall', '330x330', 6],
    ])
  })
})

it('ratioOf gives whole numbers, or against 1 when they are long', () => {
  expect((['4:5', '1080x1440', '1920x960', '1920x1005', '1081x1351'] as const).map((a) => ratioOf(a).join(':'))).toEqual(['4:5', '3:4', '2:1', '1.91:1', '1:1.25'])
})
