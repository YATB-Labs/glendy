import { describe, expect, it } from 'vitest'
import { byteSpan, parseRange } from './byte-range'

describe('parseRange', () => {
  it('reads a closed, an open and a suffix range', () => {
    expect(parseRange('bytes=0-99')).toEqual({ offset: 0, length: 100 })
    expect(parseRange('bytes=100-')).toEqual({ offset: 100 })
    expect(parseRange('bytes=-50')).toEqual({ suffix: 50 })
  })

  it('serves the whole file for no header, a malformed one, a backwards one, or several ranges', () => {
    for (const header of [null, '', 'bytes=-', 'bytes=9-1', 'items=0-1', 'bytes=0-1,5-9']) expect(parseRange(header)).toBeNull()
  })
})

describe('byteSpan', () => {
  it('clamps the end to the file and finds a suffix from the end', () => {
    expect(byteSpan({ offset: 0, length: 100 }, 1000)).toEqual({ start: 0, end: 99 })
    expect(byteSpan({ offset: 900, length: 500 }, 1000)).toEqual({ start: 900, end: 999 })
    expect(byteSpan({ offset: 100 }, 1000)).toEqual({ start: 100, end: 999 })
    expect(byteSpan({ suffix: 50 }, 1000)).toEqual({ start: 950, end: 999 })
    expect(byteSpan({ suffix: 5000 }, 1000)).toEqual({ start: 0, end: 999 })
  })

  it('says when the range starts past the end', () => {
    expect(byteSpan({ offset: 1000 }, 1000)).toBeNull()
    expect(byteSpan({ suffix: 0 }, 1000)).toBeNull()
  })
})
