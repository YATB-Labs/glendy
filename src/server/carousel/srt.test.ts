import { describe, expect, it } from 'vitest'
import { toSrt } from './srt'

const word = (startMs: number, endMs: number, w: string) => ({ startMs, endMs, word: w })

describe('toSrt', () => {
  it('numbers cues across the whole video, past the first minute and hour', () => {
    expect(
      toSrt([
        { startMs: 0, endMs: 1200, text: 'Hi, I am Dana.', words: [] },
        { startMs: 63_250, endMs: 66_900, text: 'Second minute.', words: [] },
        { startMs: 3_600_005, endMs: 3_601_000, text: 'An hour in.', words: [] },
      ]),
    ).toBe(
      '1\n00:00:00,000 --> 00:00:01,200\nHi, I am Dana.\n\n' +
        '2\n00:01:03,250 --> 00:01:06,900\nSecond minute.\n\n' +
        '3\n01:00:00,005 --> 01:00:01,000\nAn hour in.\n',
    )
  })

  it('splits a segment longer than 7 s at word boundaries', () => {
    const words = [word(0, 2000, 'One'), word(2000, 6500, 'two'), word(6500, 9000, 'three.'), word(9000, 12_000, 'Four.')]
    expect(toSrt([{ startMs: 0, endMs: 12_000, text: 'One two three. Four.', words }])).toBe(
      '1\n00:00:00,000 --> 00:00:06,500\nOne two\n\n2\n00:00:06,500 --> 00:00:12,000\nthree. Four.\n',
    )
  })

  it('is empty when nothing was said', () => {
    expect(toSrt([])).toBe('')
    expect(toSrt([{ startMs: 0, endMs: 500, text: ' ', words: [] }])).toBe('')
  })
})
